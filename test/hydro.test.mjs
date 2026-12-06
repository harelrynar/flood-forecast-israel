import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mercator, decodeTerrarium, priorityFlood, accumulate, labelOutlets, pickOutlet, squaresToRects, travelHours,
} from '../pipeline/lib/hydro.mjs';
import { routedBasinSeries, basinZone, zoneScale } from '../pipeline/lib/risk.mjs';

// 7x7 valley: elevation rises away from the centre column and toward the top (north).
const W = 7, H = 7;
function valley() {
  const e = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) e[y * W + x] = 10 * Math.abs(x - 3) + (H - 1 - y);
  return e;
}
const idx = (x, y) => y * W + x;

test('mercator round trip', () => {
  const m = mercator(10);
  assert.ok(Math.abs(m.lon(m.gx(35.2)) - 35.2) < 1e-9);
  assert.ok(Math.abs(m.lat(m.gy(31.5)) - 31.5) < 1e-9);
  assert.ok(m.pixelM(31.5) > 125 && m.pixelM(31.5) < 135);
});

test('terrarium decoding', () => {
  const rgba = new Uint8Array([128, 0, 0, 255, 126, 102, 0, 255]); // 0 m, -410 m
  assert.deepEqual([...decodeTerrarium(rgba, 2)], [0, -410]);
});

test('flow follows the valley to its outlet and accumulates', () => {
  const { parent, order } = priorityFlood(valley(), W, H);
  // A pixel on the valley floor drains straight down-valley.
  assert.equal(parent[idx(3, 2)], idx(3, 3));
  const acc = accumulate(parent, order, new Float32Array(W * H).fill(1));
  // The outlet at the bottom edge collects the inner valley.
  assert.ok(acc[idx(3, 6)] >= 15, `acc ${acc[idx(3, 6)]}`);
  assert.ok(acc[idx(3, 6)] > acc[idx(3, 3)]);
});

test('pits are filled and drain out', () => {
  const e = valley();
  e[idx(3, 3)] = -50; // a pit on the valley floor
  const { parent, order } = priorityFlood(e, W, H);
  let c = idx(3, 1), steps = 0;
  while (parent[c] >= 0 && steps < 100) { c = parent[c]; steps++; }
  const cx = c % W, cy = Math.floor(c / W);
  assert.ok(cx === 0 || cy === 0 || cx === W - 1 || cy === H - 1, 'reaches the grid edge');
  assert.ok(order.length === W * H);
});

test('outlet labels and flow distance', () => {
  const { parent, order } = priorityFlood(valley(), W, H);
  const outletAt = new Int32Array(W * H).fill(-1);
  outletAt[idx(3, 4)] = 0;
  const { label, dist } = labelOutlets(parent, order, outletAt, W, new Float64Array(H).fill(100));
  assert.equal(label[idx(3, 1)], 0);
  assert.equal(dist[idx(3, 1)], 300);
  assert.equal(label[idx(3, 5)], -1, 'downstream of the outlet is not in its basin');
});

test('outlet picking avoids jumping onto the receiving river', () => {
  const cands = Array.from({ length: 20 }, (_, i) => ({ pix: i, acc: 10 + i, fromEndM: (19 - i) * 100 }));
  cands.push({ pix: 99, acc: 5000, fromEndM: 0 });
  assert.equal(pickOutlet(cands).pix, 19);
});

test('squares merge into rectangles', () => {
  const k = (iy, ix) => iy * 100000 + ix;
  const rects = squaresToRects([k(1, 1), k(1, 2), k(2, 1), k(2, 2), k(2, 5)]);
  assert.deepEqual(rects.sort(), [[1, 1, 3, 3], [5, 2, 6, 3]].sort());
});

test('routed basin rain is delayed by travel time and weighted', () => {
  const near = new Array(10).fill(0); near[1] = 10;
  const far = new Array(10).fill(0); far[1] = 10;
  const out = routedBasinSeries([{ series: near, w: 0.5, lag: 0, scale: 1 }, { series: far, w: 0.5, lag: 3, scale: 1 }], 10);
  assert.equal(out[1], 0.6 * 5 + 0.4 * 10);
  assert.equal(out[4], 0.6 * 5 + 0.4 * 10);
  assert.equal(out[2], 0);
  assert.equal(travelHours(10000), 1.5);
  assert.equal(basinZone([{ zone: 'arid', area: 10 }, { zone: 'semiarid', area: 30 }]), 'semiarid');
  assert.ok(zoneScale('arid', 'mediterranean') < 1);
});
