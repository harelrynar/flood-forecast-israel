import { t } from './i18n';

const LV_COLORS = ['#8fb3cf', '#f2c230', '#f07f1d', '#c4122f'];

/** Hourly rain bars (median) + wet-scenario line (p90) + level strip. */
export function rainChart(md: number[], p9: number[], lv: string, cf: string, sel: number, startMs: number, rtl: boolean): string {
  const W = 360, H = 150, padL = 26, padR = 6, padT = 8, padB = 30;
  const n = md.length;
  const max = Math.max(2, ...p9) * 1.1;
  const bw = (W - padL - padR) / n;
  const xOf = (i: number) => (rtl ? W - padR - (i + 1) * bw : padL + i * bw);
  const y = (v: number) => padT + (H - padT - padB) * (1 - v / max);
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${t('rainChart')}">`;
  // grid
  for (const g of [0, max / 2, max]) {
    s += `<line x1="${padL}" x2="${W - padR}" y1="${y(g)}" y2="${y(g)}" stroke="currentColor" stroke-opacity=".12"/>`;
    s += `<text x="${rtl ? W - 2 : 2}" y="${y(g) + 4}" font-size="9" fill="currentColor" fill-opacity=".6" text-anchor="${rtl ? 'end' : 'start'}">${g.toFixed(0)}</text>`;
  }
  // day separators (midnight Israel time)
  for (let i = 0; i < n; i++) {
    const d = new Date(startMs + i * 3600e3);
    const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', hour: 'numeric', hourCycle: 'h23' }).format(d));
    if (hour === 0) {
      const x = rtl ? xOf(i) + bw : xOf(i);
      s += `<line x1="${x}" x2="${x}" y1="${padT}" y2="${H - padB + 10}" stroke="currentColor" stroke-opacity=".25" stroke-dasharray="2 2"/>`;
      const label = new Intl.DateTimeFormat(document.documentElement.lang === 'he' ? 'he-IL' : 'en-GB', { timeZone: 'Asia/Jerusalem', weekday: 'short' }).format(d);
      s += `<text x="${x + (rtl ? -3 : 3)}" y="${H - 4}" font-size="9" fill="currentColor" fill-opacity=".7" text-anchor="${rtl ? 'end' : 'start'}">${label}</text>`;
    }
  }
  // selected hour
  s += `<rect x="${xOf(sel)}" y="${padT}" width="${bw}" height="${H - padT - padB}" fill="#1b75bb" fill-opacity=".15"/>`;
  // bars
  for (let i = 0; i < n; i++) {
    const h = y(0) - y(md[i]);
    if (h > 0.2) s += `<rect x="${xOf(i) + bw * 0.1}" y="${y(md[i])}" width="${bw * 0.8}" height="${h}" fill="#1b75bb"/>`;
  }
  // p90 line
  const pts = p9.map((v, i) => `${xOf(i) + bw / 2},${y(v)}`).join(' ');
  s += `<polyline points="${pts}" fill="none" stroke="#0f3d5e" stroke-width="1.2" stroke-dasharray="3 2"/>`;
  // level strip with confidence as opacity
  for (let i = 0; i < n; i++) {
    const op = cf[i] === '3' ? 1 : cf[i] === '2' ? 0.75 : 0.45;
    s += `<rect x="${xOf(i)}" y="${H - padB + 2}" width="${bw + 0.3}" height="6" fill="${LV_COLORS[+lv[i]]}" fill-opacity="${op}"/>`;
  }
  s += `</svg>`;
  s += `<div class="small"><span style="color:#1b75bb">■</span> ${t('median')} &nbsp; <span style="color:#0f3d5e">┅</span> ${t('p90')}</div>`;
  return s;
}
