// Usage stats with Umami (privacy-friendly, no cookies). Active only when the build has
// VITE_UMAMI_SRC (script URL) and VITE_UMAMI_ID (website id), set as GitHub repo variables.
declare global { interface Window { umami?: { track: (name: string, data?: Record<string, string | number>) => void } } }

const SRC = import.meta.env.VITE_UMAMI_SRC as string | undefined;
const ID = import.meta.env.VITE_UMAMI_ID as string | undefined;

export function initAnalytics() {
  if (!SRC || !ID || location.hostname === 'localhost') return;
  const s = document.createElement('script');
  s.defer = true;
  s.src = SRC;
  s.dataset.websiteId = ID;
  document.head.appendChild(s);
}

/** Custom event, e.g. track('stream-open', { name }). Ignored until Umami loads. */
export function track(name: string, data?: Record<string, string | number>) {
  try { window.umami?.track(name, data); } catch { /* ignore */ }
}
