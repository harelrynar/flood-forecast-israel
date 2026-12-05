// Daily (November to May): save today's forecast, collect flood reports from
// Hebrew news, and score past forecasts against them.
// Writes history/snapshots/YYYY-MM-DD.json, history/reports.json, history/verification.json
// Env: SITE_URL (where forecast.json and streams.geojson are published), FORCE=1 to run off-season.
import { readFile, writeFile, mkdir, readdir, unlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import {
  parseRss, isFloodReport, matchNames, israelDay, inSeason, seasonStart,
  scoreReport, falseAlarms, summarize,
} from './lib/reports.mjs';

const DIR = 'history';
const SNAP_DIR = `${DIR}/snapshots`;
const QUERIES = ['שיטפון בנחל', 'שטפון בנחל', 'זרימה בנחל', 'נחל הוצף', 'חילוץ שיטפון נחל'];
const UA = { 'User-Agent': 'flood-forecast-israel (github.com/harelrynar/flood-forecast-israel)' };
const now = Date.now();

if (!inSeason(now) && !process.env.FORCE) {
  console.log('Off season (June to October): nothing to do');
  process.exit(0);
}

async function getText(url) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(60000) });
      if (r.ok) return await r.text();
      console.warn(url, r.status);
    } catch (e) { console.warn(url, String(e)); }
    await new Promise((r) => setTimeout(r, 5000 * (i + 1)));
  }
  return null;
}
async function readJson(path, dflt) {
  try { return JSON.parse(await readFile(path, 'utf8')); } catch { return dflt; }
}
async function siteJson(name) {
  if (existsSync(`public/data/${name}`) && !process.env.SITE_URL) return readJson(`public/data/${name}`, null);
  const base = (process.env.SITE_URL || '').replace(/\/$/, '');
  const t = await getText(`${base}/data/${name}?v=${now}`);
  return t ? JSON.parse(t) : null;
}

await mkdir(SNAP_DIR, { recursive: true });
const [fc, streams] = await Promise.all([siteJson('forecast.json'), siteJson('streams.geojson')]);
if (!streams) throw new Error('streams.geojson not available');

// Stream names -> sids / zone
const sidsByName = new Map(), zoneByName = new Map(), nameBySid = new Map();
for (const f of streams.features) {
  const { he, sid, zone } = f.properties;
  if (!sidsByName.has(he)) sidsByName.set(he, []);
  sidsByName.get(he).push(sid);
  if (!zoneByName.has(he)) zoneByName.set(he, zone);
  nameBySid.set(sid, he);
}
const names = [...sidsByName.keys()].sort((a, b) => b.length - a.length);

// 1. Snapshot of the current forecast (only streams with any risk, to keep it small).
if (fc && !fc.unavailable && !fc.stale) {
  const lv = {};
  for (const [sid, s] of Object.entries(fc.streams)) if (/[1-3]/.test(s.lv)) lv[sid] = s.lv;
  await writeFile(`${SNAP_DIR}/${israelDay(now)}.json`, JSON.stringify({ issued: fc.generated, start: fc.start, lv }));
  console.log(`snapshot: ${Object.keys(lv).length} streams with risk`);
} else console.warn('no fresh forecast to snapshot');

// 2. Flood reports from the last two days of Hebrew news.
const reports = await readJson(`${DIR}/reports.json`, []);
const known = new Set(reports.map((r) => r.id));
let added = 0;
for (const q of QUERIES) {
  const xml = await getText(`https://news.google.com/rss/search?q=${encodeURIComponent(`${q} when:2d`)}&hl=he&gl=IL&ceid=IL:he`);
  if (!xml) continue;
  for (const item of parseRss(xml)) {
    if (now - Date.parse(item.time) > 48 * 3600e3 || !isFloodReport(item.title)) continue;
    for (const name of matchNames(item.title, names)) {
      const id = `${israelDay(item.time)}|${name}|${item.link}`;
      if (known.has(id)) continue;
      known.add(id); added++;
      reports.push({ id, name, sids: sidsByName.get(name), title: item.title, link: item.link, source: item.source, time: item.time });
    }
  }
}
reports.sort((a, b) => a.time.localeCompare(b.time));
await writeFile(`${DIR}/reports.json`, JSON.stringify(reports, null, 1));
console.log(`reports: ${added} new, ${reports.length} total`);

// 3. Verification for this season.
const season = seasonStart(now);
const snapFiles = (await readdir(SNAP_DIR)).filter((f) => f.endsWith('.json')).sort();
const snapshots = [];
for (const f of snapFiles) {
  if (f < `${Number(season.slice(0, 4)) - 1}`) { await unlink(`${SNAP_DIR}/${f}`); continue; } // keep ~2 seasons
  const s = await readJson(`${SNAP_DIR}/${f}`, null);
  if (s) snapshots.push(s);
}
snapshots.sort((a, b) => a.issued.localeCompare(b.issued));

// One event per stream name per day (several articles can report the same flood).
const events = new Map();
for (const r of reports) {
  if (israelDay(r.time) < season) continue;
  const key = `${israelDay(r.time)}|${r.name}`;
  if (!events.has(key)) events.set(key, { day: israelDay(r.time), name: r.name, sids: r.sids, time: r.time, title: r.title, link: r.link, source: r.source });
}
const scored = [...events.values()].map((e) => ({ ...e, ...scoreReport(e, snapshots) }));
const alarmsByDay = {};
for (const s of snapshots) {
  if (israelDay(s.issued) < season) continue;
  const fa = falseAlarms(s, reports, (sid) => nameBySid.get(sid), now);
  if (fa) alarmsByDay[israelDay(s.issued)] = fa;
}
const summary = summarize(scored, alarmsByDay, (n) => zoneByName.get(n));
await writeFile(`${DIR}/verification.json`, JSON.stringify({
  updated: new Date(now).toISOString(), season, summary,
  events: scored.slice(-60).map(({ sids, ...e }) => e),
  falseAlarms: alarmsByDay,
}, null, 1));
console.log(`season ${season}: ${summary.reports} reported floods, hit ${summary.hit}, partial ${summary.partial}, miss ${summary.miss}, unknown ${summary.unknown}, false alarms ${summary.falseAlarms}`);
for (const s of summary.suggestions) console.log(`suggestion: ${s.zone} ${s.action} (${s.why})`);
