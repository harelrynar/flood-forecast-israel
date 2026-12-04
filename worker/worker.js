// Cloudflare Worker (free plan) that stores Web Push subscriptions in KV.
// Public:  POST /subscribe   {subscription, all, streams[], lang}
//          POST /unsubscribe {subscription}
// Private (Authorization: Bearer ADMIN_TOKEN, used by the GitHub Action):
//          GET  /subscriptions          -> [{key, subscription, all, streams, lang}]
//          POST /remove {keys: []}      -> drop expired subscriptions
//          GET/PUT /state               -> alert de-duplication state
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

export default {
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
