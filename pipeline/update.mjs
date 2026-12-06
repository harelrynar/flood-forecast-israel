// Fetch forecasts (+ observations when available), compute risk per stream,
// write public/data/{streams.geojson,forecast.json,alerts.json}.
// Env: IMS_TOKEN (optional), ENSEMBLE_MODELS (default icon_seamless),
//      SITE_URL (optional, used as fallback when upstream APIs fail),
//      ENSEMBLE_MAX_AGE_H (default 6: reuse cached ensemble runs younger than this),
//      OPEN_METEO_API_KEY (optional, for the commercial endpoint)
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { cellCenter, haversineKm } from './lib/geo.mjs';
import {
  evaluateEnsemble, catchmentSeries, applyObservation, flowWindow, peakDischarge, lagHours,
  basinZone, climateZone, CONF, quantile, WET_ANTECEDENT_MM,
  runoffSeries, outletDischarge, dischargeThresholds, dischargeRatio, evaluateRatios, TRANSMISSION_LOSS,
} from './lib/risk.mjs';
import { fetchImsObservations } from './lib/ims.mjs';
import { fetchRadarRain } from './lib/radar.mjs';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { collectLive, mergeLive } from './lib/live-reports.mjs';
import { inSeason } from './lib/reports.mjs';
import { IMS_FORECAST_URL, IMS_BASINS_URL, parseImpacts, officialLevels } from './lib/ims-forecast.mjs';

// Version of the published stream network, so apps refetch it as soon as it changes.
let streamsVer = '';

const HOURS = 72;
// Hours of past rain kept in front of each series: water that fell upstream a few hours
// ago is still on its way, and rolling rain totals need the recent past.
const PRE = 24;
// Two ensembles (40 ICON + 51 ECMWF members): ICON alone misses rain east of the
// Judean watershed that ECMWF often has, and vice versa.
const MODELS = process.env.ENSEMBLE_MODELS || 'icon_seamless,ecmwf_ifs025';
const KEY = process.env.OPEN_METEO_API_KEY;
const ENS_URL = KEY ? 'https://customer-ensemble-api.open-meteo.com/v1/ensemble' : 'https://ensemble-api.open-meteo.com/v1/ensemble';
const FC_URL = KEY ? 'https://customer-api.open-meteo.com/v1/forecast' : 'https://api.open-meteo.com/v1/forecast';
const OUT = 'public/data';

// Regions for the 7-day general outlook.
const REGIONS = [
  { id: 'north', he: 'צפון וגולן', en: 'North & Golan', lat: 32.95, lon: 35.5 },
  { id: 'center', he: 'מרכז ושפלה', en: 'Center & Coast', lat: 32.08, lon: 34.85 },
  { id: 'jerusalem', he: 'הרי ירושלים', en: 'Jerusalem hills', lat: 31.78, lon: 35.2 },
  { id: 'judean', he: 'מדבר יהודה וים המלח', en: 'Judean Desert & Dead Sea', lat: 31.45, lon: 35.38 },
  { id: 'negev', he: 'נגב', en: 'Negev', lat: 30.8, lon: 34.85 },
  { id: 'arava', he: 'ערבה ואילת', en: 'Arava & Eilat', lat: 30.0, lon: 35.1 },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function getJson(url, tries = 4) {
  for (let i = 0; ; i++) {
    let res;
    try {
      res = await fetch(url, { signal: AbortSignal.timeout(60000) });
    } catch (e) {
      if (i >= tries - 1) throw e;
      console.warn(`network error (${e.cause?.code || e.name}), retrying`);
      await sleep(5000 * 2 ** i);
      continue;
    }
    if (res.ok) return res.json();
    if (i >= tries - 1 || (res.status < 500 && res.status !== 429)) {
      throw new Error(`${res.status} ${await res.text().catch(() => '')}`.slice(0, 300));
    }
    // Per-minute limit: wait for the next minute.
    await sleep(res.status === 429 ? 61000 : 2000 * 2 ** i);
  }
}
const withKey = (u) => (KEY ? `${u}&apikey=${KEY}` : u);

function nowHourUtc() {
  const d = new Date();
  d.setUTCMinutes(0, 0, 0);
  return d;
}

const CACHE = '.cache/ensemble.json';
const FAIL_MARK = '.cache/ensemble-failed-at';
const MAX_AGE_H = Number(process.env.ENSEMBLE_MAX_AGE_H || 6);
const STALE_OK_H = 30; // on API failure, a cached run up to this old still covers 72h

// The ensemble is fetched on a coarser 0.2° grid (about the models' own
// resolution) to stay far inside Open-Meteo's free daily quota; radar uses 0.1°.
const coarse = (id) => id.split('_').map((n) => Math.floor(Number(n) / 2)).join('_');
const coarseCenter = (id) => id.split('_').map((n) => Math.round((Number(n) * 0.2 + 0.1) * 1e4) / 1e4);

/** Raw hourly ensemble precipitation per cell, cached between runs
 *  (models update every 6h; this keeps us well inside free API limits). */
async function rawEnsemble(cellIds) {
  let cached = null;
  if (existsSync(CACHE)) {
    const c = JSON.parse(await readFile(CACHE, 'utf8'));
    const ageH = (Date.now() - Date.parse(c.fetchedAt)) / 3600e3;
    const sameSetup = c.models === MODELS && cellIds.every((id) => c.cells[id]);
    if (sameSetup && c.outlook && ageH < MAX_AGE_H) { console.log(`using cached ensemble from ${c.fetchedAt}`); return c; }
    // Any recent cache (even from other models or fewer cells) beats no forecast.
    if (c.outlook && ageH < STALE_OK_H) cached = c;
  }
  // After a failed fetch, wait before hammering the free API again.
  const failedAt = existsSync(FAIL_MARK) ? Number(await readFile(FAIL_MARK, 'utf8')) : 0;
  if (cached && !process.env.FORCE_ENSEMBLE && Date.now() - failedAt < 45 * 60e3) {
    console.warn(`ensemble fetch failed ${Math.round((Date.now() - failedAt) / 60e3)} min ago; using cache from ${cached.fetchedAt}`);
    return cached;
  }
  try {
    return await fetchRawEnsemble(cellIds);
  } catch (e) {
    await mkdir('.cache', { recursive: true });
    await writeFile(FAIL_MARK, String(Date.now()));
    if (!cached) throw e;
    console.warn(`ensemble fetch failed (${String(e).slice(0, 120)}); using cache from ${cached.fetchedAt}`);
    return cached;
  }
}

async function fetchRawEnsemble(cellIds) {
  const outlook = await fetchOutlook();
  const cells = {};
  // Two ensembles (91 members) weigh heavily on the free API's per-minute limit:
  // small batches, about a minute apart.
  const BATCH = 20;
  for (let b = 0; b < cellIds.length; b += BATCH) {
    if (b > 0) await sleep(65000);
    const batch = cellIds.slice(b, b + BATCH);
    const pts = batch.map(coarseCenter);
    const url = withKey(`${ENS_URL}?latitude=${pts.map((p) => p[0]).join(',')}&longitude=${pts.map((p) => p[1]).join(',')}` +
      `&hourly=precipitation&models=${MODELS}&past_days=3&forecast_days=4&timezone=GMT`);
    let res = await getJson(url);
    if (!Array.isArray(res)) res = [res];
    res.forEach((loc, k) => {
      const series = {};
      for (const [name, vals] of Object.entries(loc.hourly)) if (name.startsWith('precipitation')) series[name] = vals;
      cells[batch[k]] = { time: loc.hourly.time, series };
    });
  }
  const c = { fetchedAt: new Date().toISOString(), models: MODELS, cells, outlook };
  await mkdir('.cache', { recursive: true });
  await writeFile(CACHE, JSON.stringify(c));
  console.log(`fetched ensemble for ${cellIds.length} cells`);
  return c;
}

/** Slice raw ensemble from the current hour: cell -> {members, antecedent}. */
function sliceEnsemble(raw, start) {
  const out = new Map();
  const startKey = start.toISOString().slice(0, 13) + ':00';
  for (const [id, { time, series }] of Object.entries(raw.cells)) {
    const i0 = time.indexOf(startKey);
    if (i0 < 0) continue;
    const members = [], withPast = [], past = [];
    for (const vals of Object.values(series)) {
      const fut = vals.slice(i0, i0 + HOURS).map((v) => v ?? 0);
      if (fut.length < HOURS || vals.slice(i0, i0 + 24).every((v) => v == null)) continue;
      members.push(fut);
      const before = vals.slice(Math.max(0, i0 - PRE), i0).map((v) => v ?? 0);
      withPast.push([...new Array(PRE - before.length).fill(0), ...before, ...fut]);
      past.push(vals.slice(Math.max(0, i0 - 72), i0).reduce((s, v) => s + (v ?? 0), 0));
    }
    const antecedent = past.length ? past.reduce((a, b) => a + b, 0) / past.length : 0;
    out.set(id, { members, withPast, antecedent });
  }
  return out;
}

async function fetchOutlook() {
  const url = withKey(`${FC_URL}?latitude=${REGIONS.map((r) => r.lat).join(',')}&longitude=${REGIONS.map((r) => r.lon).join(',')}` +
    `&daily=precipitation_sum,precipitation_probability_max,weather_code,temperature_2m_max,temperature_2m_min&forecast_days=7&timezone=Asia%2FJerusalem`);
  let res = await getJson(url);
  if (!Array.isArray(res)) res = [res];
  return REGIONS.map((r, i) => ({
    id: r.id, he: r.he, en: r.en,
    days: res[i].daily.time.map((d, j) => ({
      date: d,
      mm: res[i].daily.precipitation_sum[j],
      pop: res[i].daily.precipitation_probability_max[j],
      code: res[i].daily.weather_code[j],
      tmax: res[i].daily.temperature_2m_max[j],
      tmin: res[i].daily.temperature_2m_min[j],
    })),
  }));
}

/** Observed rain for a stream: blend of mean and max of nearby gauges. */
function observedForStream(stations, cells) {
  const centers = cells.map(cellCenter);
  const near = stations.filter((s) => centers.some(([lat, lon]) => haversineKm([lon, lat], [s.lon, s.lat]) <= 8));
  if (!near.length) return null;
  const obs = { stations: near.map((s) => s.name) };
  for (const w of ['h1', 'h3', 'h6', 'h24']) {
    const vals = near.map((s) => s[w]).filter((v) => v != null);
    if (!vals.length) continue;
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    obs[w] = Math.round((0.5 * mean + 0.5 * Math.max(...vals)) * 10) / 10;
  }
  return obs;
}

/** Radar rain over a stream's cells: blend of mean and max (mm). h3 uses
 *  the 2h total, a lower bound, since only 2h of frames are available. */
function radarForStream(radar, cells, basin = null) {
  // Area weights when the basin is known (cells with no radar echo count as dry).
  const weights = basin ? new Map(basin.cells.map(([id, a]) => [id, a])) : null;
  const vals = cells.map((c) => {
    const v = radar.cells.get(c);
    return v ? { ...v, w: weights?.get(c) ?? 1 } : weights ? { h1: 0, h2: 0, w: weights.get(c) ?? 0 } : null;
  }).filter(Boolean);
  if (!vals.length) return null;
  const W = vals.reduce((s, v) => s + v.w, 0) || 1;
  const big = Math.min(0.1 * W, Math.max(...vals.map((v) => v.w)) * 0.5);
  const blend = (k) => {
    const mean = vals.reduce((s, v) => s + v.w * v[k], 0) / W;
    const max = Math.max(0, ...vals.filter((v) => v.w >= big).map((v) => v[k]));
    return Math.round((0.6 * mean + 0.4 * max) * 10) / 10;
  };
  const h1 = blend('h1'), h2 = blend('h2');
  return { source: 'radar', time: radar.time, h1, h2, h3: h2 };
}

async function fallback(reason) {
  console.error('Upstream failure:', reason);
  let prev = null;
  if (process.env.SITE_URL) {
    const base = process.env.SITE_URL.replace(/\/$/, '');
    prev = await getJson(`${base}/data/forecast.json`, 1).catch(() => null);
  }
  if (!prev) {
    // Nothing to fall back on: publish the map without a forecast.
    const start = nowHourUtc().toISOString();
    prev = { generated: new Date().toISOString(), start, hours: HOURS, models: MODELS, sources: [], outlook: [], streams: {}, unavailable: true };
  }
  if (streamsVer) prev.streamsVer = streamsVer;
  prev.stale = true;
  prev.staleReason = String(reason).slice(0, 200);
  await writeFile(`${OUT}/forecast.json`, JSON.stringify(prev));
  await writeFile(`${OUT}/alerts.json`, JSON.stringify({ generated: prev.generated, alerts: [] }));
  console.log('Wrote stale forecast from previous deployment');
}

/** Flood reports from the last 3 days and this season's verification, from history/ (daily job). */
const LIVE_FILE = '.cache/live-reports.json';
/**
 * Publish flood reports: the daily news history plus live reports and police road
 * closures collected on this run (November to May). Returns the live reports.
 */
async function publishReports(streams) {
  const read = async (p) => { try { return JSON.parse(await readFile(p, 'utf8')); } catch { return null; } };
  const history = (await read('history/reports.json')) || [];
  const ver = await read('history/verification.json');
  let live = (await read(LIVE_FILE)) || { reports: [], closures: [] };
  if (inSeason(Date.now()) || process.env.FORCE_LIVE) {
    try {
      const sidsByName = new Map();
      for (const f of streams.features) {
        const { he, sid } = f.properties;
        if (!sidsByName.has(he)) sidsByName.set(he, []);
        sidsByName.get(he).push(sid);
      }
      const getText = async (url) => {
        try {
          const r = await fetch(url, { headers: { 'User-Agent': 'flood-forecast-israel (github.com/harelrynar/flood-forecast-israel)' }, signal: AbortSignal.timeout(30000) });
          return r.ok ? r.text() : null;
        } catch { return null; }
      };
      const found = await collectLive(getText, sidsByName);
      live = { reports: mergeLive(live.reports, found.reports), closures: mergeLive(live.closures, found.closures) };
      await mkdir('.cache', { recursive: true });
      await writeFile(LIVE_FILE, JSON.stringify(live));
      console.log(`live: ${found.reports.length} stream reports, ${found.closures.length} road closures found; kept ${live.reports.length}/${live.closures.length}`);
    } catch (e) { console.warn('Live reports failed:', String(e)); }
  }
  const since = Date.now() - 72 * 3600e3;
  const recent = new Map();
  for (const r of [...history, ...live.reports]) {
    if (Date.parse(r.time) < since) continue;
    recent.set(`${r.name}|${r.link}`, r);
  }
  await writeFile(`${OUT}/reports.json`, JSON.stringify({
    recent: [...recent.values()].map(({ id, ...r }) => r),
    closures: live.closures.filter((c) => Date.parse(c.time) >= Date.now() - 24 * 3600e3).map(({ id, ...c }) => c),
    season: ver ? { start: ver.season, updated: ver.updated, ...ver.summary, zones: undefined, suggestions: undefined } : null,
  }));
  return live.reports;
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const streams = JSON.parse(await readFile('data/streams.geojson', 'utf8'));

  // Public geometry without internal fields.
  const pub = {
    type: 'FeatureCollection',
    features: streams.features.map((f) => ({
      type: 'Feature', id: f.id,
      properties: { sid: f.properties.sid, he: f.properties.he, en: f.properties.en, km: f.properties.km, zone: f.properties.zone },
      geometry: f.geometry,
    })),
  };
  const pubJson = JSON.stringify(pub);
  streamsVer = createHash('sha1').update(pubJson).digest('hex').slice(0, 10);
  await writeFile(`${OUT}/streams.geojson`, pubJson);
  const liveReports = await publishReports(streams);

  // Drainage basins (pipeline/build-basins.mjs): rain anywhere in a stream's basin counts,
  // delayed by its travel time to the outlet. Streams without one fall back to the
  // cells along the channel.
  const basins = existsSync('data/basins.json') ? JSON.parse(await readFile('data/basins.json', 'utf8')) : {};
  await mkdir(`${OUT}/basins`, { recursive: true });
  for (const [sid, b] of Object.entries(basins)) {
    await writeFile(`${OUT}/basins/${sid}.json`, JSON.stringify({ area: b.area, outlet: b.outlet, rects: b.rects }));
  }
  console.log(`basins: ${Object.keys(basins).length}`);
  const cellsOf = (f) => basins[f.properties.sid]?.cells.map((c) => c[0]) ?? f.properties.cells;

  const start = nowHourUtc();
  const cellIds = [...new Set(streams.features.flatMap(cellsOf))];
  const coarseIds = [...new Set(cellIds.map(coarse))];
  let ens, outlook, ensembleTime;
  try {
    const raw = await rawEnsemble(coarseIds);
    ens = sliceEnsemble(raw, start);
    outlook = raw.outlook;
    ensembleTime = raw.fetchedAt;
  } catch (e) {
    return fallback(e, pub);
  }

  let stations = [];
  let radar = null;
  const sources = ['open-meteo-ensemble', 'osm'];
  try {
    radar = await fetchRadarRain(cellIds);
    sources.push('rainviewer-radar');
    const wet = [...radar.cells.values()].filter((c) => c.h1 >= 1).length;
    console.log(`radar ${radar.time}: ${radar.frames} frames, ${wet} cells with >=1mm/h`);
  } catch (e) { console.warn('Radar failed:', String(e)); }
  if (process.env.IMS_TOKEN) {
    try {
      stations = await fetchImsObservations(process.env.IMS_TOKEN);
      sources.push('ims-stations');
      console.log(`IMS rain stations: ${stations.length}`);
    } catch (e) { console.warn('IMS failed:', String(e)); }
  }

  // Official IMS flood forecast (6-hour windows per sub-basin). Non-fatal.
  let official = new Map();
  let officialMeta = null;
  try {
    const [fc, ib] = await Promise.all([getJson(IMS_FORECAST_URL, 2), getJson(IMS_BASINS_URL, 2)]);
    const impacts = parseImpacts(fc);
    const list = streams.features.map((f) => {
      const g = f.geometry;
      const lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
      return { sid: f.properties.sid, he: f.properties.he || '', outlet: basins[f.properties.sid]?.outlet ?? null, pts: lines.flat() };
    });
    official = officialLevels(impacts, list, ib, start.getTime(), HOURS);
    officialMeta = { issued: fc?.data?.lastUpdate ?? fc?.data?.issueDate ?? null, impacts: impacts.length, streams: official.size };
    sources.push('ims-flood-forecast');
    console.log(`IMS official forecast: ${impacts.length} impacts -> ${official.size} streams`);
  } catch (e) { console.warn('IMS flood forecast failed:', String(e)); }

  const result = {};
  const alerts = [];
  // Agreement with the official forecast by region (model alone, next 48 hours), for the log.
  const cmp = {};
  const regionOf = (f) => {
    const c = f.geometry.coordinates.flat(2);
    let x = 0, y = 0;
    for (let i = 0; i < c.length; i += 2) { x += c[i]; y += c[i + 1]; }
    x /= c.length / 2; y /= c.length / 2;
    if (y < 30.9) return 'arava-eilat';
    if (y < 31.35) return x > 35.2 ? 'dead-sea-south' : 'negev';
    if (y < 31.9 && x > 35.25) return 'dead-sea-judean-desert';
    if (y < 32.5 && x > 35.4) return 'jordan-valley';
    if (y < 31.8 && x < 34.95) return 'south-coast';
    if (y >= 32.6 && x > 35.55) return 'golan';
    return y >= 32.5 ? 'north' : 'center-mountains';
  };
  for (const f of streams.features) {
    const { sid, km, he, en } = f.properties;
    const basin = basins[sid];
    const cells = cellsOf(f);
    let r, zone, antecedent, lagMax, area = null, outletZone = null, qPeak = null;
    if (basin) {
      // Group the basin's 0.1° parts by ensemble cell (0.2°).
      const byCoarse = new Map();
      for (const [id, a, lag] of basin.cells) {
        const [lat, lon] = cellCenter(id);
        const z = climateZone(lat, lon);
        const k = `${coarse(id)}|${z}`;
        const g = byCoarse.get(k) || { id: coarse(id), zone: z, area: 0, lagArea: 0 };
        g.area += a; g.lagArea += a * lag;
        byCoarse.set(k, g);
      }
      const groups = [...byCoarse.values()].filter((g) => ens.get(g.id)?.members.length);
      if (!groups.length) continue;
      area = basin.area;
      zone = basinZone(groups);
      const tot = groups.reduce((s, g) => s + g.area, 0);
      antecedent = groups.reduce((s, g) => s + g.area * ens.get(g.id).antecedent, 0) / tot;
      lagMax = Math.max(...groups.map((g) => g.lagArea / g.area));
      // Runoff from each part of the basin by its own ground, routed to the outlet.
      outletZone = climateZone(basin.outlet[1], basin.outlet[0]);
      const th = dischargeThresholds(area, outletZone);
      const wet = antecedent >= WET_ANTECEDENT_MM;
      const nMembers = Math.min(...groups.map((g) => ens.get(g.id).members.length));
      const ratios = [], rainM = [], peaks = [];
      for (let m = 0; m < nMembers; m++) {
        const n = PRE + HOURS;
        const parts = groups.map((g) => {
          const lag = g.lagArea / g.area;
          return { runoff: runoffSeries(ens.get(g.id).withPast[m], g.zone, wet), area: g.area, lag: Math.round(lag), keep: Math.exp(-TRANSMISSION_LOSS[outletZone] * lag) };
        });
        const q = outletDischarge(parts, n, Math.max(1, 0.25 * lagMax));
        ratios.push(q.map((x) => dischargeRatio(x, th)));
        peaks.push(Math.max(...q.slice(PRE)));
        const rain = new Array(n).fill(0);
        for (const g of groups) {
          const sr = ens.get(g.id).withPast[m];
          for (let i = 0; i < n; i++) rain[i] += (sr[i] || 0) * g.area / tot;
        }
        rainM.push(rain);
      }
      r = evaluateRatios(ratios, rainM, PRE);
      qPeak = Math.round(quantile(peaks.sort((a, b) => a - b), 0.9));
    } else {
      zone = f.properties.zone;
      const cellData = [...new Set(cells.map(coarse))].map((c) => ens.get(c)).filter((d) => d && d.members.length);
      if (!cellData.length) continue;
      const nMembers = Math.min(...cellData.map((d) => d.members.length));
      const members = [];
      for (let m = 0; m < nMembers; m++) members.push(catchmentSeries(cellData.map((d) => d.withPast[m])));
      antecedent = cellData.reduce((s, d) => s + d.antecedent, 0) / cellData.length;
      r = evaluateEnsemble(members, zone, antecedent, PRE);
    }
    // Real-time rain: gauges (only with an IMS token) or radar estimate over the basin.
    const obs = (stations.length && observedForStream(stations, cells)) || (radar && radarForStream(radar, cells, basin));
    if (obs) applyObservation(r, obs, zone, antecedent);
    // With a basin, levels are already timed at the outlet: the window only adds the recession.
    // Official forecast: never show less than the IMS level; where it raises ours, medium confidence.
    const of = official.get(sid);
    if (of) {
      const reg = regionOf(f);
      cmp[reg] ??= { ims: 0, both: 0, modelOnly: 0 };
      if (of.lv.slice(0, 48).some((x) => x > 0)) { cmp[reg].ims++; if (r.level.slice(0, 48).some((x) => x > 0)) cmp[reg].both++; }
    } else if (r.level.slice(0, 48).some((x) => x > 0)) { const reg = regionOf(f); cmp[reg] ??= { ims: 0, both: 0, modelOnly: 0 }; cmp[reg].modelOnly++; }
    if (of) {
      for (let h = 0; h < r.level.length; h++) {
        if (of.lv[h] > r.level[h]) { r.level[h] = of.lv[h]; r.conf[h] = Math.max(r.conf[h], CONF.MEDIUM); }
      }
    }
    // Flow reported in the news in the last 3 hours: it is happening now.
    const rep = liveReports.filter((x) => x.sids.includes(sid) && Date.now() - Date.parse(x.time) < 3 * 3600e3);
    if (rep.length) {
      for (let h = 0; h < Math.min(3, r.level.length); h++) { r.level[h] = Math.max(r.level[h], 2); r.conf[h] = CONF.HIGH; }
    }
    const win = basin ? flowWindow(r.level, km, 1, 2 + 0.3 * lagMax) : flowWindow(r.level, km);
    const peakI = Math.max(...r.p90);
    const maxLv = Math.max(...r.level);
    result[sid] = {
      lv: r.level.join(''),
      cf: r.conf.join(''),
      pr: r.prob.map((p) => Math.round(p * 100)),
      md: r.median,
      p9: r.p90,
      ant: Math.round(antecedent),
      win,
      lag: basin ? Math.round(lagMax * 10) / 10 : lagHours(km),
      q: maxLv > 0 ? (qPeak ?? peakDischarge(peakI, km, zone, antecedent, area)) : 0,
      obs: r.observed || null,
      ...(basin ? { area: Math.round(area), bz: zone } : {}),
      ...(rep.length ? { rep: rep[rep.length - 1].time } : {}),
      ...(of ? { of: of.lv.join(''), oft: of.text, ofn: of.name } : {}),
    };
    const lv24 = Math.max(...r.level.slice(0, 24));
    if (lv24 >= 2) {
      const at = r.level.findIndex((l) => l >= 2);
      alerts.push({ sid, he, en, zone, level: lv24, conf: r.conf[at], startHour: at, start: new Date(start.getTime() + at * 3600e3).toISOString() });
    }
  }

  // Forecast rain field for the map's time slider: ensemble mean per 0.2° cell.
  const rain = { pts: [], v: [] };
  for (const [id, d] of ens) {
    if (!d.members.length) continue;
    const mean = d.members[0].map((_, h) => Math.round((d.members.reduce((a, m) => a + m[h], 0) / d.members.length) * 10) / 10);
    if (mean.every((x) => x === 0)) continue;
    rain.pts.push(coarseCenter(id));
    rain.v.push(mean);
  }

  const generated = new Date().toISOString();
  await writeFile(`${OUT}/forecast.json`, JSON.stringify({
    streamsVer,
    rain,
    generated, start: start.toISOString(), hours: HOURS, models: MODELS, sources, outlook, streams: result,
    radarTime: radar?.time ?? null, ensembleTime, official: officialMeta,
  }));
  await writeFile(`${OUT}/alerts.json`, JSON.stringify({ generated, alerts }));
  for (const [k, v] of Object.entries(cmp)) console.log(`vs IMS ${k}: IMS ${v.ims}, model also ${v.both}, model only ${v.modelOnly}`);
  console.log(`streams evaluated: ${Object.keys(result).length}, alerts(24h, >=moderate): ${alerts.length}`);
}

await main();
