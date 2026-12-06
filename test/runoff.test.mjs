import test from 'node:test';
import assert from 'node:assert/strict';
import { runoffSeries, outletDischarge, dischargeThresholds, dischargeRatio, levelForRatio } from '../pipeline/lib/risk.mjs';

const R = (mm, h, start = 5, n = 72) => { const a = new Array(n).fill(0); for (let i = 0; i < h; i++) a[start + i] = mm / h; return a; };
const level = (parts, area, oz) => {
  const q = outletDischarge(parts.map((p) => ({ runoff: runoffSeries(p.rain, p.zone), area: p.area, lag: p.lag })), 72, 2);
  return levelForRatio(dischargeRatio(Math.max(...q), dischargeThresholds(area, oz)));
};

test('desert sheds more water than Mediterranean soil for the same rain', () => {
  const a = runoffSeries(R(20, 6), 'arid').reduce((s, x) => s + x, 0);
  const m = runoffSeries(R(20, 6), 'mediterranean').reduce((s, x) => s + x, 0);
  assert.ok(a > 3 * m);
});

test('rain in Jerusalem floods the Kidron at the Dead Sea with little rain in the desert', () => {
  const kidron = (mm) => level([
    { rain: R(mm, 12), zone: 'mediterranean', area: 40, lag: 4 },
    { rain: R(mm * 0.6, 12), zone: 'semiarid', area: 60, lag: 3 },
    { rain: R(5, 12), zone: 'arid', area: 130, lag: 1 },
  ], 230, 'arid');
  assert.equal(kidron(15), 0);
  assert.ok(kidron(30) >= 1);
  assert.ok(kidron(50) >= 2);
});

test('runoff arrives at the outlet after the travel time', () => {
  const q = outletDischarge([{ runoff: R(10, 1, 2, 20), area: 10, lag: 6 }], 20, 0);
  assert.equal(q.findIndex((x) => x > 0), 8);
});
