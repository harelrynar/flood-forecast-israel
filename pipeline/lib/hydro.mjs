// Drainage basins from a digital elevation model.
// Grid = Web Mercator pixels of one zoom level (as served by terrain tile servers).
// Steps: priority-flood (fills pits and gives every pixel a downstream parent),
// flow accumulation, then labelling of every pixel with the first stream outlet
// downstream of it and the flow distance to that outlet.
// Everything is pure and unit-tested on synthetic grids.

const EARTH_M = 40075016.686;

/** Pixel <-> lon/lat helpers for global Web Mercator pixel coordinates at zoom z. */
export function mercator(z) {
  const world = 256 * 2 ** z;
  return {
    world,
    lon: (gx) => (gx / world) * 360 - 180,
    lat: (gy) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * gy) / world))) * 180) / Math.PI,
    gx: (lon) => ((lon + 180) / 360) * world,
    gy: (lat) => {
      const r = (lat * Math.PI) / 180;
      return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * world;
    },
    /** Ground size of a pixel (m) at a latitude. */
    pixelM: (lat) => (EARTH_M * Math.cos((lat * Math.PI) / 180)) / world,
  };
}

/** Decode a Terrarium-encoded RGBA buffer to elevations (m). */
export function decodeTerrarium(rgba, n) {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = rgba[4 * i] * 256 + rgba[4 * i + 1] + rgba[4 * i + 2] / 256 - 32768;
  return out;
}

// Binary min-heap on (key, value) pairs stored in typed arrays.
class Heap {
  constructor(cap) { this.k = new Float64Array(cap); this.v = new Int32Array(cap); this.n = 0; }
  push(key, val) {
    let i = this.n++;
    const { k, v } = this;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= key) break;
      k[i] = k[p]; v[i] = v[p]; i = p;
    }
    k[i] = key; v[i] = val;
  }
  pop() {
    const { k, v } = this;
    const top = v[0];
    const lk = k[--this.n], lv = v[this.n];
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= this.n) break;
      if (c + 1 < this.n && k[c + 1] < k[c]) c++;
      if (k[c] >= lk) break;
      k[i] = k[c]; v[i] = v[c]; i = c;
    }
    k[i] = lk; v[i] = lv;
    return top;
  }
}

const DX = [1, 1, 0, -1, -1, -1, 0, 1];
const DY = [0, 1, 1, 1, 0, -1, -1, -1];

/**
 * Priority-flood from seed pixels (grid edges plus any `sinks`).
 * Returns parent (downstream neighbour, -1 for seeds) and order (seeds first,
 * every pixel after its parent). Pits and flats drain toward the nearest outlet.
 */
export function priorityFlood(elev, W, H, sinks = null) {
  const N = W * H;
  const parent = new Int32Array(N).fill(-1);
  const order = new Int32Array(N);
  const seen = new Uint8Array(N);
  const level = new Float32Array(N);
  const heap = new Heap(N);
  const seed = (i) => { if (!seen[i]) { seen[i] = 1; level[i] = elev[i]; heap.push(elev[i], i); } };
  for (let x = 0; x < W; x++) { seed(x); seed((H - 1) * W + x); }
  for (let y = 0; y < H; y++) { seed(y * W); seed(y * W + W - 1); }
  if (sinks) for (let i = 0; i < N; i++) if (sinks[i]) seed(i);
  let k = 0;
  const EPS = 1e-3; // drains flats toward the cell they were reached from
  while (heap.n) {
    const c = heap.pop();
    order[k++] = c;
    const cx = c % W, cy = (c - cx) / W;
    for (let d = 0; d < 8; d++) {
      const nx = cx + DX[d], ny = cy + DY[d];
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const n = ny * W + nx;
      if (seen[n]) continue;
      seen[n] = 1;
      parent[n] = c;
      level[n] = Math.max(elev[n], level[c] + EPS);
      heap.push(level[n], n);
    }
  }
  return { parent, order };
}

/** Upstream area (in the units of `cellArea`) of every pixel. */
export function accumulate(parent, order, cellArea) {
  const acc = Float32Array.from(cellArea);
  for (let k = order.length - 1; k >= 0; k--) {
    const c = order[k], p = parent[c];
    if (p >= 0) acc[p] += acc[c];
  }
  return acc;
}

/** Ground distance (m) between neighbouring pixels a and b. */
export function stepLength(a, b, W, pixelMOfRow) {
  const ax = a % W, bx = b % W;
  const diag = ax !== bx && Math.abs(a - b) !== 1;
  return pixelMOfRow[(a - ax) / W] * (diag ? Math.SQRT2 : 1);
}

/**
 * Label each pixel with the first outlet downstream of it (-1 if none) and the
 * flow distance (m) to that outlet. outletAt: Int32Array, outlet index per pixel or -1.
 */
export function labelOutlets(parent, order, outletAt, W, pixelMOfRow) {
  const N = parent.length;
  const label = new Int32Array(N).fill(-1);
  const dist = new Float32Array(N);
  for (let k = 0; k < N; k++) {
    const c = order[k];
    if (outletAt[c] >= 0) { label[c] = outletAt[c]; continue; }
    const p = parent[c];
    if (p < 0) continue;
    label[c] = label[p];
    if (label[c] >= 0) dist[c] = dist[p] + stepLength(c, p, W, pixelMOfRow);
  }
  return { label, dist };
}

/**
 * Pick a stream's outlet pixel among its (snapped) vertices: the one with the
 * largest upstream area, unless that is a jump onto a much larger river at the
 * stream's mouth (then the next one).
 * cands: [{pix, acc, fromEndM}] in any order.
 */
export function pickOutlet(cands) {
  const sorted = [...cands].sort((a, b) => b.acc - a.acc);
  if (!sorted.length) return null;
  const p90 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.1))].acc;
  for (const c of sorted) {
    if (c.fromEndM <= 600 && c.acc > 3 * p90 && sorted.length > 5) continue;
    return c;
  }
  return sorted[0];
}

/** Merge per-row runs of 0.01° squares into rectangles [x0, y0, x1, y1] (integer 0.01° units). */
export function squaresToRects(keys) {
  const rows = new Map();
  for (const key of keys) {
    const iy = Math.floor(key / 100000), ix = key % 100000;
    if (!rows.has(iy)) rows.set(iy, []);
    rows.get(iy).push(ix);
  }
  const rects = [];
  for (const [iy, xs] of rows) {
    xs.sort((a, b) => a - b);
    let s = xs[0], prev = xs[0];
    for (let i = 1; i <= xs.length; i++) {
      if (i < xs.length && xs[i] === prev + 1) { prev = xs[i]; continue; }
      rects.push([s, iy, prev + 1, iy + 1]);
      if (i < xs.length) { s = prev = xs[i]; }
    }
  }
  // Merge vertically identical runs to cut the size.
  rects.sort((a, b) => a[0] - b[0] || a[2] - b[2] || a[1] - b[1]);
  const out = [];
  for (const r of rects) {
    const last = out[out.length - 1];
    if (last && last[0] === r[0] && last[2] === r[2] && last[3] === r[1]) last[3] = r[3];
    else out.push([...r]);
  }
  return out;
}

/** Travel time (h) of flood water over a flow distance: hillslope delay + channel wave. */
export const WAVE_KMH = 10;
export const travelHours = (distM) => 0.5 + distM / 1000 / WAVE_KMH;
