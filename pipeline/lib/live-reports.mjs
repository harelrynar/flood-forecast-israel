// Live flood reports and road closures, gathered on every forecast run (Nov-May).
import { parseRss, isFloodReport, matchNames, israelDay, closedRoads, LIVE_QUERIES } from './reports.mjs';

export const LIVE_KEEP_H = 72;

/**
 * fetchText(url) -> string|null. Returns {reports, closures} found in the last 24 hours.
 * reports: [{id, name, sids, title, link, source, time, live: true}]
 * closures: [{id, roads, sids, title, link, source, time}]
 */
export async function collectLive(fetchText, sidsByName, now = Date.now()) {
  const names = [...sidsByName.keys()].sort((a, b) => b.length - a.length);
  const reports = [], closures = [];
  const seen = new Set();
  for (const q of LIVE_QUERIES) {
    const xml = await fetchText(`https://news.google.com/rss/search?q=${encodeURIComponent(`${q} when:1d`)}&hl=he&gl=IL&ceid=IL:he`);
    if (!xml) continue;
    for (const item of parseRss(xml)) {
      if (now - Date.parse(item.time) > 24 * 3600e3 || seen.has(item.link)) continue;
      seen.add(item.link);
      const named = matchNames(item.title, names);
      const roads = closedRoads(item.title);
      if (roads.length) {
        closures.push({ id: `${israelDay(item.time)}|${roads.join(',')}|${item.link}`, roads, sids: named.flatMap((n) => sidsByName.get(n)), title: item.title, link: item.link, source: item.source, time: item.time });
      }
      if (!isFloodReport(item.title)) continue;
      for (const name of named) {
        reports.push({ id: `${israelDay(item.time)}|${name}|${item.link}`, name, sids: sidsByName.get(name), title: item.title, link: item.link, source: item.source, time: item.time, live: true });
      }
    }
  }
  return { reports, closures };
}

/** Merge new items into kept ones by id, dropping anything older than LIVE_KEEP_H. */
export function mergeLive(kept, found, now = Date.now()) {
  const byId = new Map();
  for (const x of [...(kept ?? []), ...found]) if (now - Date.parse(x.time) < LIVE_KEEP_H * 3600e3) byId.set(x.id, x);
  return [...byId.values()].sort((a, b) => a.time.localeCompare(b.time));
}
