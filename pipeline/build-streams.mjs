// Build the stream network from OpenStreetMap (Overpass API).
// Output: data/streams.geojson  (committed; rebuild occasionally)
// Usage: node pipeline/build-streams.mjs [--min-km 4]
import { writeFile, mkdir } from 'node:fs/promises';
import { connectedGroups, lineLengthKm, samplePoints, simplify, cellId, round4 } from './lib/geo.mjs';
import { climateZone, dominantZone } from './lib/risk.mjs';

const MIN_KM = Number(process.argv[process.argv.indexOf('--min-km') + 1]) || 3;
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
  [35.87, 32.90], [35.75, 32.72], [35.58, 32.65], [35.575, 32.40], [35.56, 32.10],
  [35.56, 31.75], [35.53, 31.40], [35.45, 31.10], [35.40, 30.95], [35.30, 30.60],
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

// Perennial rivers do not behave like flash-flood wadis; leave them out.
// The Arabic-only wadis near Eilat drain west into Sinai.
const EXCLUDE = new Set(['נהר הירדן', 'הירדן', 'נהר הירמוך', 'הירמוך', 'ירמוך', 'نهر اليرموك', 'نهر الأردن',
  'وادي البيضاء', 'وادي أبو إدبة', 'وادي الجرينات', 'وادي البيضة']);

// Hebrew (and English) names for streams that OSM names only in Arabic or English.
const HE_NAMES = {
  'وادي المطوي': ['ואדי אל-מטווי', 'Wadi al-Mutawi'],
  'وادي الكسلان': ['ואדי אל-כסלאן', 'Wadi al-Kaslan'],
  'وادي الجاموس': ['ואדי אל-ג\'אמוס', 'Wadi al-Jamus'],
  'Wadi Talat ed Dumm - Ascent of Blood': ['ואדי טלעת א-דם (מעלה אדומים)', 'Wadi Talat ed-Dumm'],
  'وادي الزهر': ['ואדי א-זהר', 'Wadi az-Zahr'],
  'Wadi Abu ed Diba': ['ואדי אבו א-דיבה', 'Wadi Abu ed-Diba'],
  'وادي الأسد': ['ואדי אל-אסד', 'Wadi al-Asad'],
  'وادي السلقا': ['ואדי א-סלקא', 'Wadi as-Salqa'],
};
const AR = { 'ا': 'א', 'أ': 'א', 'إ': 'א', 'آ': 'א', 'ء': 'א', 'ئ': 'א', 'ى': 'א', 'ب': 'ב', 'ت': 'ת', 'ث': 'ת\'',
  'ج': 'ג\'', 'ح': 'ח', 'خ': 'ח\'', 'د': 'ד', 'ذ': 'ד\'', 'ر': 'ר', 'ز': 'ז', 'س': 'ס', 'ش': 'ש', 'ص': 'צ',
  'ض': 'צ\'', 'ط': 'ט', 'ظ': 'ט\'', 'ع': 'ע', 'غ': 'ע\'', 'ف': 'פ', 'ق': 'ק', 'ك': 'כ', 'ل': 'ל', 'م': 'מ',
  'ن': 'נ', 'ه': 'ה', 'ة': 'ה', 'و': 'ו', 'ؤ': 'ו', 'ي': 'י' };
const FINAL = { 'כ': 'ך', 'מ': 'ם', 'נ': 'ן', 'פ': 'ף', 'צ': 'ץ' };
/** Rough Arabic -> Hebrew transliteration, used only when no Hebrew name exists. */
export function transliterate(ar) {
  return ar.split(/\s+/).map((w) => {
    const pre = w.startsWith('ال') && w.length > 3 ? 'אל-' : '';
    const h = [...(pre ? w.slice(2) : w)].map((c) => AR[c] ?? '').join('');
    return pre + h.replace(/([כמנפצ])$/, (c) => FINAL[c]);
  }).join(' ').replace(/^ואדי\b|^وادي/, 'ואדי');
}
function hebrewName(tags) {
  if (tags['name:he']) return tags['name:he'];
  const name = tags.name || '';
  if (/[\u0590-\u05FF]/.test(name)) return name;
  for (const k of [name, tags['name:en'], tags['name:ar']]) if (k && HE_NAMES[k]) return HE_NAMES[k][0];
  const ar = /[\u0600-\u06FF]/.test(name) ? name : tags['name:ar'];
  return ar ? transliterate(ar) : name;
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
  const raw = el.tags.name || el.tags['name:en'] || el.tags['name:ar'] || '';
  if (EXCLUDE.has(raw)) continue;
  const he = hebrewName(el.tags);
  const en = el.tags['name:en'] || HE_NAMES[raw]?.[1] || '';
  if (!byName.has(he)) byName.set(he, { en, ways: [] });
  const entry = byName.get(he);
  if (!entry.en && en) entry.en = en;
  entry.ways.push(coords);
}

const features = [];
const dropped = [];
for (const [he, { en, ways }] of byName) {
  if (EXCLUDE.has(he)) continue;
  for (const group of connectedGroups(ways)) {
    const lengthKm = group.reduce((s, w) => s + lineLengthKm(w), 0);
    if (lengthKm < MIN_KM) { dropped.push(`${he} ${lengthKm.toFixed(1)}`); continue; }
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
console.log(`dropped (shorter than ${MIN_KM} km): ${dropped.length}`);
console.log(dropped.sort().join('; '));
