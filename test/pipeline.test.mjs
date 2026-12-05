// End-to-end pipeline run with all network calls mocked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PNG } from 'pngjs';

test('update pipeline produces forecast with radar-driven high confidence', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ffi-'));
  await mkdir(join(dir, 'data'));
  const line = (lon, lat) => [[lon, lat], [lon + 0.1, lat + 0.05]];
  await writeFile(join(dir, 'data/streams.geojson'), JSON.stringify({ type: 'FeatureCollection', features: [
    { type: 'Feature', id: 0, properties: { sid: 'wet', he: 'נחל רטוב', en: 'Wet', km: 12, zone: 'arid', cells: ['315_353'] }, geometry: { type: 'MultiLineString', coordinates: [line(35.3, 31.5)] } },
    { type: 'Feature', id: 1, properties: { sid: 'dry', he: 'נחל יבש', en: 'Dry', km: 8, zone: 'mediterranean', cells: ['328_351'] }, geometry: { type: 'MultiLineString', coordinates: [line(35.1, 32.8)] } },
  ] }));

  const now = new Date(); now.setUTCMinutes(0, 0, 0);
  const times = Array.from({ length: 192 }, (_, i) => new Date(now.getTime() + (i - 72) * 3600e3).toISOString().slice(0, 16));
  const png = new PNG({ width: 256, height: 256 });
  for (let i = 0; i < png.data.length; i += 4) { png.data[i] = 0xff; png.data[i + 1] = 0xaa; png.data[i + 2] = 0; png.data[i + 3] = 255; }
  const tile = PNG.sync.write(png);
  const nowS = Math.floor(Date.now() / 1000);

  globalThis.fetch = async (url) => {
    url = String(url);
    const json = (o) => new Response(JSON.stringify(o), { status: 200 });
    if (url.includes('ensemble')) {
      const lats = new URL(url).searchParams.get('latitude').split(',');
      return json(lats.map((lat) => {
        const hourly = { time: times };
        for (let m = 0; m < 10; m++) hourly[`precipitation_member${String(m).padStart(2, '0')}`] = times.map((_, i) => (lat > 32 ? 0 : i === 72 + 10 ? 20 : 0));
        return { hourly };
      }));
    }
    if (url.includes('/v1/forecast')) {
      const lats = new URL(url).searchParams.get('latitude').split(',');
      const days = Array.from({ length: 7 }, (_, d) => new Date(now.getTime() + d * 864e5).toISOString().slice(0, 10));
      return json(lats.map(() => ({ daily: { time: days, precipitation_sum: days.map(() => 1), precipitation_probability_max: days.map(() => 20), weather_code: days.map(() => 3), temperature_2m_max: days.map(() => 20), temperature_2m_min: days.map(() => 10) } })));
    }
    if (url.includes('weather-maps.json')) {
      return json({ host: 'https://tiles.test', radar: { past: Array.from({ length: 13 }, (_, i) => ({ time: nowS - (12 - i) * 600, path: `/v2/radar/${i}` })) } });
    }
    if (url.startsWith('https://tiles.test')) {
      // Rain (40 dBZ) only over the southern tile row.
      const y = Number(url.split('/')[9]);
      return new Response(y >= 52 ? tile : PNG.sync.write(new PNG({ width: 256, height: 256 })), { status: 200 });
    }
    throw new Error('unexpected ' + url);
  };

  const cwd = process.cwd();
  process.chdir(dir);
  try { await import(join(cwd, 'pipeline/update.mjs')); } finally { process.chdir(cwd); }

  const fc = JSON.parse(await readFile(join(dir, 'public/data/forecast.json'), 'utf8'));
  assert.equal(fc.hours, 72);
  assert.ok(fc.sources.includes('rainviewer-radar'));
  assert.equal(fc.outlook.length, 6);
  assert.equal(fc.rain.pts.length, 1, 'only the wet cell has a rain series');
  assert.equal(fc.rain.v[0].length, 72);
  const wet = fc.streams.wet, dry = fc.streams.dry;
  assert.equal(wet.lv[0], '3', 'radar rain ~11.5mm/h over desert stream = high');
  assert.equal(wet.cf[0], '3', 'radar gives high confidence');
  assert.equal(wet.obs.source, 'radar');
  assert.ok(+wet.lv[10] >= 2, 'forecast burst at +10h');
  assert.equal(wet.cf[10], '3', 'moderate+ flood within 12h = high confidence');
  assert.ok(dry.lv.split('').every((x) => x === '0'));
  const alerts = JSON.parse(await readFile(join(dir, 'public/data/alerts.json'), 'utf8'));
  assert.deepEqual(alerts.alerts.map((a) => a.sid), ['wet']);
  const cache = JSON.parse(await readFile(join(dir, '.cache/ensemble.json'), 'utf8'));
  assert.ok(cache.cells['157_176']);
  assert.equal(cache.outlook.length, 6);
});
