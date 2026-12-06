// Flash-flood risk heuristics for Israeli streams (nahalim / wadis).
// All thresholds are first-guess values meant to be calibrated against
// observed events. Everything here is pure and unit-tested.

export const LEVELS = { NONE: 0, WATCH: 1, MODERATE: 2, HIGH: 3 };
export const CONF = { LOW: 1, MEDIUM: 2, HIGH: 3 };

// Rain accumulation windows (hours) and climate-zone thresholds (mm)
// above which a flood in the stream becomes likely.
// Desert floods respond to short bursts; Mediterranean streams to long,
// soaking rain. Longer windows also keep a stream "on" after rain stops,
// which stands in for the time water keeps flowing.
export const THRESHOLDS = {
  arid: { 1: 8, 3: 12, 6: 16 },
  semiarid: { 1: 12, 3: 18, 6: 25, 12: 32 },
  mediterranean: { 1: 20, 3: 30, 6: 40, 24: 60 },
};
export const windowsFor = (zone) => Object.keys(THRESHOLDS[zone]).map(Number);
// Wet soils lower the thresholds.
export const WET_ANTECEDENT_MM = 20;
export const WET_FACTOR = 0.75;

// Ratio of rain to threshold that maps to each level.
export const RATIO_FOR_LEVEL = { 1: 0.5, 2: 1, 3: 2 };
// Fraction of ensemble members that must reach a level to show it.
export const MIN_PROB = 0.3;
/** Share of ensemble members needed to show each level. "Possible flow" (level 1) is shown
 *  from 15%: desert wadis flow from local cells the model smooths out (low confidence). */
export const MIN_PROB_FOR_LEVEL = { 1: 0.15, 2: MIN_PROB, 3: MIN_PROB };

/** Rough climate zone for a point. */
export function climateZone(lat, lon) {
  if (lat < 31.25) return 'arid'; // Negev, Arava, Eilat
  if (lon > 35.25 && lat < 31.95) return 'arid'; // Judean desert, Dead Sea
  if (lon > 35.45 && lat < 32.45) return 'arid'; // Lower Jordan valley
  if (lat < 31.6) return 'semiarid'; // Northern Negev, Lachish
  if (lat < 31.85 && lon < 34.95) return 'semiarid'; // Loess of the southern coastal plain (Shikma, Avtah, Lachish)
  if (lon > 35.3 && lat < 32.5) return 'semiarid'; // Eastern slopes
  return 'mediterranean';
}

/** Zone that dominates a set of cells (driest wins: smallest thresholds). */
export function dominantZone(zones) {
  if (zones.includes('arid')) return 'arid';
  if (zones.includes('semiarid')) return 'semiarid';
  return 'mediterranean';
}

/** Rolling sum ending at each index (inclusive) over `w` hours. */
export function rollingSum(series, w) {
  const out = new Array(series.length).fill(0);
  let acc = 0;
  for (let i = 0; i < series.length; i++) {
    acc += series[i] || 0;
    if (i >= w) acc -= series[i - w] || 0;
    out[i] = acc;
  }
  return out;
}

/** Max over windows of (accumulation / threshold), per hour. */
export function ratioSeries(series, zone, antecedentMm = 0) {
  const factor = antecedentMm >= WET_ANTECEDENT_MM ? WET_FACTOR : 1;
  const th = THRESHOLDS[zone];
  const out = new Array(series.length).fill(0);
  for (const w of windowsFor(zone)) {
    const rs = rollingSum(series, w);
    for (let i = 0; i < series.length; i++) {
      const r = rs[i] / (th[w] * factor);
      if (r > out[i]) out[i] = r;
    }
  }
  return out;
}

export function levelForRatio(r) {
  if (r >= RATIO_FOR_LEVEL[3]) return 3;
  if (r >= RATIO_FOR_LEVEL[2]) return 2;
  if (r >= RATIO_FOR_LEVEL[1]) return 1;
  return 0;
}

/** Combine catchment cells into one series: blend of mean and max,
 *  because convective cells are local and may hit only part of a basin. */
export function catchmentSeries(cellSeries) {
  const n = cellSeries[0]?.length ?? 0;
  const out = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    let sum = 0, max = 0;
    for (const s of cellSeries) {
      const v = s[i] || 0;
      sum += v;
      if (v > max) max = v;
    }
    out[i] = 0.5 * (sum / cellSeries.length) + 0.5 * max;
  }
  return out;
}

export function quantile(sorted, q) {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/**
 * Evaluate a stream from ensemble members.
 * @param members  array of member series (mm/h), hour 0 = now
 * @param zone     climate zone
 * @param antecedentMm  rain in the 72h before now
 * @param pastHours  hours of past rain at the start of each series (not reported,
 *                   but counted in the rolling totals); hour `pastHours` = now
 * @returns {level[], prob[], conf[], median[], p90[]}
 */
export function evaluateEnsemble(members, zone, antecedentMm = 0, pastHours = 0) {
  const n = members[0]?.length ?? 0;
  const ratios = members.map((m) => ratioSeries(m, zone, antecedentMm));
  const level = [], prob = [], conf = [], median = [], p90 = [];
  for (let i = pastHours; i < n; i++) {
    const r = ratios.map((s) => s[i]);
    let lv = 0, p = 0;
    for (const k of [3, 2, 1]) {
      const frac = r.filter((x) => x >= RATIO_FOR_LEVEL[k]).length / r.length;
      if (frac >= MIN_PROB_FOR_LEVEL[k]) { lv = k; p = frac; break; }
    }
    if (lv === 0) {
      p = r.filter((x) => x >= RATIO_FOR_LEVEL[1]).length / r.length;
    }
    level.push(lv);
    prob.push(Math.round(p * 100) / 100);
    conf.push(confidenceFor(i - pastHours, p, lv));
    const vals = members.map((m) => m[i] || 0).sort((a, b) => a - b);
    median.push(round1(quantile(vals, 0.5)));
    p90.push(round1(quantile(vals, 0.9)));
  }
  return { level, prob, conf, median, p90 };
}

/** Hours ahead in which an expected flood (moderate+) is shown with high confidence. */
export const NEAR_TERM_H = 12;

/**
 * Model-only confidence: high for a moderate+ flood within NEAR_TERM_H hours,
 * medium if within 24h and members agree, else low.
 */
export function confidenceFor(leadHours, prob, level = 0) {
  if (level >= 2 && leadHours <= NEAR_TERM_H) return CONF.HIGH;
  if (leadHours <= 24 && (prob >= 0.6 || prob <= 0.1)) return CONF.MEDIUM;
  return CONF.LOW;
}

/** Overlay observed rain (from gauges) on hour 0: high confidence. */
export function applyObservation(result, observed, zone, antecedentMm = 0) {
  // observed: {h1, h3, h6, h24} mm
  const factor = antecedentMm >= WET_ANTECEDENT_MM ? WET_FACTOR : 1;
  const th = THRESHOLDS[zone];
  let r = 0;
  for (const w of windowsFor(zone)) {
    const v = observed[`h${w}`];
    if (v != null) r = Math.max(r, v / (th[w] * factor));
  }
  const lv = levelForRatio(r);
  // Observation drives the next few hours too (water is already on its way).
  const span = Math.min(3, result.level.length);
  for (let i = 0; i < span; i++) {
    if (lv > 0 && lv >= result.level[i]) {
      result.level[i] = lv;
      result.conf[i] = CONF.HIGH;
      result.prob[i] = lv > 0 ? 1 : result.prob[i];
    }
  }
  result.observed = { ...observed, ratio: round2(r) };
  return result;
}

/** Climate zone covering most of a basin. parts: [{zone, area}] */
export function basinZone(parts) {
  const by = {};
  for (const p of parts) by[p.zone] = (by[p.zone] || 0) + p.area;
  return Object.entries(by).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'arid';
}

/** Rain on a part of the basin in another climate zone counts in proportion to how
 *  easily that zone floods (desert rain counts more than the same rain on Mediterranean soil). */
export const zoneScale = (evalZone, partZone) => THRESHOLDS[evalZone][3] / THRESHOLDS[partZone][3];

/**
 * Rain reaching a basin's outlet, per hour: the rain on every part of the basin, delayed
 * by that part's travel time to the outlet and scaled by its climate zone.
 * Blend of the basin average (volume) and the strongest storm cell (flash floods start
 * from local cells). parts: [{series, w (area share), lag (h), scale}]
 */
export function routedBasinSeries(parts, n) {
  const maxW = Math.max(...parts.map((p) => p.w));
  const stormMinW = Math.min(0.1, maxW * 0.5);
  const out = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    let mean = 0, storm = 0;
    for (const p of parts) {
      const j = i - p.lag;
      const v = j >= 0 ? (p.series[j] || 0) * p.scale : 0;
      mean += p.w * v;
      if (p.w >= stormMinW && v > storm) storm = v;
    }
    out[i] = 0.6 * mean + 0.4 * storm;
  }
  return out;
}

/** Travel time from upper basin to outlet, hours (~15 km/h flood wave). */
export function lagHours(lengthKm) {
  return Math.min(12, Math.max(0.5, lengthKm / 15));
}

/** Catchment area from main-stem length (Hack's law, L = 1.4 A^0.6). */
export function areaFromLength(lengthKm) {
  return Math.pow(lengthKm / 1.4, 1 / 0.6);
}

const RUNOFF_C = { arid: 0.35, semiarid: 0.25, mediterranean: 0.15 };

/** Rational-method peak discharge estimate, m3/s. Very rough. Uses the real basin
 *  area when known, else one estimated from the stream length. */
export function peakDischarge(maxIntensityMmH, lengthKm, zone, antecedentMm = 0, areaKm2 = null) {
  const area = areaKm2 ?? areaFromLength(lengthKm);
  // Areal reduction: large basins rarely get the peak intensity everywhere.
  const arf = Math.max(0.3, 1 - 0.06 * Math.log(Math.max(1, area)));
  const c = Math.min(0.7, RUNOFF_C[zone] * (antecedentMm >= WET_ANTECEDENT_MM ? 1.4 : 1));
  return Math.round((c * maxIntensityMmH * arf * area) / 3.6);
}

/** Window (hour offsets) when water is expected to flow at the outlet. */
export function flowWindow(level, lengthKm, minLevel = 1, lagH = null) {
  const first = level.findIndex((l) => l >= minLevel);
  if (first < 0) return null;
  let last = first;
  for (let i = first; i < level.length; i++) if (level[i] >= minLevel) last = i;
  const lag = lagH ?? lagHours(lengthKm);
  return { start: first, end: Math.round(last + lag + 2), lag: round1(lag) };
}

export const round1 = (x) => Math.round(x * 10) / 10;
export const round2 = (x) => Math.round(x * 100) / 100;
