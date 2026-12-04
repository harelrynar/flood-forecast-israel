// Saved places: streams and free points, kept in this browser only.
export interface SavedPoint { id: string; name: string; lat: number; lon: number }
export interface Saved { streams: string[]; points: SavedPoint[] }

export function getSaved(): Saved {
  try {
    const s = JSON.parse(localStorage.getItem('saved') || '') as Saved;
    return { streams: s.streams || [], points: s.points || [] };
  } catch { return { streams: [], points: [] }; }
}
function put(s: Saved) { localStorage.setItem('saved', JSON.stringify(s)); }

export const isSavedStream = (sid: string) => getSaved().streams.includes(sid);
export function toggleStream(sid: string) {
  const s = getSaved();
  s.streams = s.streams.includes(sid) ? s.streams.filter((x) => x !== sid) : [...s.streams, sid];
  put(s);
}
export function addPoint(name: string, lat: number, lon: number): SavedPoint {
  const s = getSaved();
  const p = { id: Math.random().toString(36).slice(2, 9), name: name.trim().slice(0, 60), lat, lon };
  s.points.push(p); put(s);
  return p;
}
export function removePoint(id: string) { const s = getSaved(); s.points = s.points.filter((p) => p.id !== id); put(s); }

/** Distance in km from a point to the nearest vertex of a stream. */
export function distanceKm(lat: number, lon: number, coords: number[][][]) {
  const kx = 111.32 * Math.cos((lat * Math.PI) / 180), ky = 110.57;
  let best = Infinity;
  for (const line of coords) for (const [x, y] of line) {
    const d = ((x - lon) * kx) ** 2 + ((y - lat) * ky) ** 2;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

/** Normalise names for search: drop the "נחל"/"Nahal" prefix, niqqud and punctuation. */
export const norm = (s: string) => s.toLowerCase().replace(/[֑-ׇ'"׳״\-]/g, '').replace(/^(נחל|nahal|wadi|ואדי)\s+/, '').trim();
