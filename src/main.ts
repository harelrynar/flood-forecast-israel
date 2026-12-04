import * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource, MapGeoJSONFeature } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import { t, getLang, setLang, applyDir, fmtTime, fmtDay, streamName, type Key } from './i18n';
import { rainChart } from './chart';
import { pushConfigured, pushSupported, getPrefs, enablePush, updatePrefs, currentSubscription } from './push';
import type { Forecast, StreamProps } from './types';

const BASE = import.meta.env.BASE_URL;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const LV_COLORS = ['#8fb3cf', '#f2c230', '#f07f1d', '#c4122f'];

let fc: Forecast;
let streams: GeoJSON.FeatureCollection<GeoJSON.MultiLineString, StreamProps>;
let hour = 0;
let selected: string | null = new URLSearchParams(location.search).get('stream');
let playing: number | null = null;

maplibregl.setWorkerUrl(workerUrl);
applyDir();
$('btn-lang').textContent = getLang() === 'he' ? 'EN' : 'עב';

const map = new maplibregl.Map({
  container: 'map',
  style: 'https://tiles.openfreemap.org/styles/positron',
  center: [35.0, 31.35], zoom: 6.6, minZoom: 5.5, maxZoom: 15,
  maxBounds: [[32.5, 28.8], [37.5, 34.2]],
  attributionControl: { compact: true },
});
// If the basemap is unreachable, fall back to a plain background so the
// stream layers still work.
const BLANK: maplibregl.StyleSpecification = { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#eef2f5' } }],
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf' };
const styleTimer = setTimeout(() => { if (!map.isStyleLoaded()) map.setStyle(BLANK); }, 8000);
map.once('style.load', () => clearTimeout(styleTimer));
const ctrlPos = getLang() === 'he' ? 'bottom-left' : 'bottom-right';
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), ctrlPos);
map.addControl(new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: false } }), ctrlPos);

async function loadData() {
  const v = Math.floor(Date.now() / 600e3); // bust caches every 10 min
  const [f, s] = await Promise.all([
    fetch(`${BASE}data/forecast.json?v=${v}`).then((r) => r.json()),
    fetch(`${BASE}data/streams.geojson?v=${Math.floor(v / 144)}`).then((r) => r.json()),
  ]);
  fc = f; streams = s;
  // Hour 0 = the current hour (forecast may be up to an hour old).
  const offset = Math.max(0, Math.floor((Date.now() - Date.parse(fc.start)) / 3600e3));
  hour = Math.min(offset, fc.hours - 1);
  ($('slider') as HTMLInputElement).min = String(hour);
  ($('slider') as HTMLInputElement).max = String(fc.hours - 1);
}

function levelAt(sid: string, h: number) { const s = fc.streams[sid]; return s ? +s.lv[h] : 0; }
function confAt(sid: string, h: number) { const s = fc.streams[sid]; return s ? +s.cf[h] : 1; }
function maxLevel(sid: string) { const s = fc.streams[sid]; return s ? Math.max(...s.lv.split('').map(Number)) : 0; }

function styledData() {
  return {
    type: 'FeatureCollection',
    features: streams.features.map((f) => ({
      ...f,
      properties: { ...f.properties, lv: levelAt(f.properties.sid, hour), cf: confAt(f.properties.sid, hour), sel: f.properties.sid === selected ? 1 : 0 },
    })),
  } as GeoJSON.FeatureCollection;
}

function addLayers() {
  map.addSource('streams', { type: 'geojson', data: styledData(), promoteId: 'sid' });
  const color = ['match', ['get', 'lv'], 1, LV_COLORS[1], 2, LV_COLORS[2], 3, LV_COLORS[3], LV_COLORS[0]] as any;
  const width = ['interpolate', ['linear'], ['zoom'], 6, ['+', 0.8, ['*', ['get', 'lv'], 1.2]], 11, ['+', 2, ['*', ['get', 'lv'], 2]]] as any;
  const opacity = ['match', ['get', 'cf'], 3, 1, 2, 0.85, 0.6] as any;
  map.addLayer({ id: 'streams-sel', type: 'line', source: 'streams', filter: ['==', ['get', 'sel'], 1],
    paint: { 'line-color': '#1b75bb', 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 7, 11, 12], 'line-opacity': 0.35 }, layout: { 'line-cap': 'round', 'line-join': 'round' } });
  map.addLayer({ id: 'streams-casing', type: 'line', source: 'streams', filter: ['==', ['get', 'lv'], 3],
    paint: { 'line-color': '#4a0010', 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 6.4, 11, 10] }, layout: { 'line-cap': 'round', 'line-join': 'round' } });
  map.addLayer({ id: 'streams-solid', type: 'line', source: 'streams', filter: ['any', ['==', ['get', 'cf'], 3], ['==', ['get', 'cf'], 2], ['==', ['get', 'lv'], 0]],
    paint: { 'line-color': color, 'line-width': width, 'line-opacity': opacity }, layout: { 'line-cap': 'round', 'line-join': 'round' } });
  map.addLayer({ id: 'streams-dashed', type: 'line', source: 'streams', filter: ['all', ['==', ['get', 'cf'], 1], ['>', ['get', 'lv'], 0]],
    paint: { 'line-color': color, 'line-width': width, 'line-opacity': opacity, 'line-dasharray': [2, 1.5] } });
  map.addLayer({ id: 'streams-hit', type: 'line', source: 'streams', paint: { 'line-color': '#000', 'line-opacity': 0, 'line-width': 16 } });
  map.addLayer({ id: 'streams-label', type: 'symbol', source: 'streams', minzoom: 9,
    layout: { 'symbol-placement': 'line', 'text-field': ['get', getLang() === 'en' ? 'en' : 'he'], 'text-size': 12, 'text-font': ['Noto Sans Regular'] },
    paint: { 'text-color': '#0f3d5e', 'text-halo-color': '#fff', 'text-halo-width': 1.5 } });

  map.on('click', 'streams-hit', (e) => { const f = e.features?.[0] as MapGeoJSONFeature | undefined; if (f) select(f.properties.sid as string); });
  map.on('mouseenter', 'streams-hit', () => (map.getCanvas().style.cursor = 'pointer'));
  map.on('mouseleave', 'streams-hit', () => (map.getCanvas().style.cursor = ''));
}

function refresh() {
  (map.getSource('streams') as GeoJSONSource | undefined)?.setData(styledData());
  const d = new Date(Date.parse(fc.start) + hour * 3600e3);
  const isNow = hour === Math.max(0, Math.floor((Date.now() - Date.parse(fc.start)) / 3600e3));
  $('time-label').textContent = isNow ? `${t('now')} · ${fmtTime(d, false)}` : fmtTime(d);
  const lead = hour - Math.floor((Date.now() - Date.parse(fc.start)) / 3600e3);
  const c = lead <= 24 ? 2 : 1;
  const pill = $('time-conf');
  pill.className = `conf-pill c${c}`;
  pill.textContent = t(`conf${c}` as Key);
  pill.title = t(`conf${c}d` as Key);
  if (selected) renderCard();
}

function renderStrip() {
  // National max level per hour, as a coloured strip under the slider.
  const n = fc.hours;
  const max = new Array(n).fill(0);
  for (const s of Object.values(fc.streams)) for (let i = 0; i < n; i++) max[i] = Math.max(max[i], +s.lv[i]);
  const from = +($('slider') as HTMLInputElement).min;
  $('risk-strip').innerHTML = max.slice(from).map((l) => `<i style="background:${l ? LV_COLORS[l] : 'transparent'}"></i>`).join('');
}

function renderRisks() {
  const list = streams.features
    .map((f) => ({ p: f.properties, max: maxLevel(f.properties.sid) }))
    .filter((x) => x.max > 0)
    .sort((a, b) => b.max - a.max || b.p.km - a.p.km)
    .slice(0, 25);
  const el = $('risks');
  if (!list.length) { el.innerHTML = `<div class="none">✓ ${t('noRisks')}</div>`; return; }
  const open = window.innerWidth >= 640 ? ' open' : '';
  el.innerHTML = `<details${open}><summary><i class="dot l${list[0].max}"></i> ${t('topRisks')} (${list.length}) ▾</summary>` + list.map((x) =>
    `<button data-sid="${x.p.sid}"><i class="dot l${x.max}"></i>${streamName(x.p)} <span class="small">${t(`level${x.max}` as Key)}</span></button>`).join('') + '</details>';
  el.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => select(b.dataset.sid!, true)));
}

function renderOutlook() {
  $('outlook').hidden = !fc.outlook?.length;
  const days = fc.outlook[0]?.days ?? [];
  const cell = (mm: number, pop: number, i: number) => {
    const a = Math.min(1, mm / 30);
    const bg = mm >= 0.5 ? `rgba(27,117,187,${0.15 + 0.75 * a})` : 'transparent';
    const fg = a > 0.5 ? '#fff' : 'inherit';
    return `<td class="${i >= 3 ? 'ctx' : ''}"><span class="mm" style="background:${bg};color:${fg}" title="${pop ?? '-'}%">${mm >= 0.5 ? mm.toFixed(0) : '·'}</span></td>`;
  };
  $('outlook-body').innerHTML = `<table><thead><tr><th></th>${days.map((d, i) => `<th class="${i >= 3 ? 'ctx' : ''}">${fmtDay(d.date)}</th>`).join('')}</tr></thead><tbody>` +
    fc.outlook.map((r) => `<tr><th class="region">${getLang() === 'he' ? r.he : r.en}</th>${r.days.map((d, i) => cell(d.mm, d.pop, i)).join('')}</tr>`).join('') +
    `</tbody></table><div class="note">${t('mm')} · ${t('outlookNote')}</div>`;
}

function renderCard() {
  const f = streams.features.find((x) => x.properties.sid === selected);
  const s = selected ? fc.streams[selected] : undefined;
  const card = $('card');
  if (!f || !s) { card.hidden = true; return; }
  const p = f.properties;
  const lv = +s.lv[hour], cf = +s.cf[hour];
  const startMs = Date.parse(fc.start);
  const from = +($('slider') as HTMLInputElement).min;
  const mx = Math.max(...s.lv.slice(from).split('').map(Number));
  const at = (h: number) => fmtTime(new Date(startMs + h * 3600e3));
  const following = getPrefs().streams.includes(p.sid);
  const stat = (k: string, v: string, wide = false) => `<div class="stat${wide ? ' wide' : ''}"><div class="k">${k}</div><div class="v">${v}</div></div>`;
  let stats = '';
  if (s.win && s.win.end >= from) stats += stat(t('flowWindow'), `${at(Math.max(s.win.start, from))} – ${at(s.win.end)}`, true);
  if (mx > 0) {
    const maxProb = Math.max(...s.pr.slice(from));
    stats += stat(t('maxIn72'), `<span class="badge l${mx}">${t(`level${mx}` as Key)}</span>`);
    stats += stat(t('prob'), `${maxProb}%`);
    stats += stat(`${t('peakQ')} <span class="small">(${t('estimate')})</span>`, `<bdi dir="ltr">~${s.q} m³/s</bdi>`);
    stats += stat(t('lag'), `${s.lag.toFixed(1)} ${t('hours')}`);
  }
  if (s.obs) {
    const keys = s.obs.source === 'radar' ? (['h1', 'h2'] as const) : (['h1', 'h3', 'h24'] as const);
    const label = s.obs.source === 'radar' ? `${t('observedRadar')} (${fmtTime(new Date(s.obs.time!), false)})` : t('observed');
    stats += stat(label, keys.map((k) => `<bdi>${t(k)}: ${s.obs![k] ?? '–'}</bdi>`).join(' · ') + ` ${t('mm')}`, true);
  }
  stats += stat(t('antecedent'), `${s.ant} ${t('mm')}`);
  stats += stat(t('length'), `${p.km} ${t('km')}`);

  card.innerHTML = `
    <button class="close" aria-label="${t('close')}">×</button>
    <h2>${streamName(p)}</h2>
    <div class="meta">${t(`zone_${p.zone}` as Key)} · ${at(hour)}</div>
    <div class="badges"><span class="badge l${lv}">${t(`level${lv}` as Key)}</span>
      <span class="conf-pill c${cf}" title="${t(`conf${cf}d` as Key)}">${t(`conf${cf}` as Key)}</span></div>
    <div class="small">${t(`conf${cf}d` as Key)}</div>
    <div class="stats">${stats}</div>
    <div class="chart-title">${t('rainChart')}</div>
    <div class="chart">${rainChart(s.md.slice(from), s.p9.slice(from), s.lv.slice(from), s.cf.slice(from), hour - from, startMs + from * 3600e3, getLang() === 'he')}</div>
    <div class="btns">
      <button class="primary" id="card-follow">🔔 ${following ? t('unfollow') : t('follow')}</button>
      <button class="secondary" id="card-share">${t('share')}</button>
    </div>`;
  card.hidden = false;
  card.querySelector('.close')!.addEventListener('click', () => select(null));
  $('card-follow').addEventListener('click', () => toggleFollow(p.sid));
  $('card-share').addEventListener('click', () => {
    const url = `${location.origin}${location.pathname}?stream=${p.sid}`;
    if (navigator.share) navigator.share({ title: streamName(p), url }).catch(() => {});
    else navigator.clipboard?.writeText(url);
  });
}

function select(sid: string | null, fly = false) {
  selected = sid;
  const url = new URL(location.href);
  if (sid) url.searchParams.set('stream', sid); else url.searchParams.delete('stream');
  history.replaceState(null, '', url);
  (map.getSource('streams') as GeoJSONSource | undefined)?.setData(styledData());
  renderCard();
  if (sid && fly) {
    const f = streams.features.find((x) => x.properties.sid === sid);
    if (f) {
      const b = new maplibregl.LngLatBounds();
      f.geometry.coordinates.flat().forEach((c) => b.extend(c as [number, number]));
      map.fitBounds(b, { padding: { top: 120, bottom: window.innerWidth < 900 ? window.innerHeight * 0.55 : 100, left: 40, right: window.innerWidth < 900 ? 40 : 440 }, maxZoom: 12 });
    }
  }
}

// ---------- radar (RainViewer, latest frame) ----------
async function addRadar() {
  try {
    const meta = await fetch('https://api.rainviewer.com/public/weather-maps.json').then((r) => r.json());
    const frame = meta.radar?.past?.at(-1);
    if (!frame) return;
    map.addSource('radar', { type: 'raster', tiles: [`${meta.host}${frame.path}/256/{z}/{x}/{y}/2/1_1.png`], tileSize: 256, maxzoom: 7,
      attribution: '<a href="https://www.rainviewer.com/" target="_blank">RainViewer</a>' });
    map.addLayer({ id: 'radar', type: 'raster', source: 'radar', paint: { 'raster-opacity': 0.6 } }, 'streams-sel');
    const label = document.querySelector('.radar-toggle span')!;
    label.textContent = `${t('radar')} ${fmtTime(new Date(frame.time * 1000), false)}`;
    setRadarVisibility();
  } catch { /* radar is optional */ }
}
function setRadarVisibility() {
  if (!map.getLayer('radar')) return;
  const on = ($('radar') as HTMLInputElement).checked;
  map.setLayoutProperty('radar', 'visibility', on ? 'visible' : 'none');
}

// ---------- push ----------
async function toggleFollow(sid: string) {
  const p = getPrefs();
  p.streams = p.streams.includes(sid) ? p.streams.filter((x) => x !== sid) : [...p.streams, sid];
  const sub = await currentSubscription().catch(() => null);
  if (!sub) {
    if (!pushConfigured() || !pushSupported()) { openPush(); return; }
    localStorage.setItem('pushPrefs', JSON.stringify(p));
    if (!(await enablePush(getLang()))) { openPush(); return; }
  } else await updatePrefs(p, getLang());
  renderCard();
}
async function openPush() {
  const dlg = $('dlg-push') as HTMLDialogElement;
  const status = $('push-status');
  const enableBtn = $('push-enable');
  const prefs = getPrefs();
  ($('push-all') as HTMLInputElement).checked = prefs.all;
  $('push-list').innerHTML = prefs.streams.map((sid) => {
    const f = streams.features.find((x) => x.properties.sid === sid);
    return f ? `<li>${streamName(f.properties)} <button data-sid="${sid}">✕</button></li>` : '';
  }).join('');
  $('push-list').querySelectorAll('button').forEach((b) => b.addEventListener('click', async () => {
    const p = getPrefs(); p.streams = p.streams.filter((x) => x !== b.dataset.sid);
    await updatePrefs(p, getLang()); openPush();
  }));
  const sub = await currentSubscription().catch(() => null);
  enableBtn.hidden = Boolean(sub);
  if (!pushSupported()) { status.textContent = t('pushUnsupported'); enableBtn.hidden = true; }
  else if (!pushConfigured()) { status.textContent = t('pushNotConfigured'); enableBtn.hidden = true; }
  else if (Notification.permission === 'denied') { status.textContent = t('pushDenied'); enableBtn.hidden = true; }
  else status.textContent = sub ? t('pushOn') : '';
  if (!dlg.open) dlg.showModal();
}
$('push-enable').addEventListener('click', async () => { await enablePush(getLang()); openPush(); });
$('push-all').addEventListener('change', async (e) => {
  const p = getPrefs(); p.all = (e.target as HTMLInputElement).checked;
  const sub = await currentSubscription().catch(() => null);
  if (sub) await updatePrefs(p, getLang());
  else { localStorage.setItem('pushPrefs', JSON.stringify(p)); await enablePush(getLang()); }
  openPush();
});

// ---------- controls ----------
$('slider').addEventListener('input', (e) => { hour = +(e.target as HTMLInputElement).value; refresh(); });
$('btn-play').addEventListener('click', () => {
  const btn = $('btn-play');
  if (playing) { clearInterval(playing); playing = null; btn.textContent = '▶'; return; }
  btn.textContent = '❚❚';
  const slider = $('slider') as HTMLInputElement;
  playing = window.setInterval(() => {
    hour = hour >= +slider.max ? +slider.min : hour + 1;
    slider.value = String(hour); refresh();
  }, 450);
});
$('radar').addEventListener('change', setRadarVisibility);
$('btn-info').addEventListener('click', () => ($('dlg-info') as HTMLDialogElement).showModal());
$('btn-push').addEventListener('click', openPush);
$('btn-lang').addEventListener('click', () => {
  setLang(getLang() === 'he' ? 'en' : 'he');
  location.reload();
});
$('outlook-toggle').addEventListener('click', () => {
  const b = $('outlook-body'); b.hidden = !b.hidden;
  localStorage.setItem('outlookOpen', b.hidden ? '0' : '1');
});
$('search').addEventListener('change', (e) => {
  const v = (e.target as HTMLInputElement).value.trim();
  const f = streams.features.find((x) => x.properties.he === v || x.properties.en === v);
  if (f) { select(f.properties.sid, true); (e.target as HTMLInputElement).value = ''; }
});

function renderMeta() {
  const banner = $('banner');
  banner.hidden = true;
  if (fc.unavailable) { banner.textContent = `⚠ ${t('unavailable')}`; banner.hidden = false; }
  else if (fc.demo) { banner.textContent = `⚠ ${t('demo')}`; banner.hidden = false; }
  else if (fc.stale || Date.now() - Date.parse(fc.generated) > 3 * 3600e3) { banner.textContent = `⚠ ${t('stale')}`; banner.hidden = false; }
  document.body.classList.toggle('has-banner', !banner.hidden);
  $('updated').textContent = `${t('updated')}: ${fmtTime(new Date(fc.generated))}`;
  $('stream-list').innerHTML = streams.features.map((f) => `<option value="${streamName(f.properties)}">`).join('');
  if (localStorage.getItem('outlookOpen') !== '0' && window.innerWidth >= 900) $('outlook-body').hidden = false;
}

// ---------- boot ----------
const dataReady = loadData();
let booted = false;
map.on('style.load', async () => {
  if (booted && map.getSource('streams')) return;
  booted = true;
  await dataReady;
  addLayers();
  ($('slider') as HTMLInputElement).value = String(hour);
  renderMeta(); renderStrip(); renderRisks(); renderOutlook(); refresh();
  if (selected) select(selected, true);
  addRadar();
});
if (!localStorage.getItem('disclaimerSeen')) {
  ($('dlg-info') as HTMLDialogElement).showModal();
  localStorage.setItem('disclaimerSeen', '1');
}
if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register(`${BASE}sw.js`);
// Reload data every 15 minutes while open.
setInterval(async () => { await loadData(); renderMeta(); renderStrip(); renderRisks(); renderOutlook(); refresh(); }, 15 * 60e3);
