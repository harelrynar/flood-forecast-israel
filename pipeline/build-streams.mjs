// Build the stream network from OpenStreetMap (Overpass API).
// Output: data/streams.geojson  (committed; rebuild occasionally)
// Usage: node pipeline/build-streams.mjs [--min-km 4]
import { writeFile, mkdir } from 'node:fs/promises';
import { connectedGroups, lineLengthKm, samplePoints, simplify, cellId, round4 } from './lib/geo.mjs';
import { climateZone, dominantZone } from './lib/risk.mjs';

const MIN_KM = Number(process.argv[process.argv.indexOf('--min-km') + 1]) || 4;
const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
const QUERY = `
[out:json][timeout:300];
(
  area["ISO3166-1"="IL"][admin_level=2];
  area["ISO3166-1"="PS"][admin_level=2];
)->.a;
(
  way["waterway"~"^(river|stream|wadi)$"]["name"](area.a);
  way["waterway"~"^(river|stream|wadi)$"]["name"](32.7,35.6,33.35,35.9);
);
out tags geom;`;

async function overpass() {
  let lastErr;
  for (let round = 0; round < 3; round++) for (const url of ENDPOINTS) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        body: new URLSearchParams({ data: QUERY }),
        headers: { 'User-Agent': 'flood-forecast-israel (github.com/harelrynar/flood-forecast-israel)' },
      });
      if (!res.ok) throw new Error(`${url} -> ${res.status}`);
      const text = await res.text();
      if (!text.startsWith('{')) throw new Error(`${url} -> non-JSON: ${text.slice(0, 200)}`);
      return JSON.parse(text);
    } catch (e) { lastErr = e; console.warn(String(e)); await new Promise((r) => setTimeout(r, 15000 * (round + 1))); }
  }
  throw lastErr;
}

function hash(s) {
  let h = 2166136261;
  for (const ch of s) h = Math.imul(h ^ ch.codePointAt(0), 16777619);
  return (h >>> 0).toString(36);
}

const data = await overpass();
const byName = new Map();
for (const el of data.elements) {
  if (el.type !== 'way' || !el.geometry) continue;
  const he = el.tags['name:he'] || el.tags.name;
  const en = el.tags['name:en'] || '';
  const coords = el.geometry.map((p) => [p.lon, p.lat]);
  if (!byName.has(he)) byName.set(he, { en, ways: [] });
  const entry = byName.get(he);
  if (!entry.en && en) entry.en = en;
  entry.ways.push(coords);
}

// Perennial rivers do not behave like flash-flood wadis; leave them out.
const EXCLUDE = new Set(['נהר הירדן', 'הירדן', 'נהר הירמוך', 'הירמוך']);
const features = [];
for (const [he, { en, ways }] of byName) {
  if (EXCLUDE.has(he)) continue;
  for (const group of connectedGroups(ways)) {
    const lengthKm = group.reduce((s, w) => s + lineLengthKm(w), 0);
    if (lengthKm < MIN_KM) continue;
    const cells = new Set();
    const zones = [];
    for (const w of group) {
      for (const [lon, lat] of samplePoints(w, 2)) {
        cells.add(cellId(lat, lon));
        zones.push(climateZone(lat, lon));
      }
    }
    const lines = group.map((w) => simplify(w).map(([x, y]) => [round4(x), round4(y)]));
    const first = lines[0][0];
    features.push({
      type: 'Feature',
      id: features.length,
      properties: {
        sid: hash(`${he}|${first.join(',')}`),
        he, en,
        km: Math.round(lengthKm * 10) / 10,
        zone: dominantZone(zones),
        cells: [...cells],
      },
      geometry: { type: 'MultiLineString', coordinates: lines },
    });
  }
}
features.sort((a, b) => b.properties.km - a.properties.km);
features.forEach((f, i) => (f.id = i));
await mkdir('data', { recursive: true });
await writeFile('data/streams.geojson', JSON.stringify({ type: 'FeatureCollection', features }));
const cells = new Set(features.flatMap((f) => f.properties.cells));
console.log(`streams: ${features.length}, forecast cells: ${cells.size}`);
