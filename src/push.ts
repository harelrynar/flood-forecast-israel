// Web Push: subscriptions are stored by a small Cloudflare Worker (see /worker).
const API = import.meta.env.VITE_PUSH_API as string | undefined;
const VAPID = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined;

export const pushConfigured = () => Boolean(API && VAPID);
export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

export interface Prefs { all: boolean; streams: string[] }
export function getPrefs(): Prefs {
  try { return JSON.parse(localStorage.getItem('pushPrefs') || '') as Prefs; } catch { return { all: false, streams: [] }; }
}
function savePrefs(p: Prefs) { localStorage.setItem('pushPrefs', JSON.stringify(p)); }

function b64ToU8(b64: string) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export async function currentSubscription() {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}

export async function enablePush(lang: string): Promise<boolean> {
  if (!pushConfigured() || !pushSupported()) return false;
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return false;
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(VAPID!) });
  await sync(sub, getPrefs(), lang);
  return true;
}

export async function updatePrefs(p: Prefs, lang: string) {
  savePrefs(p);
  const sub = await currentSubscription();
  if (sub) await sync(sub, p, lang);
}

async function sync(sub: PushSubscription, p: Prefs, lang: string) {
  const empty = !p.all && p.streams.length === 0;
  await fetch(`${API}/${empty ? 'unsubscribe' : 'subscribe'}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subscription: sub.toJSON(), all: p.all, streams: p.streams, lang }),
  });
}
