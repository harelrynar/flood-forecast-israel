// Real-time rain estimate from RainViewer radar tiles (free API, attribution
// required). Tiles are decoded back to dBZ via the published "Universal Blue"
// palette, converted to rain rate with Marshall-Palmer (Z = 200 R^1.6) and
// summed over the past 1-2 hours for every forecast cell.
import { PNG } from 'pngjs';
import { CELL, cellId } from './geo.mjs';

const Z = 7; // max zoom offered by the free API
// Universal Blue rain palette, dBZ 15..64 (opaque colours). Source:
// https://www.rainviewer.com/files/rainviewer_api_colors_table.csv
const PALETTE_HEX = {
  15: '88ddee', 16: '6cd1eb', 17: '51c5e8', 18: '36bae5', 19: '1baee2', 20: '00a3e0', 21: '009ad5', 22: '0091ca', 23: '0088bf', 24: '007fb4',
  25: '0077aa', 26: '0070a3', 27: '00699c', 28: '006295', 29: '005b8e', 30: '005588', 31: '005180', 32: '004e78', 33: '004a70', 34: '004768',
  35: 'ffee00', 36: 'ffe000', 37: 'ffd200', 38: 'ffc500', 39: 'ffb700', 40: 'ffaa00', 41: 'ff9f00', 42: 'ff9500', 43: 'ff8b00', 44: 'ff8100',
  45: 'ff4400', 46: 'f23600', 47: 'e62800', 48: 'd91b00', 49: 'cd0d00', 50: 'c10000', 51: 'a80000', 52: '8f0000', 53: '760000', 54: '5d0000',
  55: 'ffaaff', 56: 'ff9fff', 57: 'ff95ff', 58: 'ff8bff', 59: 'ff81ff', 60: 'ff77ff', 61: 'ff6cff', 62: 'ff62ff', 63: 'ff58ff', 64: 'ff4eff',
};
const PALETTE = Object.entries(PALETTE_HEX).map(([dbz, h]) => [Number(dbz), parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]);
const lut = new Map();

/** dBZ for an RGBA pixel, or null when no (or very light) rain. */
export function pixelToDbz(r, g, b, a) {
  if (a < 250) return null; // below 15 dBZ the palette is translucent: ignore drizzle/clutter
  const key = (r << 16) | (g << 8) | b;
  if (lut.has(key)) return lut.get(key);
  let best = null, bestD = Infinity;
  for (const [dbz, pr, pg, pb] of PALETTE) {
    const d = (pr - r) ** 2 + (pg - g) ** 2 + (pb - b) ** 2;
    if (d < bestD) { bestD = d; best = dbz; }
  }
  const v = bestD <= 300 ? best : null;
  lut.set(key, v);
  return v;
}

/** Marshall-Palmer rain rate (mm/h), capped at 55 dBZ to limit hail bias. */
export function dbzToRate(dbz) {
  const z = 10 ** (Math.min(dbz, 55) / 10);
  return (z / 200) ** (1 / 1.6);
}

const tileX = (lon) => Math.floor(((lon + 180) / 360) * 2 ** Z);
const tileY = (lat) => {
  const r = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** Z);
};
const pxLon = (x, px) => ((x * 256 + px) / (256 * 2 ** Z)) * 360 - 180;
const pxLat = (y, py) => {
  const n = Math.PI - (2 * Math.PI * (y * 256 + py)) / (256 * 2 ** Z);
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
};

async function fetchPng(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} -> ${res.status}`);
  return PNG.sync.read(Buffer.from(await res.arrayBuffer()));
}

/** Mean rain rate per cell for one decoded frame. */
export function frameCellRates(tiles, wanted) {
  const sum = new Map(), cnt = new Map();
  for (const { x, y, png } of tiles) {
    for (let py = 0; py < 256; py++) {
      const lat = pxLat(y, py);
      for (let px = 0; px < 256; px++) {
        const id = cellId(lat, pxLon(x, px));
        if (!wanted.has(id)) continue;
        const i = (py * 256 + px) * 4;
        const dbz = pixelToDbz(png.data[i], png.data[i + 1], png.data[i + 2], png.data[i + 3]);
        sum.set(id, (sum.get(id) || 0) + (dbz == null ? 0 : dbzToRate(dbz)));
        cnt.set(id, (cnt.get(id) || 0) + 1);
      }
    }
  }
  const out = new Map();
  for (const [id, s] of sum) out.set(id, s / cnt.get(id));
  return out;
}

/**
 * @param cellIds forecast cells to estimate
 * @returns {time, frames, cells: Map<cell,{h1,h2}>} rain in mm over the last 1 and 2 hours
 */
export async function fetchRadarRain(cellIds) {
  const meta = await (await fetch('https://api.rainviewer.com/public/weather-maps.json')).json();
  const past = meta.radar?.past || [];
  if (!past.length) throw new Error('no radar frames');
  const latest = past.at(-1).time;
  const wanted = new Set(cellIds);
  const lats = cellIds.map((c) => Number(c.split('_')[0]) * CELL);
  const lons = cellIds.map((c) => Number(c.split('_')[1]) * CELL);
  const xs = [], ys = [];
  for (let x = tileX(Math.min(...lons)); x <= tileX(Math.max(...lons) + CELL); x++) xs.push(x);
  for (let y = tileY(Math.max(...lats) + CELL); y <= tileY(Math.min(...lats)); y++) ys.push(y);

  const h1 = new Map(), h2 = new Map();
  let used = 0;
  for (const frame of past) {
    const ageMin = (latest - frame.time) / 60;
    if (ageMin > 120) continue;
    const tiles = [];
    for (const x of xs) for (const y of ys) {
      tiles.push({ x, y, png: await fetchPng(`${meta.host}${frame.path}/256/${Z}/${x}/${y}/2/0_0.png`) });
    }
    const rates = frameCellRates(tiles, wanted);
    const dtH = 10 / 60; // frames are 10 minutes apart
    for (const [id, r] of rates) {
      h2.set(id, (h2.get(id) || 0) + r * dtH);
      if (ageMin < 60) h1.set(id, (h1.get(id) || 0) + r * dtH);
    }
    used++;
  }
  const cells = new Map();
  for (const id of cellIds) cells.set(id, { h1: round1(h1.get(id) || 0), h2: round1(h2.get(id) || 0) });
  return { time: new Date(latest * 1000).toISOString(), frames: used, cells };
}
const round1 = (x) => Math.round(x * 10) / 10;
