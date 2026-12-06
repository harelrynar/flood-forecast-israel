// Flood reports from Hebrew news (Google News RSS) and forecast verification.
// Pure functions; I/O lives in pipeline/reports.mjs.

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s) => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => e[0] === '#'
    ? String.fromCodePoint(parseInt(e.slice(e[1] === 'x' ? 2 : 1), e[1] === 'x' ? 16 : 10))
    : ENTITIES[e] ?? m)
  .replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

/** Parse RSS items: [{title, link, time (ISO), source}] */
export function parseRss(xml) {
  const items = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const tag = (t) => { const r = m[1].match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`)); return r ? decode(r[1]) : ''; };
    const time = Date.parse(tag('pubDate'));
    if (!Number.isFinite(time)) continue;
    const source = tag('source');
    let title = tag('title');
    if (source && title.endsWith(` - ${source}`)) title = title.slice(0, -source.length - 3);
    items.push({ title, link: tag('link'), time: new Date(time).toISOString(), source });
  }
  return items;
}

// A report must describe water actually flowing/flooding, not a hiking piece.
const FLOOD_WORDS = /(שיטפון|שטפון|שיטפונות|שטפונות|זרימה|זורם|זרם|הוצף|הוצפו|הצפה|הצפות|עלה על גדותיו|נסחף|נסחפו|נלכד|נלכדו|חילוץ|חולצו|נקלע)/;
const NOT_EVENT = /(מסלול|מסלולי|טיול|טיולים|מומלצ|נקודות|המדריך|לצוד|אחרי השיטפונות|חודשים|לפני שנה|שנים)/;

export function isFloodReport(title) {
  return FLOOD_WORDS.test(title) && !NOT_EVENT.test(title);
}

const HEB = /[֐-׿]/;
/** Names of streams mentioned in a text. names: unique Hebrew stream names. */
export function matchNames(text, names) {
  const hits = [];
  for (const name of names) {
    if (name.length < 5) continue;
    let i = text.indexOf(name);
    while (i >= 0) {
      const after = text[i + name.length];
      if (!after || !HEB.test(after)) { hits.push(name); break; }
      i = text.indexOf(name, i + 1);
    }
  }
  // Keep the most specific: drop "נחל צין" if "נחל צין העליון" also matched.
  return hits.filter((n) => !hits.some((o) => o !== n && o.includes(n)));
}

/** Local (Israel) calendar day of a time, as YYYY-MM-DD. */
export function israelDay(t) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date(t));
}

/** Is the flood season (November to May) on at this time? */
export function inSeason(t) {
  const m = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Jerusalem', month: 'numeric' }).format(new Date(t)));
  return m >= 11 || m <= 5;
}

/** First day of the season that contains t. */
export function seasonStart(t) {
  const d = israelDay(t);
  const y = Number(d.slice(0, 4)), m = Number(d.slice(5, 7));
  return `${m >= 6 ? y : y - 1}-11-01`;
}

/**
 * Highest forecast level for any of sids over [fromMs, toMs).
 * snapshot: {issued, start, lv: {sid: '0012...'}}
 * Returns null when the window is not covered by the snapshot.
 */
export function predictedLevel(snapshot, sids, fromMs, toMs) {
  const start = Date.parse(snapshot.start);
  const h0 = Math.floor((fromMs - start) / 3600e3), h1 = Math.ceil((toMs - start) / 3600e3);
  const hours = Object.values(snapshot.lv)[0]?.length ?? 72;
  if (h0 < 0 || h0 >= hours) return null;
  let max = 0;
  for (const sid of sids) {
    const s = snapshot.lv[sid];
    if (!s) continue;
    for (let h = Math.max(0, h0); h < Math.min(h1, s.length); h++) max = Math.max(max, Number(s[h]));
  }
  return max;
}

/** The latest snapshot issued at or before t. snapshots sorted by issued. */
export function snapshotBefore(snapshots, t) {
  let best = null;
  for (const s of snapshots) if (Date.parse(s.issued) <= t) best = s;
  return best;
}

export const REPORT_WINDOW_H = 24;

/**
 * Score each report against the forecast issued before the flood window
 * (the 24 hours before the report). outcome: hit (moderate+ forecast),
 * partial (low risk forecast), miss (nothing forecast), unknown (no forecast saved).
 */
export function scoreReport(report, snapshots) {
  const to = Date.parse(report.time), from = to - REPORT_WINDOW_H * 3600e3;
  const snap = snapshotBefore(snapshots, from);
  const lv = snap ? predictedLevel(snap, report.sids, from, to) : null;
  const outcome = lv == null ? 'unknown' : lv >= 2 ? 'hit' : lv === 1 ? 'partial' : 'miss';
  return { predicted: lv, issued: snap?.issued ?? null, outcome };
}

/**
 * False alarms: moderate+ floods forecast for the 24h after a snapshot that no
 * report mentioned within 36h. News coverage is incomplete, so this overcounts.
 */
export function falseAlarms(snapshot, reports, nameOf, now) {
  const from = Date.parse(snapshot.issued), to = from + REPORT_WINDOW_H * 3600e3;
  if (now < to + 12 * 3600e3) return null; // not judgeable yet
  const reported = new Set(reports.filter((r) => {
    const t = Date.parse(r.time);
    return t >= from && t <= to + 12 * 3600e3;
  }).map((r) => r.name));
  const names = new Set();
  for (const sid of Object.keys(snapshot.lv)) {
    if (predictedLevel(snapshot, [sid], from, to) >= 2 && nameOf(sid)) names.add(nameOf(sid));
  }
  return [...names].filter((n) => !reported.has(n));
}

/** Season summary and per-zone suggestions for threshold tuning. */
export function summarize(scored, alarmsByDay, zoneOf) {
  const count = (o) => scored.filter((r) => r.outcome === o).length;
  const zones = {};
  for (const r of scored) {
    const z = zoneOf(r.name) || 'unknown';
    zones[z] ??= { hit: 0, partial: 0, miss: 0, unknown: 0, falseAlarms: 0 };
    zones[z][r.outcome]++;
  }
  for (const names of Object.values(alarmsByDay)) for (const n of names) {
    const z = zoneOf(n) || 'unknown';
    zones[z] ??= { hit: 0, partial: 0, miss: 0, unknown: 0, falseAlarms: 0 };
    zones[z].falseAlarms++;
  }
  const suggestions = [];
  for (const [z, c] of Object.entries(zones)) {
    const judged = c.hit + c.partial + c.miss;
    if (c.miss + c.partial >= 3 && (c.miss + c.partial) / judged > 0.5) suggestions.push({ zone: z, action: 'lower-thresholds', why: `${c.miss + c.partial} of ${judged} reported floods were not forecast as moderate+` });
    if (c.falseAlarms >= 5 && c.falseAlarms > 3 * Math.max(1, c.hit)) suggestions.push({ zone: z, action: 'raise-thresholds', why: `${c.falseAlarms} moderate+ forecasts without a report vs ${c.hit} hits` });
  }
  return {
    reports: scored.length, hit: count('hit'), partial: count('partial'), miss: count('miss'), unknown: count('unknown'),
    falseAlarms: Object.values(alarmsByDay).reduce((s, a) => s + a.length, 0),
    zones, suggestions,
  };
}

// Live checks (every forecast run): police road closures and flood reports as they
// reach the news. Police statements on closures are carried by the news sites within
// minutes; Google News RSS aggregates them.
export const LIVE_QUERIES = [
  'שיטפון בנחל', 'זרימה בנחל', 'שטפונות', 'כביש נחסם שיטפונות', 'נחסם לתנועה שיטפון', 'משטרה חסמה כביש שיטפון',
];
const CLOSED = /(נחסם|נחסמ|נסגר|נסגרו|חסימת|חסום|חסומים|סגירת)/;
const WET = /(שיטפון|שטפון|שיטפונות|שטפונות|הצפ|הוצף|זרימ|גשם|גשמים|מזג האוויר|סערה)/;

/** Roads a headline says are closed because of floods/rain: ['90', '31'] or []. */
export function closedRoads(title) {
  if (!CLOSED.test(title) || !WET.test(title)) return [];
  const roads = [...title.matchAll(/כביש(?:ים)?\s*(?:מס(?:פר|')?\s*)?(\d{1,3})(?:\s*(?:ו-?|,)\s*(\d{1,3}))?/g)]
    .flatMap((m) => [m[1], m[2]]).filter(Boolean);
  return [...new Set(roads)];
}
