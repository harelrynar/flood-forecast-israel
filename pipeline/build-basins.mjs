// Drainage basin of every stream, from the free AWS Terrain Tiles DEM (Terrarium, zoom 10, ~130 m).
// Reads data/streams.geojson, writes data/basins.json:
//   { sid: { area, outlet: [lon, lat], cells: [[cellId, areaKm2, lagH]], rects: [[x0, y0, x1, y1]] } }
// cells: the basin split over the 0.1° forecast grid, with the travel time of water from
// each part of the basin to the stream's outlet. rects: basin outline in 0.01° squares.
import { readFile, writeFile } from 'node:fs/promises';
import { PNG } from 'pngjs';
import { cellId, lineLengthKm } from './lib/geo.mjs';
import {
  mercator, decodeTerrarium, priorityFlood, accumulate, labelOutlets, stepLength, pickOutlet,
  squaresToRects, travelHours,
} from './lib/hydro.mjs';

const Z = 10;
// Covers Israel and every basin draining into it (Sinai for Paran, Golan heights, Jordan side of the rift).
const BBOX = { west: 33.6, east: 36.6, south: 28.9, north: 33.6 };
const TILE = (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
const UA = { 'User-Agent': 'flood-forecast-israel (github.com/harelrynar/flood-forecast-israel)' };

const M = mercator(Z);
const tx0 = Math.floor(M.gx(BBOX.west) / 256), tx1 = Math.floor(M.gx(BBOX.east) / 256);
const ty0 = Math.floor(M.gy(BBOX.north) / 256), ty1 = Math.floor(M.gy(BBOX.south) / 256);
const W = (tx1 - tx0 + 1) * 256, H = (ty1 - ty0 + 1) * 256, N = W * H;
console.log(`DEM grid ${W}x${H} (${(tx1 - tx0 + 1) * (ty1 - ty0 + 1)} tiles at z${Z})`);

async function tile(x, y) {
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(TILE(Z, x, y), { headers: UA, signal: AbortSignal.timeout(60000) });
      if (!r.ok) throw new Error(`${r.status}`);
      const png = PNG.sync.read(Buffer.from(await r.arrayBuffer()));
      return decodeTerrarium(png.data, 256 * 256);
    } catch (e) {
      if (i === 3) throw new Error(`tile ${x}/${y}: ${e}`);
      await new Promise((r) => setTimeout(r, 3000 * (i + 1)));
    }
  }
}

const elev = new Float32Array(N);
const jobs = [];
for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) jobs.push([tx, ty]);
for (let i = 0; i < jobs.length; i += 12) {
  await Promise.all(jobs.slice(i, i + 12).map(async ([tx, ty]) => {
    const t = await tile(tx, ty);
    const ox = (tx - tx0) * 256, oy = (ty - ty0) * 256;
    for (let r = 0; r < 256; r++) elev.set(t.subarray(r * 256, r * 256 + 256), (oy + r) * W + ox);
  }));
}
console.log('DEM loaded');

// Geometry per row / column.
const rowLat = new Float64Array(H), colLon = new Float64Array(W), rowPixelM = new Float64Array(H);
for (let y = 0; y < H; y++) { rowLat[y] = M.lat(ty0 * 256 + y + 0.5); rowPixelM[y] = M.pixelM(rowLat[y]); }
for (let x = 0; x < W; x++) colLon[x] = M.lon(tx0 * 256 + x + 0.5);
const pixOf = (lon, lat) => {
  const x = Math.floor(M.gx(lon) - tx0 * 256), y = Math.floor(M.gy(lat) - ty0 * 256);
  return x < 0 || y < 0 || x >= W || y >= H ? -1 : y * W + x;
};

// The Dead Sea is a closed basin: its surface drains nowhere, so seed it as an outlet.
const sinks = new Uint8Array(N);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const lat = rowLat[y], lon = colLon[x];
  if (lat > 30.9 && lat < 31.85 && lon > 35.3 && lon < 35.65 && elev[y * W + x] < -395) sinks[y * W + x] = 1;
}

const t0 = Date.now();
const { parent, order } = priorityFlood(elev, W, H, sinks);
const area = new Float32Array(N);
for (let y = 0; y < H; y++) area.fill((rowPixelM[y] ** 2) / 1e6, y * W, y * W + W);
const acc = accumulate(parent, order, area);
console.log(`flow routing ${((Date.now() - t0) / 1000).toFixed(1)}s`);

// Outlet of every stream.
const streams = JSON.parse(await readFile('data/streams.geojson', 'utf8'));
const outletAt = new Int32Array(N).fill(-1);
const outlets = []; // {pix, sids: []}
const outletOfStream = new Map();
for (const f of streams.features) {
  const cands = [];
  for (const line of f.geometry.coordinates) {
    // Densify to ~100 m and remember the distance from the nearest line end.
    const pts = [];
    for (let i = 0; i < line.length - 1; i++) {
      const [a, b] = [line[i], line[i + 1]];
      const steps = Math.max(1, Math.ceil(lineLengthKm([a, b]) / 0.1));
      for (let s = 0; s < steps; s++) pts.push([a[0] + ((b[0] - a[0]) * s) / steps, a[1] + ((b[1] - a[1]) * s) / steps]);
    }
    pts.push(line[line.length - 1]);
    const total = pts.length;
    pts.forEach(([lon, lat], i) => {
      const p = pixOf(lon, lat);
      if (p < 0) return;
      // Snap to the strongest flow line within one pixel.
      let best = p;
      const px = p % W, py = (p - px) / W;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const q = (py + dy) * W + px + dx;
        if (q >= 0 && q < N && acc[q] > acc[best]) best = q;
      }
      cands.push({ pix: best, acc: acc[best], fromEndM: Math.min(i, total - 1 - i) * 100 });
    });
  }
  const o = pickOutlet(cands);
  if (!o) continue;
  let idx = outletAt[o.pix];
  if (idx < 0) { idx = outlets.length; outlets.push({ pix: o.pix, sids: [] }); outletAt[o.pix] = idx; }
  outlets[idx].sids.push(f.properties.sid);
  outletOfStream.set(f.properties.sid, idx);
}
console.log(`outlets: ${outlets.length} for ${streams.features.length} streams`);

const { label, dist } = labelOutlets(parent, order, outletAt, W, rowPixelM);

// Per outlet: forecast cells {area, area*dist} and 0.01° squares of its own sub-basin.
const own = outlets.map(() => ({ cells: new Map(), squares: new Set() }));
const row01 = Array.from(rowLat, (lat) => Math.floor(lat / 0.1)), col01 = Array.from(colLon, (lon) => Math.floor(lon / 0.1));
const row001 = Array.from(rowLat, (lat) => Math.floor(lat * 100)), col001 = Array.from(colLon, (lon) => Math.floor(lon * 100));
for (let y = 0; y < H; y++) {
  const a = (rowPixelM[y] ** 2) / 1e6;
  for (let x = 0; x < W; x++) {
    const i = y * W + x, l = label[i];
    if (l < 0) continue;
    const o = own[l];
    const key = row01[y] * 10000 + col01[x];
    const c = o.cells.get(key);
    if (c) { c[0] += a; c[1] += a * dist[i]; } else o.cells.set(key, [a, a * dist[i]]);
    o.squares.add(row001[y] * 100000 + col001[x]);
  }
}

// Outlet tree: each outlet drains into the first outlet downstream of it.
const children = outlets.map(() => []);
outlets.forEach((o, i) => {
  const p = parent[o.pix];
  if (p < 0 || label[p] < 0) return;
  children[label[p]].push({ idx: i, shift: dist[p] + stepLength(o.pix, p, W, rowPixelM) });
});

// Whole basin of an outlet = its own part + upstream outlets' basins (memoised, upstream first).
const full = new Array(outlets.length);
const byAcc = outlets.map((_, i) => i).sort((a, b) => acc[outlets[a].pix] - acc[outlets[b].pix]);
for (const i of byAcc) {
  const cells = new Map([...own[i].cells].map(([k, v]) => [k, [...v]]));
  const squares = new Set(own[i].squares);
  for (const { idx, shift } of children[i]) {
    for (const [k, [a, ad]] of full[idx].cells) {
      const c = cells.get(k);
      if (c) { c[0] += a; c[1] += ad + a * shift; } else cells.set(k, [a, ad + a * shift]);
    }
    for (const s of full[idx].squares) squares.add(s);
  }
  full[i] = { cells, squares };
}

const keyToCell = (k) => `${Math.floor(k / 10000)}_${k % 10000}`;
const out = {};
let biggest = { area: 0 };
for (const f of streams.features) {
  const idx = outletOfStream.get(f.properties.sid);
  if (idx == null) continue;
  const { cells, squares } = full[idx];
  const list = [...cells].map(([k, [a, ad]]) => [keyToCell(k), Math.round(a * 10) / 10, Math.round(travelHours(ad / a) * 10) / 10])
    .filter((c) => c[1] >= 0.05)
    .sort((a, b) => b[1] - a[1]);
  const total = Math.round(list.reduce((s, c) => s + c[1], 0) * 10) / 10;
  const p = outlets[idx].pix, px = p % W, py = (p - px) / W;
  out[f.properties.sid] = {
    area: total,
    outlet: [Math.round(colLon[px] * 1e4) / 1e4, Math.round(rowLat[py] * 1e4) / 1e4],
    cells: list,
    rects: squaresToRects(squares),
  };
  if (total > biggest.area) biggest = { area: total, he: f.properties.he };
}
await writeFile('data/basins.json', JSON.stringify(out));
const areas = Object.values(out).map((b) => b.area).sort((a, b) => a - b);
console.log(`basins: ${areas.length}, median ${areas[Math.floor(areas.length / 2)]} km², largest ${biggest.he} ${biggest.area} km²`);
for (const name of ['נחל פרת', 'נחל קדרון', 'נחל ערוגות', 'נחל צאלים', 'נחל צין', 'נחל פארן', 'נחל בשור', 'נחל תלכיד', 'נחל עמוד']) {
  const f = streams.features.find((x) => x.properties.he === name);
  const b = f && out[f.properties.sid];
  if (b) console.log(`  ${name}: ${b.area} km², ${b.cells.length} cells, max lag ${Math.max(...b.cells.map((c) => c[2]))} h, outlet ${b.outlet}`);
}
