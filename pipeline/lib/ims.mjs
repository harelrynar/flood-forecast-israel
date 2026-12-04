// Israel Meteorological Service (IMS) Envista API: 10-minute rain gauges.
// Requires a token: Authorization: ApiToken <token>
const BASE = 'https://api.ims.gov.il/v1/envista';

async function ims(path, token) {
  const res = await fetch(`${BASE}${path}`, { headers: { Authorization: `ApiToken ${token}` } });
  if (!res.ok) throw new Error(`IMS ${path} -> ${res.status}`);
  return res.json();
}

/** Returns [{id,name,lat,lon,h1,h3,h6,h24}] for active stations with a rain channel. */
export async function fetchImsObservations(token) {
  const stations = await ims('/stations', token);
  const rainStations = stations.filter((s) => s.active !== false && s.location?.latitude &&
    (s.monitors || []).some((m) => /^rain$/i.test(m.name) && m.active !== false));
  const now = Date.now();
  const out = [];
  // Small concurrency pool to be polite.
  const queue = [...rainStations];
  async function worker() {
    while (queue.length) {
      const s = queue.shift();
      try {
        const d = await ims(`/stations/${s.stationId}/data/daily`, token);
        // Also need yesterday for 24h sums around midnight.
        let rows = d.data || [];
        {
          const y = new Date(now - 86400e3);
          const ys = `${y.getFullYear()}/${String(y.getMonth() + 1).padStart(2, '0')}/${String(y.getDate()).padStart(2, '0')}`;
          try { rows = ((await ims(`/stations/${s.stationId}/data/daily/${ys}`, token)).data || []).concat(rows); } catch {}
        }
        const sums = { h1: 0, h3: 0, h6: 0, h24: 0 };
        let any = false;
        for (const row of rows) {
          const t = new Date(row.datetime).getTime();
          const ageH = (now - t) / 3600e3;
          if (ageH < 0 || ageH > 24) continue;
          const ch = (row.channels || []).find((c) => /^rain$/i.test(c.name) && c.valid !== false);
          if (!ch || ch.value == null || ch.value < 0) continue;
          any = true;
          if (ageH <= 1) sums.h1 += ch.value;
          if (ageH <= 3) sums.h3 += ch.value;
          if (ageH <= 6) sums.h6 += ch.value;
          sums.h24 += ch.value;
        }
        if (any) out.push({ id: s.stationId, name: s.name, lat: s.location.latitude, lon: s.location.longitude, ...sums });
      } catch (e) { /* skip station */ }
    }
  }
  await Promise.all([1, 2, 3, 4].map(worker));
  return out;
}
