// Official flood forecast of the Israel Meteorological Service (ims.gov.il/he/floods_forecast).
// The public page loads JSON with "impacts" per sub-basin and 6-hour window, e.g.
// "30:אוג-תחתון: תתכן זרימה שיטפונית בנחל". Codes: 20 possible flow, 30 possible flash
// flood, 40+ flood expected. Pure functions; fetching lives in update.mjs.

export const IMS_FORECAST_URL = 'https://ims.gov.il/he/flood_forecast_data/';
export const IMS_BASINS_URL = 'https://ims.gov.il/sites/default/files/ims_data/geojson_files/basins_v12.1.geojson';

export const levelForCode = (code) => (code >= 40 ? 3 : code >= 30 ? 2 : code >= 20 ? 1 : 0);

/** Stream impacts: [{name, code, level, text, region, start, end}] (start/end ISO). */
export function parseImpacts(json) {
  const out = [];
  for (const day of json?.data?.forecastDays ?? []) {
    for (const fh of day.forecastHours ?? []) {
      for (const reg of fh.impacts?.Trips ?? []) {
        for (const s of reg.impacts ?? []) {
          const m = String(s).match(/^(\d+):(.+?):\s*(.+)$/);
          if (!m) continue;
          const code = Number(m[1]);
          out.push({ name: m[2].trim(), code, level: levelForCode(code), text: m[3].trim(), region: reg.region, start: fh.startDate, end: fh.endDate });
        }
      }
    }
  }
  return out;
}

const PART = /[\s-]*(עליון|תחתון|תיכון|צפון עליון)\s*$/;
/** Letters only, without vav/yod (spelling varies: קידרון / קדרון). */
export const norm = (s) => String(s).replace(/["'׳״,.\-–()\s]/g, '').replace(/[וי]/g, '');

/** Base stream name of an impact name: "אוג-תחתון" -> "אוג", "שקמה-גיאה-עובד" -> "שקמה". */
export function baseName(name) {
  let n = name.replace(PART, '').trim();
  if (/^ניקוז מקומי/.test(n) || /^אזור /.test(n)) return n;
  n = n.split(/\s*-\s*/)[0];
  return n.trim();
}

function pointInRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
export function pointInFeature(pt, geom) {
  const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.type === 'MultiPolygon' ? geom.coordinates : [];
  return polys.some((p) => pointInRing(pt, p[0]) && !p.slice(1).some((h) => pointInRing(pt, h)));
}

/**
 * Streams each impact applies to.
 * 1) by name: "אוג-תחתון" -> streams named "נחל אוג" (near the IMS basin of that name, if it has one);
 * 2) otherwise by area: streams whose outlet lies in the IMS basin polygon of that name
 *    (local drainage areas such as "ניקוז מקומי - ים המלח").
 * streams: [{sid, he, outlet: [lon, lat], pts: [[lon, lat]...]}]
 */
export function matchImpact(impact, streams, imsBasins) {
  const base = baseName(impact.name);
  const nb = norm(base);
  const polys = (imsBasins?.features ?? []).filter((f) => {
    const n = norm(f.properties.b_n_heb);
    return n === norm(impact.name) || n.startsWith(nb);
  });
  const inPolys = (pt) => polys.some((f) => pointInFeature(pt, f.geometry));
  const near = (s) => !polys.length || s.pts.some(inPolys);
  const byName = streams.filter((s) => {
    const n = norm(s.he.replace(/^(נחל|ואדי)\s+/, ''));
    return nb.length >= 2 && n === nb && near(s);
  });
  if (byName.length) return byName.map((s) => s.sid);
  if (!polys.length) return [];
  return streams.filter((s) => s.outlet && inPolys(s.outlet)).map((s) => s.sid);
}

/**
 * Official level per stream per forecast hour.
 * Returns Map sid -> {lv: number[hours], text, name} (text/name of the strongest impact).
 */
export function officialLevels(impacts, streams, imsBasins, startMs, hours) {
  const out = new Map();
  for (const imp of impacts) {
    if (!imp.level) continue;
    const sids = matchImpact(imp, streams, imsBasins);
    const h0 = Math.max(0, Math.floor((Date.parse(imp.start) - startMs) / 3600e3));
    const h1 = Math.min(hours, Math.ceil((Date.parse(imp.end) - startMs) / 3600e3));
    if (h1 <= 0 || h0 >= hours) continue;
    for (const sid of sids) {
      let o = out.get(sid);
      if (!o) { o = { lv: new Array(hours).fill(0), text: '', name: '', best: 0 }; out.set(sid, o); }
      for (let h = h0; h < h1; h++) o.lv[h] = Math.max(o.lv[h], imp.level);
      if (imp.code > o.best) { o.best = imp.code; o.text = imp.text; o.name = imp.name; }
    }
  }
  return out;
}
