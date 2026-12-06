export const CELL = 0.1; // degrees, forecast grid

export function cellId(lat, lon) {
  const i = Math.floor(lat / CELL), j = Math.floor(lon / CELL);
  return `${i}_${j}`;
}
export function cellCenter(id) {
  const [i, j] = id.split('_').map(Number);
  return [round4((i + 0.5) * CELL), round4((j + 0.5) * CELL)]; // [lat, lon]
}
export const round4 = (x) => Math.round(x * 1e4) / 1e4;

export function haversineKm([lon1, lat1], [lon2, lat2]) {
  const R = 6371, toR = Math.PI / 180;
  const dLat = (lat2 - lat1) * toR, dLon = (lon2 - lon1) * toR;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * toR) * Math.cos(lat2 * toR) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export function lineLengthKm(coords) {
  let d = 0;
  for (let i = 1; i < coords.length; i++) d += haversineKm(coords[i - 1], coords[i]);
  return d;
}

/** Points every `stepKm` along a polyline ([lon,lat] coords). */
export function samplePoints(coords, stepKm = 2) {
  const out = [coords[0]];
  let carry = 0;
  for (let i = 1; i < coords.length; i++) {
    const seg = haversineKm(coords[i - 1], coords[i]);
    carry += seg;
    if (carry >= stepKm) { out.push(coords[i]); carry = 0; }
  }
  out.push(coords[coords.length - 1]);
  return out;
}

/** Douglas-Peucker simplification in degrees. */
export function simplify(coords, tol = 0.0005) {
  if (coords.length <= 2) return coords;
  let maxD = 0, idx = 0;
  const [a, b] = [coords[0], coords[coords.length - 1]];
  for (let i = 1; i < coords.length - 1; i++) {
    const d = perpDist(coords[i], a, b);
    if (d > maxD) { maxD = d; idx = i; }
  }
  if (maxD <= tol) return [a, b];
  const l = simplify(coords.slice(0, idx + 1), tol);
  const r = simplify(coords.slice(idx), tol);
  return l.slice(0, -1).concat(r);
}
function perpDist([x, y], [x1, y1], [x2, y2]) {
  const dx = x2 - x1, dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len === 0) return Math.hypot(x - x1, y - y1);
  return Math.abs(dy * x - dx * y + x2 * y1 - y2 * x1) / len;
}

/** Join ways (arrays of [lon,lat]) that share endpoints into connected groups. */
/**
 * Group ways that touch: an end of one way lies within tolKm of any vertex of another
 * (covers shared nodes, T-junctions and small mapping gaps).
 */
export function connectedGroups(ways, tolKm = 0.3) {
  const parent = ways.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const tol2 = (tolKm / 111) ** 2;
  const near = ([x1, y1], [x2, y2]) => {
    const dx = (x1 - x2) * Math.cos((y1 * Math.PI) / 180), dy = y1 - y2;
    return dx * dx + dy * dy <= tol2;
  };
  const box = ways.map((w) => {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of w) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    const p = tolKm / 90;
    return [x0 - p, y0 - p, x1 + p, y1 + p];
  });
  const inBox = ([x, y], b) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3];
  for (let i = 0; i < ways.length; i++) {
    for (const end of [ways[i][0], ways[i][ways[i].length - 1]]) {
      for (let j = 0; j < ways.length; j++) {
        if (j === i || find(i) === find(j) || !inBox(end, box[j])) continue;
        if (ways[j].some((c) => near(end, c))) parent[find(i)] = find(j);
      }
    }
  }
  const groups = new Map();
  ways.forEach((w, i) => {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(w);
  });
  return [...groups.values()];
}
