// Generate demo data (approximate stream lines, synthetic storm) for local
// development without network access. Runs the real risk engine.
import { writeFile, mkdir } from 'node:fs/promises';
import { evaluateEnsemble, flowWindow, peakDischarge, lagHours, climateZone, applyObservation } from './lib/risk.mjs';
import { lineLengthKm } from './lib/geo.mjs';

const S = [
  ['zin', 'נחל צין', 'Nahal Zin', [[34.8, 30.63], [34.85, 30.85], [35.05, 30.88], [35.25, 30.93], [35.37, 30.97]]],
  ['arugot', 'נחל ערוגות', 'Nahal Arugot', [[35.2, 31.43], [35.3, 31.45], [35.39, 31.46]]],
  ['darga', 'נחל דרגה', 'Nahal Darga', [[35.2, 31.62], [35.32, 31.6], [35.42, 31.6]]],
  ['kidron', 'נחל קדרון', 'Nahal Kidron', [[35.24, 31.78], [35.29, 31.72], [35.36, 31.7], [35.45, 31.69]]],
  ['paran', 'נחל פארן', 'Nahal Paran', [[34.65, 30.1], [34.85, 30.25], [35.05, 30.33], [35.17, 30.36]]],
  ['besor', 'נחל הבשור', 'Nahal Besor', [[34.7, 31.05], [34.55, 31.25], [34.4, 31.4]]],
  ['amud', 'נחל עמוד', 'Nahal Amud', [[35.47, 33.0], [35.5, 32.92], [35.55, 32.85]]],
  ['alexander', 'נחל אלכסנדר', 'Alexander Stream', [[35.05, 32.33], [34.95, 32.38], [34.87, 32.4]]],
];
const HOURS = 72, MEMBERS = 30;
let seed = 42; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

function stormAt(lon, lat, h) {
  // A storm crossing the Judean desert hours ~16–30, northern rain ~48–60.
  const judean = Math.exp(-(((lon - 35.32) / 0.15) ** 2 + ((lat - 31.55) / 0.25) ** 2)) * Math.exp(-(((h - 22) / 5) ** 2)) * 7;
  const north = Math.exp(-(((lat - 32.9) / 0.4) ** 2)) * Math.exp(-(((h - 54) / 6) ** 2)) * 5;
  const negev = Math.exp(-(((lat - 30.8) / 0.3) ** 2)) * Math.exp(-(((h - 40) / 4) ** 2)) * 5;
  return judean + north + negev;
}

const now = new Date(); now.setUTCMinutes(0, 0, 0);
const features = [], streams = {};
S.forEach(([id, he, en, line], i) => {
  const km = Math.round(lineLengthKm(line) * 10) / 10;
  const [lon, lat] = line[Math.floor(line.length / 2)];
  const zone = climateZone(lat, lon);
  features.push({ type: 'Feature', id: i, properties: { sid: id, he, en, km, zone }, geometry: { type: 'MultiLineString', coordinates: [line] } });
  const members = [];
  for (let m = 0; m < MEMBERS; m++) {
    const shift = Math.round((rnd() - 0.5) * 6), scale = 0.4 + rnd() * 1.4;
    members.push(Array.from({ length: HOURS }, (_, h) => Math.max(0, stormAt(lon, lat, h + shift) * scale)));
  }
  const r = evaluateEnsemble(members, zone, id === 'amud' ? 25 : 5);
  if (id === 'kidron') applyObservation(r, { source: 'radar', time: new Date(Date.now() - 600e3).toISOString(), h1: 6, h2: 13, h3: 13 }, zone, 5);
  streams[id] = {
    lv: r.level.join(''), cf: r.conf.join(''), pr: r.prob.map((p) => Math.round(p * 100)), md: r.median, p9: r.p90,
    ant: id === 'amud' ? 25 : 5, win: flowWindow(r.level, km), lag: lagHours(km),
    q: Math.max(...r.level) ? peakDischarge(Math.max(...r.p90), km, zone) : 0, obs: r.observed || null,
  };
});
const regions = [['north', 'צפון וגולן', 'North & Golan'], ['center', 'מרכז ושפלה', 'Center & Coast'], ['jerusalem', 'הרי ירושלים', 'Jerusalem hills'],
  ['judean', 'מדבר יהודה וים המלח', 'Judean Desert & Dead Sea'], ['negev', 'נגב', 'Negev'], ['arava', 'ערבה ואילת', 'Arava & Eilat']];
const outlook = regions.map(([id, he, en], k) => ({ id, he, en, days: Array.from({ length: 7 }, (_, d) => {
  const date = new Date(now.getTime() + d * 86400e3).toISOString().slice(0, 10);
  const mm = Math.round(Math.max(0, (k === 3 && d === 1 ? 22 : k === 0 && d === 2 ? 18 : rnd() * 8 - 3)) * 10) / 10;
  return { date, mm, pop: Math.round(Math.min(100, mm * 8)), code: mm > 1 ? 63 : 2, tmax: 18, tmin: 9 };
}) }));
const rain = { pts: [], v: [] };
for (let lat = 29.6; lat < 33.4; lat += 0.2) for (let lon = 34.3; lon < 35.9; lon += 0.2) {
  const v = Array.from({ length: HOURS }, (_, h) => Math.round(stormAt(lon, lat, h) * 10) / 10);
  if (v.some((x) => x > 0.1)) { rain.pts.push([Math.round(lat * 10) / 10, Math.round(lon * 10) / 10]); rain.v.push(v); }
}
await mkdir('public/data', { recursive: true });
await writeFile('public/data/streams.geojson', JSON.stringify({ type: 'FeatureCollection', features }));
await writeFile('public/data/forecast.json', JSON.stringify({ generated: new Date().toISOString(), start: now.toISOString(), hours: HOURS, models: 'demo', sources: ['demo'], demo: true, outlook, streams, rain, radarTime: new Date(Date.now() - 600e3).toISOString() }));
console.log('demo data written');
