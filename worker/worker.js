// Cloudflare Worker (free plan) that stores Web Push subscriptions in KV.
// Public:  POST /subscribe   {subscription, all, streams[], lang}
//          POST /unsubscribe {subscription}
// Private (Authorization: Bearer ADMIN_TOKEN, used by the GitHub Action):
//          GET  /subscriptions          -> [{key, subscription, all, streams, lang}]
//          POST /remove {keys: []}      -> drop expired subscriptions
//          GET/PUT /state               -> alert de-duplication state
// Cron (every 15 min, see wrangler.toml): asks GitHub to run the forecast update.
// GitHub's own schedule trigger is best-effort and in practice ran only every
// 4-12 hours, which left the map showing an old forecast.
const ORIGINS = ['https://harelrynar.github.io', 'http://localhost:5173', 'http://localhost:4173'];

const cors = (req) => {
  const o = req.headers.get('Origin');
  return {
    'Access-Control-Allow-Origin': ORIGINS.includes(o) ? o : ORIGINS[0],
    'Access-Control-Allow-Methods': 'GET,POST,PUT,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type,Authorization',
  };
};
const json = (req, body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...cors(req) } });

async function keyFor(endpoint) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint));
  return 'sub:' + [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}
const validSub = (s) => s && typeof s.endpoint === 'string' && s.endpoint.startsWith('https://') && s.keys?.p256dh && s.keys?.auth;

/** Fire the "Update forecast and deploy" workflow through repository_dispatch.
 *  Needs secret GH_TOKEN: a fine-grained token for this repo with Contents: read & write. */
async function triggerUpdate(env) {
  if (!env.GH_TOKEN) { console.warn('GH_TOKEN not set: skipping update trigger'); return; }
  const repo = env.GH_REPO || 'harelrynar/flood-forecast-israel';
  const res = await fetch(`https://api.github.com/repos/${repo}/dispatches`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.GH_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'flood-forecast-cron',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ event_type: 'tick' }),
  });
  if (!res.ok) console.error(`dispatch failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
}

export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(triggerUpdate(env));
  },

  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors(req) });
    const { pathname } = new URL(req.url);
    const admin = req.headers.get('Authorization') === `Bearer ${env.ADMIN_TOKEN}`;

    if (pathname === '/subscribe' && req.method === 'POST') {
      const b = await req.json().catch(() => null);
      if (!b || !validSub(b.subscription)) return json(req, { error: 'bad subscription' }, 400);
      const streams = Array.isArray(b.streams) ? b.streams.filter((s) => typeof s === 'string').slice(0, 100) : [];
      const rec = { subscription: b.subscription, all: Boolean(b.all), streams, lang: b.lang === 'en' ? 'en' : 'he', at: Date.now() };
      await env.SUBS.put(await keyFor(b.subscription.endpoint), JSON.stringify(rec));
      return json(req, { ok: true });
    }
    if (pathname === '/unsubscribe' && req.method === 'POST') {
      const b = await req.json().catch(() => null);
      if (!b?.subscription?.endpoint) return json(req, { error: 'bad request' }, 400);
      await env.SUBS.delete(await keyFor(b.subscription.endpoint));
      return json(req, { ok: true });
    }
    if (pathname === '/feedback' && req.method === 'POST') {
      const b = await req.json().catch(() => null);
      const text = typeof b?.text === 'string' ? b.text.trim().slice(0, 2000) : '';
      if (!text) return json(req, { error: 'empty' }, 400);
      // Naive abuse guard: at most 5 messages per IP per hour.
      const ip = req.headers.get('CF-Connecting-IP') || 'x';
      const rk = `rl:${ip}:${Math.floor(Date.now() / 3600e3)}`;
      const n = Number((await env.SUBS.get(rk)) || 0);
      if (n >= 5) return json(req, { error: 'rate limited' }, 429);
      await env.SUBS.put(rk, String(n + 1), { expirationTtl: 3700 });
      const rec = { at: new Date().toISOString(), text, contact: String(b.contact || '').slice(0, 120), lang: b.lang, version: b.version, stream: b.stream || null, ua: String(b.ua || '').slice(0, 200) };
      await env.SUBS.put(`fb:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`, JSON.stringify(rec));
      return json(req, { ok: true });
    }
    // Owner's inbox: open /inbox?token=ADMIN_TOKEN in a browser.
    if (pathname === '/inbox' && new URL(req.url).searchParams.get('token') === env.ADMIN_TOKEN) {
      const items = [];
      let cursor;
      do {
        const page = await env.SUBS.list({ prefix: 'fb:', cursor });
        for (const k of page.keys) { const v = await env.SUBS.get(k.name, 'json'); if (v) items.push(v); }
        cursor = page.list_complete ? undefined : page.cursor;
      } while (cursor);
      items.sort((a, b) => b.at.localeCompare(a.at));
      const esc = (x) => String(x ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
      const html = `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width"><title>משובים</title>
        <body dir=rtl style="font-family:system-ui;max-width:720px;margin:auto;padding:16px"><h1>משובים (${items.length})</h1>` +
        items.map((i) => `<div style="border:1px solid #ddd;border-radius:12px;padding:12px;margin:10px 0"><div style="color:#666;font-size:13px">${esc(new Date(i.at).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem' }))} · v${esc(i.version)} · ${esc(i.lang)}${i.stream ? ' · נחל ' + esc(i.stream) : ''}</div>
          <p style="white-space:pre-wrap">${esc(i.text)}</p>${i.contact ? `<div>📮 ${esc(i.contact)}</div>` : ''}</div>`).join('');
      return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    }
    if (!admin) return json(req, { error: 'not found' }, 404);

    if (pathname === '/subscriptions' && req.method === 'GET') {
      const out = [];
      let cursor;
      do {
        const page = await env.SUBS.list({ prefix: 'sub:', cursor });
        for (const k of page.keys) {
          const v = await env.SUBS.get(k.name, 'json');
          if (v) out.push({ key: k.name, ...v });
        }
        cursor = page.list_complete ? undefined : page.cursor;
      } while (cursor);
      return json(req, out);
    }
    if (pathname === '/remove' && req.method === 'POST') {
      const { keys = [] } = await req.json();
      await Promise.all(keys.filter((k) => k.startsWith('sub:')).map((k) => env.SUBS.delete(k)));
      return json(req, { ok: true });
    }
    if (pathname === '/state') {
      if (req.method === 'GET') return json(req, (await env.SUBS.get('state', 'json')) || {});
      if (req.method === 'PUT') { await env.SUBS.put('state', await req.text()); return json(req, { ok: true }); }
    }
    return json(req, { error: 'not found' }, 404);
  },
};
