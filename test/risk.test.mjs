import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  climateZone, rollingSum, ratioSeries, evaluateEnsemble, applyObservation, flowWindow,
  peakDischarge, catchmentSeries, confidenceFor, CONF,
} from '../pipeline/lib/risk.mjs';
import { connectedGroups, samplePoints, simplify, cellId, cellCenter } from '../pipeline/lib/geo.mjs';

const zeros = (n) => new Array(n).fill(0);

test('climate zones', () => {
  assert.equal(climateZone(30.6, 34.8), 'arid');      // Mitzpe Ramon
  assert.equal(climateZone(31.5, 35.4), 'arid');      // Ein Gedi
  assert.equal(climateZone(31.78, 35.2), 'mediterranean'); // Jerusalem
  assert.equal(climateZone(31.4, 34.8), 'semiarid');  // Northern Negev
  assert.equal(climateZone(32.8, 35.0), 'mediterranean'); // Haifa
});

test('rolling sum', () => {
  assert.deepEqual(rollingSum([1, 2, 3, 4], 2), [1, 3, 5, 7]);
});

test('dry ensemble gives no risk and medium confidence near term', () => {
  const r = evaluateEnsemble([zeros(72), zeros(72), zeros(72)], 'arid');
  assert.ok(r.level.every((l) => l === 0));
  assert.equal(r.conf[0], CONF.MEDIUM);
  assert.equal(r.conf[50], CONF.LOW);
});

test('heavy desert rain in all members gives high level', () => {
  const s = zeros(72); s[5] = 15; s[6] = 15; // 30mm in 2h in the desert
  const r = evaluateEnsemble([s, s, s], 'arid');
  assert.equal(r.level[6], 3);
  assert.equal(r.prob[6], 1);
  assert.equal(r.conf[6], CONF.HIGH);
});

test('same rain in mediterranean zone is lower', () => {
  const s = zeros(72); s[5] = 15; s[6] = 15;
  const r = evaluateEnsemble([s, s, s], 'mediterranean');
  assert.ok(r.level[6] < 3, "lower than the same burst in the desert (level 3)");
});

test('wet antecedent lowers thresholds', () => {
  const s = zeros(72); s[0] = 9;
  assert.ok(ratioSeries(s, 'arid', 30)[0] > ratioSeries(s, 'arid', 0)[0]);
});

test('minority of members does not raise level', () => {
  const wet = zeros(72); wet[10] = 40;
  const r = evaluateEnsemble([wet, ...Array(9).fill(zeros(72))], 'arid');
  assert.equal(r.level[10], 0);
  assert.equal(r.prob[10], 0.1);
});

test('observations override with high confidence', () => {
  const r = evaluateEnsemble([zeros(72)], 'arid');
  applyObservation(r, { h1: 10, h3: 14 }, 'arid');
  assert.equal(r.level[0], 2);
  assert.equal(r.conf[0], CONF.HIGH);
  assert.equal(r.level[5], 0);
});

test('flow window includes travel lag', () => {
  const lv = zeros(72); lv[10] = 2; lv[11] = 2;
  const w = flowWindow(lv, 60);
  assert.equal(w.start, 10);
  assert.equal(w.lag, 4);
  assert.equal(w.end, 17);
  assert.equal(flowWindow(zeros(72), 60), null);
});

test('peak discharge grows with intensity and basin length', () => {
  assert.ok(peakDischarge(20, 40, 'arid') > peakDischarge(10, 40, 'arid'));
  assert.ok(peakDischarge(20, 80, 'arid') > peakDischarge(20, 20, 'arid'));
});

test('catchment series blends mean and max', () => {
  assert.deepEqual(catchmentSeries([[0, 10], [0, 0]]), [0, 7.5]);
});

test('confidence rule', () => {
  assert.equal(confidenceFor(30, 1), CONF.LOW);
  assert.equal(confidenceFor(5, 0.4), CONF.LOW);
  assert.equal(confidenceFor(11, 0.4, 2), CONF.HIGH);
  assert.equal(confidenceFor(13, 0.4, 2), CONF.LOW);
});

test('geo helpers', () => {
  const g = connectedGroups([[[0, 0], [1, 1]], [[1, 1], [2, 2]], [[5, 5], [6, 6]]]);
  assert.equal(g.length, 2);
  assert.ok(samplePoints([[35, 31], [35, 31.1], [35, 31.2]], 5).length >= 2);
  assert.equal(simplify([[0, 0], [0.5, 0.00001], [1, 0]]).length, 2);
  const [lat, lon] = cellCenter(cellId(31.77, 35.21));
  assert.ok(Math.abs(lat - 31.75) < 1e-9 && Math.abs(lon - 35.25) < 1e-9);
});

import { pixelToDbz, dbzToRate } from '../pipeline/lib/radar.mjs';
test('radar palette decoding', () => {
  assert.equal(pixelToDbz(0xff, 0xaa, 0x00, 255), 40);
  assert.equal(pixelToDbz(0x00, 0xa3, 0xe0, 255), 20);
  assert.equal(pixelToDbz(0x82, 0x7b, 0x69, 0x49), null); // translucent = light
  assert.equal(pixelToDbz(10, 200, 10, 255), null); // not in palette
  assert.ok(Math.abs(dbzToRate(40) - 11.5) < 0.6);
  assert.ok(dbzToRate(65) === dbzToRate(55));
});

test('possible flow is shown from 15% of members, with low confidence', () => {
  const wet = zeros(72); wet[5] = 10; // 10mm in 1h in the desert: level 2 alone
  const dry = zeros(72);
  const members = [wet, wet, ...Array(10).fill(dry)]; // 2 of 12 = 17%
  const r = evaluateEnsemble(members, 'arid');
  assert.equal(r.level[5], 1);
  assert.equal(r.conf[5], CONF.LOW);
});

test('rain from the past hours counts toward the current level', () => {
  const s = zeros(96); s[22] = 7; s[23] = 7; // 14mm in the 2h before "now" (hour 24)
  const withPast = evaluateEnsemble([s, s, s], 'arid', 0, 24);
  assert.equal(withPast.level.length, 72);
  assert.ok(withPast.level[0] >= 2, 'still flooding now');
  const futureOnly = evaluateEnsemble([s.slice(24), s.slice(24), s.slice(24)], 'arid');
  assert.equal(futureOnly.level[0], 0);
});
