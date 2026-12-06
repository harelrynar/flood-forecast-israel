import test from 'node:test';
import assert from 'node:assert/strict';
import { closedRoads } from '../pipeline/lib/reports.mjs';
import { collectLive, mergeLive } from '../pipeline/lib/live-reports.mjs';

test('road closures from headlines', () => {
  assert.deepEqual(closedRoads('המשטרה: כביש 90 נחסם לתנועה בין צומת לידו למצפה שלם בשל חשש לשיטפונות'), ['90']);
  assert.deepEqual(closedRoads('כבישים 31 ו-90 נסגרו בעקבות הצפות'), ['31', '90']);
  assert.deepEqual(closedRoads('כביש 6 נחסם בעקבות תאונה'), []);
  assert.deepEqual(closedRoads('שיטפון בנחל צין'), []);
});

test('collect live reports and closures', async () => {
  const now = Date.parse('2026-12-06T12:00:00Z');
  const item = (title, min) => `<item><title>${title} - ynet</title><link>https://x/${min}</link><pubDate>${new Date(now - min * 60e3).toUTCString()}</pubDate><source>ynet</source></item>`;
  const xml = `<rss><channel>${item('שיטפון בנחל דרגה: מטיילים חולצו', 30)}${item('כביש 90 נחסם בשל שיטפון בנחל דרגה', 40)}${item('שיטפון בנחל צאלים', 60 * 30)}</channel></rss>`;
  const sidsByName = new Map([['נחל דרגה', ['d1']], ['נחל צאלים', ['z1']]]);
  const { reports, closures } = await collectLive(async () => xml, sidsByName, now);
  assert.deepEqual(reports.map((r) => r.name), ['נחל דרגה', 'נחל דרגה']);
  assert.equal(closures.length, 1);
  assert.deepEqual(closures[0].sids, ['d1']);
  const merged = mergeLive([{ id: 'old', time: '2026-12-01T00:00:00Z' }], reports, now);
  assert.equal(merged.length, 2);
});
