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
way["waterway"~"^(river|stream|wadi)$"]["name"](29.45,34.2,33.45,35.95);
out tags geom;`;

// Approximate outline of Israel, Judea & Samaria and the Golan Heights (lon, lat).
// Streams are kept when most of their vertices fall inside it.
const REGION = [
  [35.10, 33.09], [35.50, 33.09], [35.57, 33.28], [35.80, 33.33], [35.85, 33.20],
  [35.87, 32.90], [35.75, 32.72], [35.57, 32.65], [35.55, 32.40], [35.53, 32.10],
  [35.55, 31.75], [35.53, 31.40], [35.45, 31.10], [35.40, 30.95], [35.30, 30.60],
  [35.15, 30.20], [35.02, 29.55], [34.95, 29.50], [34.90, 29.49], [34.70, 29.95],
  [34.55, 30.40], [34.40, 30.85], [34.27, 31.22], [34.25, 31.32], [34.48, 31.60],
  [34.68, 31.95], [34.80, 32.30], [34.92, 32.80], [35.00, 32.95], [35.10, 33.09],
];
function inRegion([x, y]) {
  let inside = false;
  for (let i = 0, j = REGION.length - 1; i < REGION.length; j = i++) {
    const [xi, yi] = REGION[i], [xj, yj] = REGION[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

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
  const coords = el.geometry.map((p) => [p.lon, p.lat]);
  if (coords.filter(inRegion).length < coords.length / 2) continue;
  const he = el.tags['name:he'] || el.tags.name || el.tags['name:en'] || el.tags['name:ar'];
  const en = el.tags['name:en'] || '';
  if (!byName.has(he)) byName.set(he, { en, ways: [] });
  const entry = byName.get(he);
  if (!entry.en && en) entry.en = en;
  entry.ways.push(coords);
}

// Perennial rivers do not behave like flash-flood wadis; leave them out.
const EXCLUDE = new Set(['נהר הירדן', 'הירדן', 'נהר הירמוך', 'הירמוך', 'ירמוך', 'نهر اليرموك', 'نهر الأردن']);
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
