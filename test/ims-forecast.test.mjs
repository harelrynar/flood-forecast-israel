import test from 'node:test';
import assert from 'node:assert/strict';
import { parseImpacts, baseName, matchImpact, officialLevels } from '../pipeline/lib/ims-forecast.mjs';

const fc = { data: { forecastDays: [{ forecastHours: [
  { startDate: '2026-12-06T12:00:00Z', endDate: '2026-12-06T18:00:00Z', impacts: { Trips: [{ region: 'x', impacts: ['30:אוג-תחתון: תתכן זרימה שיטפונית בנחל', '20:ניקוז מקומי - ים המלח: תתכן זרימה'] }] } },
] }] } };
const sq = (x0, y0, x1, y1) => ({ type: 'Polygon', coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]] });
const ib = { features: [
  { properties: { b_n_heb: 'אוג תחתון' }, geometry: sq(35.3, 31.6, 35.5, 31.8) },
  { properties: { b_n_heb: 'ניקוז מקומי - ים המלח' }, geometry: sq(35.35, 31.2, 35.5, 31.5) },
] };
const streams = [
  { sid: 'a', he: 'נחל אוג', outlet: [35.45, 31.7], pts: [[35.4, 31.7]] },
  { sid: 'b', he: 'נחל אוג', outlet: [34.8, 32.9], pts: [[34.8, 32.9]] },
  { sid: 'c', he: 'נחל קטן', outlet: [35.4, 31.3], pts: [[35.4, 31.3]] },
];

test('parse and match IMS impacts', () => {
  const imp = parseImpacts(fc);
  assert.equal(imp.length, 2);
  assert.equal(imp[0].level, 2);
  assert.equal(baseName('אוג-תחתון'), 'אוג');
  assert.deepEqual(matchImpact(imp[0], streams, ib), ['a']);
  assert.deepEqual(matchImpact(imp[1], streams, ib), ['c']);
  const lv = officialLevels(imp, streams, ib, Date.parse('2026-12-06T10:00:00Z'), 72);
  assert.equal(lv.get('a').lv[2], 2);
  assert.equal(lv.get('a').lv[1], 0);
  assert.equal(lv.get('a').lv[8], 0);
  assert.equal(lv.get('c').lv[3], 1);
});
