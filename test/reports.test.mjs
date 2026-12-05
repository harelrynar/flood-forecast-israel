import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseRss, isFloodReport, matchNames, israelDay, inSeason, seasonStart,
  predictedLevel, scoreReport, falseAlarms, summarize,
} from '../pipeline/lib/reports.mjs';

const RSS = `<?xml version="1.0"?><rss><channel>
<item><title>שיטפון בנחל ערוגות: מטיילים חולצו &amp; הכביש נסגר - ynet</title><link>https://n/1</link>
<pubDate>Sat, 05 Dec 2026 12:00:00 GMT</pubDate><source url="https://ynet.co.il">ynet</source></item>
<item><title><![CDATA[10 מסלולים מומלצים אחרי השיטפון בנחל צאלים - mako]]></title><link>https://n/2</link>
<pubDate>Sat, 05 Dec 2026 10:00:00 GMT</pubDate><source url="https://mako.co.il">mako</source></item>
</channel></rss>`;

test('parse RSS and filter flood reports', () => {
  const items = parseRss(RSS);
  assert.equal(items.length, 2);
  assert.equal(items[0].title, 'שיטפון בנחל ערוגות: מטיילים חולצו & הכביש נסגר');
  assert.equal(items[0].source, 'ynet');
  assert.equal(items[0].time, '2026-12-05T12:00:00.000Z');
  assert.ok(isFloodReport(items[0].title));
  assert.ok(!isFloodReport(items[1].title), 'hiking article is not an event');
});

test('match stream names on word boundaries', () => {
  const names = ['נחל ערוגות', 'נחל אוג', 'נחל צין', 'נחל צין העליון'];
  assert.deepEqual(matchNames('שיטפון בנחל ערוגות', names), ['נחל ערוגות']);
  assert.deepEqual(matchNames('זרימה בנחל אוגדה', names), []);
  assert.deepEqual(matchNames('נחל צין העליון זורם', names), ['נחל צין העליון']);
});

test('season and days', () => {
  assert.equal(israelDay('2026-12-05T22:30:00Z'), '2026-12-06');
  assert.ok(inSeason('2026-12-05T12:00:00Z'));
  assert.ok(inSeason('2027-05-20T12:00:00Z'));
  assert.ok(!inSeason('2027-07-01T12:00:00Z'));
  assert.equal(seasonStart('2027-02-01T12:00:00Z'), '2026-11-01');
  assert.equal(seasonStart('2026-11-03T12:00:00Z'), '2026-11-01');
});

const snap = { issued: '2026-12-04T19:00:00Z', start: '2026-12-04T19:00:00Z', lv: { a: '0'.repeat(10) + '2' + '0'.repeat(61), b: '0'.repeat(5) + '1' + '0'.repeat(66) } };

test('score a report against the earlier forecast', () => {
  const t = (h) => new Date(Date.parse(snap.start) + h * 3600e3).toISOString();
  assert.equal(predictedLevel(snap, ['a'], Date.parse(t(0)), Date.parse(t(24))), 2);
  // Report 30h after issue: window (6h..30h) is covered, 'a' had moderate at +10h.
  assert.equal(scoreReport({ time: t(30), sids: ['a'] }, [snap]).outcome, 'hit');
  assert.equal(scoreReport({ time: t(30), sids: ['b'] }, [snap]).outcome, 'miss');
  assert.equal(scoreReport({ time: t(20), sids: ['a'] }, [snap]).outcome, 'unknown', 'no forecast issued before the window');
});

test('false alarms and summary', () => {
  const later = Date.parse(snap.issued) + 48 * 3600e3;
  assert.deepEqual(falseAlarms(snap, [], (s) => `נחל ${s}`, later), ['נחל a']);
  assert.deepEqual(falseAlarms(snap, [{ name: 'נחל a', time: '2026-12-05T10:00:00Z' }], (s) => `נחל ${s}`, later), []);
  assert.equal(falseAlarms(snap, [], (s) => s, Date.parse(snap.issued) + 3600e3), null);
  const sum = summarize([{ name: 'x', outcome: 'hit' }, { name: 'y', outcome: 'miss' }], { d: ['x', 'x'] }, () => 'arid');
  assert.equal(sum.hit, 1); assert.equal(sum.miss, 1); assert.equal(sum.falseAlarms, 2);
  assert.equal(sum.zones.arid.falseAlarms, 2);
});
