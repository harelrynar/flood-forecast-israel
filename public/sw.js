// Service worker: offline app shell, fresh data, push notifications.
const CACHE = 'ffi-v1';
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['./', './index.html', './manifest.webmanifest', './icons/icon.svg'])));
  self.skipWaiting();
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // Network first for everything on our origin (data changes hourly), cache as fallback.
  e.respondWith(
    // Pages revalidate with the server so a new version shows up right after a deploy.
    fetch(e.request, e.request.mode === 'navigate' ? { cache: 'no-cache' } : {}).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true })),
  );
});
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json(); } catch { d = { title: 'Flood Forecast', body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'תחזית שטפונות', {
    body: d.body || '', icon: './icons/icon-192.png', badge: './icons/badge-72.png',
    tag: d.tag || 'flood', renotify: true, data: { url: d.url || './' }, dir: d.lang === 'en' ? 'ltr' : 'rtl', lang: d.lang || 'he',
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data.url, self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((cs) => {
    for (const c of cs) if ('focus' in c) { c.navigate(url); return c.focus(); }
    return self.clients.openWindow(url);
  }));
});
