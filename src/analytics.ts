// Usage stats with Umami Cloud (privacy-friendly, no cookies). The website id is public
// (it appears in every page that uses Umami); repo variables UMAMI_SRC / UMAMI_ID override it.
// The Umami site is shared with other apps on harelrynar.github.io: events carry the tag "flood".
declare global { interface Window { umami?: { track: (name: string, data?: Record<string, string | number>) => void } } }

const SRC = (import.meta.env.VITE_UMAMI_SRC as string | undefined) || 'https://cloud.umami.is/script.js';
const ID = (import.meta.env.VITE_UMAMI_ID as string | undefined) || '9a6c2662-e9f4-478a-81e9-ce612221cb95';

export function initAnalytics() {
  if (!SRC || !ID || !location.hostname.endsWith('github.io')) return;
  const s = document.createElement('script');
  s.defer = true;
  s.src = SRC;
  s.dataset.websiteId = ID;
  s.dataset.tag = 'flood';
  document.head.appendChild(s);
}

/** Custom event, e.g. track('stream-open', { name }). Ignored until Umami loads. */
export function track(name: string, data?: Record<string, string | number>) {
  try { window.umami?.track(name, data); } catch { /* ignore */ }
}
