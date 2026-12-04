// Send Web Push alerts for streams that reach moderate/high risk within 24h.
// Env: PUSH_API, PUSH_ADMIN_TOKEN, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, SITE_URL
import { readFile } from 'node:fs/promises';

const { PUSH_API, PUSH_ADMIN_TOKEN, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, SITE_URL = '' } = process.env;
if (!PUSH_API || !PUSH_ADMIN_TOKEN || !VAPID_PRIVATE_KEY) {
  console.log('push not configured, skipping');
  process.exit(0);
}
const webpush = await import('web-push');
webpush.setVapidDetails('https://github.com/harelrynar/flood-forecast-israel', VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
const auth = { Authorization: `Bearer ${PUSH_ADMIN_TOKEN}` };
const api = async (path, init = {}) => {
  const r = await fetch(`${PUSH_API}${path}`, { ...init, headers: { ...auth, 'Content-Type': 'application/json', ...(init.headers || {}) } });
  if (!r.ok) throw new Error(`${path} -> ${r.status}`);
  return r.json();
};

const { alerts } = JSON.parse(await readFile('public/data/alerts.json', 'utf8'));
const state = await api('/state');            // sid -> {level, at}
const now = Date.now();
const RENOTIFY_MS = 12 * 3600e3;

// New alert when a stream first enters >= moderate, or escalates, or 12h passed.
const fresh = alerts.filter((a) => {
  const prev = state[a.sid];
  return !prev || a.level > prev.level || now - prev.at > RENOTIFY_MS;
});
const newState = {};
for (const a of alerts) newState[a.sid] = fresh.includes(a) ? { level: a.level, at: now } : state[a.sid];
await api('/state', { method: 'PUT', body: JSON.stringify(newState) });
if (!fresh.length) { console.log('no new alerts'); process.exit(0); }

const fmt = (iso, lang) => new Intl.DateTimeFormat(lang === 'he' ? 'he-IL' : 'en-GB', { timeZone: 'Asia/Jerusalem', weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
const text = (a, lang) => {
  const lvl = lang === 'he' ? (a.level === 3 ? 'סיכון גבוה' : 'סיכון בינוני') : (a.level === 3 ? 'High risk' : 'Moderate risk');
  const name = lang === 'en' && a.en ? a.en : a.he;
  return {
    title: lang === 'he' ? `${lvl} לשטפון: ${name}` : `${lvl} of flooding: ${name}`,
    body: lang === 'he' ? `צפוי מ-${fmt(a.start, lang)}. לחצו לפרטים. אינה התרעה רשמית.` : `Expected from ${fmt(a.start, lang)}. Tap for details. Not an official warning.`,
    url: `${SITE_URL}?stream=${a.sid}`, tag: a.sid, lang,
  };
};

const subs = await api('/subscriptions');
const gone = [];
let sent = 0;
for (const s of subs) {
  const mine = fresh.filter((a) => s.streams.includes(a.sid) || s.all);
  if (!mine.length) continue;
  // One notification per stream, max 3 per run; summarise the rest.
  const batch = mine.sort((a, b) => b.level - a.level).slice(0, 3);
  const payloads = batch.map((a) => text(a, s.lang));
  if (mine.length > 3) payloads[2].body += s.lang === 'he' ? ` (+${mine.length - 3} נחלים נוספים)` : ` (+${mine.length - 3} more streams)`;
  for (const p of payloads) {
    try { await webpush.sendNotification(s.subscription, JSON.stringify(p), { TTL: 6 * 3600 }); sent++; }
    catch (e) { if (e.statusCode === 404 || e.statusCode === 410) { gone.push(s.key); break; } console.warn('push failed', e.statusCode); }
  }
}
if (gone.length) await api('/remove', { method: 'POST', body: JSON.stringify({ keys: gone }) });
console.log(`alerts: ${fresh.length}, notifications sent: ${sent}, expired subs removed: ${gone.length}`);
