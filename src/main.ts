import * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource, MapGeoJSONFeature } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import { t, getLang, setLang, applyDir, fmtTime, streamName, type Key } from './i18n';
import { getSaved, isSavedStream, toggleStream, addPoint, removePoint, distanceKm, norm, type SavedPoint } from './saved';
import { rainChart } from './chart';
import { pushConfigured, pushSupported, getPrefs, enablePush, updatePrefs, currentSubscription } from './push';
import type { Forecast, StreamForecast, StreamProps } from './types';
import { initAnalytics, track } from './analytics';

const BASE = import.meta.env.BASE_URL;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const LV_COLORS = ['#4f86b8', '#f2c230', '#f07f1d', '#c4122f'];
const RED = '#e8001c';

let fc: Forecast;
let streams: GeoJSON.FeatureCollection<GeoJSON.MultiLineString, StreamProps>;
let streamsVer = '';
type Report = { name: string; sids: string[]; title: string; link: string; source: string; time: string };
type Season = { start: string; updated: string; reports: number; hit: number; partial: number; miss: number; unknown: number; falseAlarms: number };
type Closure = { roads: string[]; sids: string[]; title: string; link: string; source: string; time: string };
let reports: { recent: Report[]; closures?: Closure[]; season: Season | null } = { recent: [], season: null };
const REPORT_SHOW_H = 48;
/** News reports of a flood on this stream in the last 48 hours, newest first. */
function reportsFor(sid: string): Report[] {
  return reports.recent.filter((r) => r.sids.includes(sid) && Date.now() - Date.parse(r.time) < REPORT_SHOW_H * 3600e3)
    .sort((a, b) => b.time.localeCompare(a.time));
}
let hour = 0;
let selected: string | null = new URLSearchParams(location.search).get('stream');
let playing: number | null = null;
let selectedPoint: string | null = null;            // saved point id
let draftPoint: { lat: number; lon: number } | null = null;
let addMode = false;
const isMobile = () => window.innerWidth < 900;

maplibregl.setWorkerUrl(workerUrl);
applyDir();
($('legend') as HTMLDetailsElement).open = !isMobile();
$('btn-lang').textContent = getLang() === 'he' ? 'EN' : 'עב';

// Basemap: OpenFreeMap "liberty" vector style (OpenStreetMap data, road number shields),
// relabelled in Hebrew (or English) and with hillshade from the free AWS terrain tiles.
const GLYPHS = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';
const BASE_STYLE = 'https://tiles.openfreemap.org/styles/liberty';
const map = new maplibregl.Map({
  container: 'map',
  style: BASE_STYLE,
  center: [35.0, 31.35], zoom: 6.8, minZoom: 5.5, maxZoom: 16,
  maxBounds: [[32.5, 28.8], [37.5, 34.2]],
  attributionControl: { compact: true },
  maxPitch: 0, pitchWithRotate: false, dragRotate: false, touchPitch: false,
});
// Pan and zoom only: no rotation or tilt.
map.touchZoomRotate.disableRotation();
map.keyboard.disableRotation();
(window as unknown as { __map: maplibregl.Map }).__map = map; // for debugging from the console
// If the basemap is unreachable, fall back to a plain background so the
// stream layers still work.
const BLANK: maplibregl.StyleSpecification = { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#eef2f5' } }],
  glyphs: GLYPHS };
// Only give up on the basemap when its style fails to load, or after a long wait.
let styleOk = false;
const fallbackStyle = () => { if (!styleOk) { styleOk = true; map.setStyle(BLANK); } };
const styleTimer = setTimeout(fallbackStyle, 25000);
map.once('style.load', () => { styleOk = true; clearTimeout(styleTimer); });
map.on('error', (e) => { if (!styleOk && /styles\//.test(String((e.error as Error)?.message))) fallbackStyle(); });
const ctrlPos = 'bottom-right';
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), ctrlPos);
map.addControl(new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: false } }), ctrlPos);

async function loadData(force = false) {
  const v = force ? Date.now() : Math.floor(Date.now() / 600e3); // bust caches every 10 min, or now
  const f: Forecast = await fetch(`${BASE}data/forecast.json?v=${v}`, force ? { cache: 'no-store' } : {}).then((r) => r.json());
  // The stream network only changes when rebuilt; its version comes with the forecast.
  const sv = f.streamsVer || String(Math.floor(Date.now() / 3600e3));
  if (!streams || sv !== streamsVer) {
    streams = await fetch(`${BASE}data/streams.geojson?v=${sv}`).then((r) => r.json());
    streamsVer = sv;
  }
  fc = f;
  reports = await fetch(`${BASE}data/reports.json?v=${v}`).then((r) => r.json()).catch(() => null) || { recent: [], season: null };
  // Hour 0 = the current hour (forecast may be up to an hour old).
  const offset = Math.max(0, Math.floor((Date.now() - Date.parse(fc.start)) / 3600e3));
  hour = Math.min(offset, fc.hours - 1);
  ($('slider') as HTMLInputElement).min = String(hour);
  ($('slider') as HTMLInputElement).max = String(fc.hours - 1);
}

function levelAt(sid: string, h: number) { const s = fc.streams[sid]; return s ? +s.lv[h] : 0; }
function confAt(sid: string, h: number) { const s = fc.streams[sid]; return s ? +s.cf[h] : 1; }
function maxLevel(sid: string) { const s = fc.streams[sid]; return s ? Math.max(...s.lv.split('').map(Number)) : 0; }

const IMMINENT_H = 12;
const nowIdx = () => Math.min(fc.hours - 1, Math.max(0, Math.floor((Date.now() - Date.parse(fc.start)) / 3600e3)));
/** Hours from now until a stream first reaches moderate+ risk, if within IMMINENT_H. */
function imminentIn(sid: string): number | null {
  const s = fc.streams[sid];
  if (!s) return null;
  const n = nowIdx();
  for (let i = n; i <= Math.min(n + IMMINENT_H, fc.hours - 1); i++) if (+s.lv[i] >= 2) return i - n;
  return null;
}

const labelPts = new Map<string, [number, number]>();
function labelPoint(f: GeoJSON.Feature<GeoJSON.MultiLineString, StreamProps>): [number, number] {
  let p = labelPts.get(f.properties.sid);
  if (!p) {
    const longest = f.geometry.coordinates.reduce((a, b) => (b.length > a.length ? b : a));
    p = longest[Math.floor(longest.length / 2)] as [number, number];
    labelPts.set(f.properties.sid, p);
  }
  return p;
}
function tagsData(): GeoJSON.FeatureCollection {
  return { type: 'FeatureCollection', features: streams.features
    .filter((f) => levelAt(f.properties.sid, hour) >= 2 || soonAt(f.properties.sid) > 0)
    .map((f) => ({ type: 'Feature', properties: { name: streamName(f.properties), lv: soonAt(f.properties.sid) ? 3 : levelAt(f.properties.sid, hour) }, geometry: { type: 'Point', coordinates: labelPoint(f) } })) };
}

/** Hours after the slider time in which a coming flood already paints the stream red. */
const RED_AHEAD_H = 3;
/** 1 if a moderate+ flood is expected at the slider time or within RED_AHEAD_H hours after it. */
function soonAt(sid: string): number {
  const s = fc.streams[sid];
  if (!s) return 0;
  for (let i = hour; i <= Math.min(hour + RED_AHEAD_H, fc.hours - 1); i++) if (+s.lv[i] >= 2) return 1;
  return 0;
}

function reportsData(): GeoJSON.FeatureCollection {
  const sids = new Set(reports.recent.filter((r) => Date.now() - Date.parse(r.time) < REPORT_SHOW_H * 3600e3).flatMap((r) => r.sids));
  return { type: 'FeatureCollection', features: streams.features.filter((f) => sids.has(f.properties.sid))
    .map((f) => ({ type: 'Feature', properties: { sid: f.properties.sid, label: t('reported') }, geometry: { type: 'Point', coordinates: labelPoint(f) } })) };
}

function styledData() {
  return {
    type: 'FeatureCollection',
    features: streams.features.map((f) => ({
      ...f,
      properties: { ...f.properties, lv: levelAt(f.properties.sid, hour), cf: confAt(f.properties.sid, hour), sel: f.properties.sid === selected ? 1 : 0,
        imm: imminentIn(f.properties.sid) != null ? 1 : 0, soon: soonAt(f.properties.sid), name: streamName(f.properties) },
    })),
  } as GeoJSON.FeatureCollection;
}

function addLayers() {
  map.addSource('streams', { type: 'geojson', data: styledData(), promoteId: 'sid' });
  const color = ['case', ['==', ['get', 'soon'], 1], RED,
    ['match', ['get', 'lv'], 1, LV_COLORS[1], 2, LV_COLORS[2], 3, LV_COLORS[3], LV_COLORS[0]]] as any;
  const wlv = ['max', ['get', 'lv'], ['*', ['get', 'soon'], 2.5]];
  const width = ['interpolate', ['linear'], ['zoom'], 6, ['+', 1.2, ['*', wlv, 1.2]], 11, ['+', 2.4, ['*', wlv, 2]]] as any;
  const opacity = ['match', ['get', 'cf'], 3, 1, 2, 0.85, 0.6] as any;
  map.addSource('basin', { type: 'geojson', data: EMPTY });
  map.addLayer({ id: 'basin', type: 'fill', source: 'basin', filter: ['==', ['geometry-type'], 'MultiPolygon'],
    paint: { 'fill-color': '#1b75bb', 'fill-opacity': 0.16, 'fill-antialias': false } });
  map.addLayer({ id: 'basin-outlet', type: 'circle', source: 'basin', filter: ['==', ['get', 'outlet'], 1],
    paint: { 'circle-radius': 5, 'circle-color': '#fff', 'circle-stroke-color': '#1b75bb', 'circle-stroke-width': 2.5 } });
  map.addLayer({ id: 'streams-sel', type: 'line', source: 'streams', filter: ['==', ['get', 'sel'], 1],
    paint: { 'line-color': '#1b75bb', 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 7, 11, 12], 'line-opacity': 0.35 }, layout: { 'line-cap': 'round', 'line-join': 'round' } });
  map.addLayer({ id: 'streams-casing', type: 'line', source: 'streams', filter: ['==', ['get', 'lv'], 3],
    paint: { 'line-color': '#4a0010', 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 6.4, 11, 10] }, layout: { 'line-cap': 'round', 'line-join': 'round' } });
  map.addLayer({ id: 'streams-solid', type: 'line', source: 'streams', filter: ['any', ['==', ['get', 'cf'], 3], ['==', ['get', 'cf'], 2], ['==', ['get', 'lv'], 0], ['>', ['get', 'soon'], 0]],
    paint: { 'line-color': color, 'line-width': width, 'line-opacity': opacity }, layout: { 'line-cap': 'round', 'line-join': 'round' } });
  map.addLayer({ id: 'streams-dashed', type: 'line', source: 'streams', filter: ['all', ['==', ['get', 'cf'], 1], ['>', ['get', 'lv'], 0], ['==', ['get', 'soon'], 0]],
    paint: { 'line-color': color, 'line-width': width, 'line-opacity': opacity, 'line-dasharray': [2, 1.5] } });
  // Pulsing glow under streams expected to flood within the next hours.
  map.addLayer({ id: 'streams-imminent', type: 'line', source: 'streams', filter: ['==', ['get', 'soon'], 1],
    paint: { 'line-color': '#ff1f3d', 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 10, 11, 18], 'line-blur': 4, 'line-opacity': 0.5 },
    layout: { 'line-cap': 'round', 'line-join': 'round' } }, 'streams-casing');
  // Name tags on streams at moderate+ risk at the selected hour (all zooms).
  // Point labels: OSM streams are many short parts, too short for line labels.
  map.addSource('tags', { type: 'geojson', data: tagsData() });
  map.addLayer({ id: 'streams-tag', type: 'symbol', source: 'tags',
    layout: { 'text-field': ['get', 'name'], 'text-size': 12.5, 'text-font': ['Noto Sans Regular'], 'text-anchor': 'bottom', 'text-offset': [0, -0.4],
      'text-allow-overlap': false, 'text-padding': 1, 'symbol-sort-key': ['-', 0, ['get', 'lv']] },
    paint: { 'text-color': '#ffffff', 'text-halo-color': ['match', ['get', 'lv'], 3, '#9e0f26', '#c0560c'], 'text-halo-width': 2.5 } });
  // Streams with a flood reported in the news in the last 48 hours.
  map.addSource('reports', { type: 'geojson', data: reportsData() });
  map.addLayer({ id: 'reports', type: 'circle', source: 'reports',
    paint: { 'circle-radius': 7, 'circle-color': '#1f3b73', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } });
  map.addLayer({ id: 'reports-label', type: 'symbol', source: 'reports',
    layout: { 'text-field': ['get', 'label'], 'text-size': 11, 'text-font': ['Noto Sans Regular'], 'text-anchor': 'top', 'text-offset': [0, 0.8] },
    paint: { 'text-color': '#1f3b73', 'text-halo-color': '#fff', 'text-halo-width': 1.5 } });
  map.addLayer({ id: 'streams-hit', type: 'line', source: 'streams', paint: { 'line-color': '#000', 'line-opacity': 0, 'line-width': 16 } });
  map.addLayer({ id: 'streams-label', type: 'symbol', source: 'streams', minzoom: 9, filter: ['<', ['get', 'lv'], 2],
    layout: { 'symbol-placement': 'line', 'text-field': ['get', getLang() === 'en' ? 'en' : 'he'], 'text-size': 12, 'text-font': ['Noto Sans Regular'] },
    paint: { 'text-color': '#0f3d5e', 'text-halo-color': '#fff', 'text-halo-width': 1.5 } });

  // Saved points layer
  map.addSource('points', { type: 'geojson', data: pointsData() });
  map.addLayer({ id: 'points', type: 'circle', source: 'points',
    paint: { 'circle-radius': 8, 'circle-color': '#1b75bb', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2.5 } });
  map.addLayer({ id: 'points-label', type: 'symbol', source: 'points',
    layout: { 'text-field': ['get', 'name'], 'text-size': 12, 'text-offset': [0, 1.3], 'text-anchor': 'top', 'text-font': ['Noto Sans Regular'] },
    paint: { 'text-color': '#0f3d5e', 'text-halo-color': '#fff', 'text-halo-width': 1.5 } });

  // One click handler: point > stream > empty map (closes the card).
  map.on('click', (e) => {
    if (addMode) { addMode = false; toast(null); openDraft(e.lngLat.lat, e.lngLat.lng); return; }
    const pad = 6;
    const box: [maplibregl.PointLike, maplibregl.PointLike] = [[e.point.x - pad, e.point.y - pad], [e.point.x + pad, e.point.y + pad]];
    const pt = map.queryRenderedFeatures(box, { layers: ['points'] })[0];
    if (pt) { selectPoint(pt.properties.id as string); return; }
    const rp = map.queryRenderedFeatures(box, { layers: ['reports'] })[0];
    if (rp) { select(rp.properties.sid as string, false); return; }
    const f = map.queryRenderedFeatures(e.point, { layers: ['streams-hit'] })[0] as MapGeoJSONFeature | undefined;
    if (f) { select(f.properties.sid as string); return; }
    if (isMobile()) ($('legend') as HTMLDetailsElement).open = false;
    closeCards();
  });
  map.on('mouseenter', 'streams-hit', () => (map.getCanvas().style.cursor = 'pointer'));
  map.on('mouseenter', 'points', () => (map.getCanvas().style.cursor = 'pointer'));
  map.on('mouseleave', 'points', () => (map.getCanvas().style.cursor = ''));
  map.on('mouseleave', 'streams-hit', () => (map.getCanvas().style.cursor = ''));
}

let pulseT = 0;
setInterval(() => {
  if (!map.getLayer('streams-imminent') || document.hidden) return;
  pulseT += 0.12;
  map.setPaintProperty('streams-imminent', 'line-opacity', 0.25 + 0.35 * (1 + Math.sin(pulseT)) / 2);
}, 120);

// ---------- rain: radar now, forecast field later ----------
function rainData(): GeoJSON.FeatureCollection {
  const r = fc.rain;
  if (!r) return { type: 'FeatureCollection', features: [] };
  return { type: 'FeatureCollection', features: r.pts.map(([lat, lon], i) => ({
    type: 'Feature', properties: { mm: r.v[i][hour] || 0 }, geometry: { type: 'Point', coordinates: [lon, lat] } })) };
}
function addRainForecast() {
  map.addSource('rainfc', { type: 'geojson', data: rainData() });
  map.addLayer({ id: 'rainfc', type: 'heatmap', source: 'rainfc', paint: {
    'heatmap-weight': ['interpolate', ['linear'], ['get', 'mm'], 0, 0, 0.2, 0.08, 0.5, 0.16, 1, 0.28, 2, 0.42, 5, 0.65, 10, 0.85, 20, 1],
    'heatmap-intensity': 1.3,
    // ~0.2° cells (about 2.3 cell spacings wide) blend into a smooth field at every zoom.
    'heatmap-radius': ['interpolate', ['exponential', 2], ['zoom'], 5, 16, 6, 32, 7, 64, 8, 128, 9, 200, 12, 200],
    'heatmap-color': ['interpolate', ['linear'], ['heatmap-density'],
      0, 'rgba(0,0,0,0)', 0.06, 'rgba(136,221,238,0.35)', 0.15, 'rgba(108,209,235,0.6)', 0.3, 'rgba(0,163,224,0.7)', 0.5, 'rgba(0,85,136,0.8)',
      0.7, 'rgba(255,238,0,0.8)', 0.85, 'rgba(255,129,0,0.85)', 1, 'rgba(193,0,0,0.9)'],
    'heatmap-opacity': 0.7,
  } }, 'streams-sel');
}
function updateRain() {
  const on = ($('radar') as HTMLInputElement).checked;
  const atNow = hour === nowIdx();
  const useRadar = atNow && Boolean(map.getLayer('radar'));
  if (map.getLayer('radar')) map.setLayoutProperty('radar', 'visibility', on && useRadar ? 'visible' : 'none');
  if (map.getLayer('rainfc')) {
    (map.getSource('rainfc') as GeoJSONSource).setData(rainData());
    map.setLayoutProperty('rainfc', 'visibility', on && !useRadar ? 'visible' : 'none');
  }
  $('radar-btn').querySelector('.lbl')!.textContent = useRadar ? t('radar') : t('rainShort');
  $('radar-sub').textContent = !on ? t('off') : useRadar && (radarTime || fc.radarTime) ? fmtTime(new Date(radarTime || fc.radarTime!), false) : t('forecastShort');
  $('radar-btn').title = useRadar ? t('radar') : t('rainForecast');
}

function refresh() {
  updateRain();
  (map.getSource('tags') as GeoJSONSource | undefined)?.setData(tagsData());
  (map.getSource('reports') as GeoJSONSource | undefined)?.setData(reportsData());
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
  else if (selectedPoint) renderPointCard();
}

function renderStrip() {
  // National max level per hour, as a coloured strip under the slider.
  const n = fc.hours;
  const max = new Array(n).fill(0);
  for (const s of Object.values(fc.streams)) for (let i = 0; i < n; i++) max[i] = Math.max(max[i], +s.lv[i]);
  const from = +($('slider') as HTMLInputElement).min;
  $('risk-strip').innerHTML = max.slice(from).map((l) => `<i style="background:${l ? LV_COLORS[l] : 'transparent'}"></i>`).join('');
}

function riskList() {
  const from = +($('slider') as HTMLInputElement).min;
  return streams.features
    .map((f) => {
      const sf = fc.streams[f.properties.sid];
      const lv = sf ? sf.lv.slice(from).split('').map(Number) : [];
      const max = lv.length ? Math.max(...lv) : 0;
      return { p: f.properties, max, first: lv.findIndex((l) => l === max) + from, imm: imminentIn(f.properties.sid) };
    })
    .filter((x) => x.max > 0)
    .sort((a, b) => (a.imm ?? 99) - (b.imm ?? 99) || b.max - a.max || a.first - b.first || b.p.km - a.p.km);
}

function renderRisks() {
  const list = riskList();
  const chip = $('risks');
  const imm = list.filter((x) => x.imm != null);
  chip.className = `risks-chip l${list[0]?.max ?? 0}${imm.length ? ' imminent' : ''}`;
  chip.innerHTML = imm.length
    ? `⚠ ${imm.length === 1 ? `${t('floodSoon')}: ${streamName(imm[0].p)}` : `${imm.length} ${t('floodsSoon')}`} <span class="chev">▾</span>`
    : list.length
      ? `<i class="dot l${list[0].max}"></i> ${list.length} ${t('streamsAtRisk')} <span class="chev">▾</span>`
      : `✓ ${t('noRisks')}`;
  if (riskListOpen) renderRiskSheet();
}

let riskListOpen = false;
function renderRiskSheet() {
  const list = riskList();
  const startMs = Date.parse(fc.start);
  const card = $('card');
  const imm = list.filter((x) => x.imm != null);
  const rest = list.filter((x) => x.imm == null);
  const groups = [3, 2, 1].map((lv) => ({ lv, items: rest.filter((x) => x.max === lv) })).filter((g) => g.items.length);
  const soonHtml = imm.length ? `<div class="soon-box"><div class="group-h">⚠ ${t('soonTitle')} (${imm.length})</div>
    <ul class="nearby">${imm.map((x) => `<li><button data-sid="${x.p.sid}"><i class="dot l${x.max}"></i><span class="nm"><strong>${streamName(x.p)}</strong></span>
      <span class="soon-when">${x.imm === 0 ? t('nowLevel') : t('inHours').replace('{n}', String(x.imm))}</span></button></li>`).join('')}</ul></div>` : '';
  card.innerHTML = `
    <button class="close" aria-label="${t('close')}">×</button>
    <h2>${t('topRisks')}</h2>
    <div class="meta">${list.length ? `${list.length} ${t('streamsAtRisk')}` : t('noRisks')}</div>
    ${soonHtml}
    ${closuresHtml()}
    ${reportedHtml()}
    ${groups.map((g) => `<div class="group-h"><i class="dot l${g.lv}"></i> ${t(`level${g.lv}` as Key)} (${g.items.length})</div>
      <ul class="nearby">${g.items.map((x) => `<li><button data-sid="${x.p.sid}"><span class="nm">${streamName(x.p)}</span>
        <span class="small">${fmtTime(new Date(startMs + x.first * 3600e3))}</span></button></li>`).join('')}</ul>`).join('')}`;
  card.hidden = false;
  card.scrollTop = 0;
  card.querySelector('.close')!.addEventListener('click', closeCards);
  bindNearby(card);
}

function reportsHtml(sid: string) {
  const rs = reportsFor(sid);
  if (!rs.length) return '';
  return `<div class="reports-box"><div class="group-h">📰 ${t('reportsTitle')}</div><ul>${rs.slice(0, 3).map((r) =>
    `<li><a href="${escapeHtml(r.link)}" target="_blank" rel="noopener">${escapeHtml(r.title)}</a>
      <span class="small">${escapeHtml(r.source)} · ${fmtTime(new Date(r.time))}</span></li>`).join('')}</ul>
    <div class="small">${t('reportsNote')}</div></div>`;
}

/** Police road closures because of floods, from the news in the last 24 hours. */
function closuresHtml(sid?: string) {
  const cs = (reports.closures ?? []).filter((c) => (!sid || c.sids.includes(sid)) && Date.now() - Date.parse(c.time) < 24 * 3600e3)
    .sort((a, b) => b.time.localeCompare(a.time)).slice(0, 5);
  if (!cs.length) return '';
  return `<div class="reports-box closures"><div class="group-h">🚧 ${t('closuresTitle')} (${cs.length})</div><ul>${cs.map((c) =>
    `<li><strong>${c.roads.map((r) => `${t('road')} ${escapeHtml(r)}`).join(', ')}</strong> · <a href="${escapeHtml(c.link)}" target="_blank" rel="noopener">${escapeHtml(c.title)}</a>
      <span class="small">${escapeHtml(c.source)} · ${fmtTime(new Date(c.time))}</span></li>`).join('')}</ul>
    <div class="small">${t('reportsNote')}</div></div>`;
}

function reportedHtml() {
  const seen = new Set<string>();
  const items: { sid: string; name: string; time: string }[] = [];
  for (const r of [...reports.recent].sort((a, b) => b.time.localeCompare(a.time))) {
    if (Date.now() - Date.parse(r.time) >= REPORT_SHOW_H * 3600e3) continue;
    const f = streams.features.find((x) => r.sids.includes(x.properties.sid));
    if (!f || seen.has(r.name)) continue;
    seen.add(r.name);
    items.push({ sid: f.properties.sid, name: streamName(f.properties), time: r.time });
  }
  if (!items.length) return '';
  return `<div class="group-h">📰 ${t('reportsTitle')} (${items.length})</div>
    <ul class="nearby">${items.map((x) => `<li><button data-sid="${x.sid}"><span class="nm">${x.name}</span>
      <span class="small">${fmtTime(new Date(x.time))}</span></button></li>`).join('')}</ul>`;
}

/** IMS official forecast windows for a stream: contiguous hours at the same level. */
function officialHtml(s: StreamForecast, from: number, at: (h: number) => string) {
  if (!s.of) return '';
  const segs: { lv: number; a: number; b: number }[] = [];
  for (let h = from; h < s.of.length; h++) {
    const l = +s.of[h];
    if (!l) continue;
    const last = segs[segs.length - 1];
    if (last && last.lv === l && last.b === h) last.b = h + 1; else segs.push({ lv: l, a: h, b: h + 1 });
  }
  if (!segs.length) return '';
  return `<div class="official-box"><div class="group-h">🏛️ ${t('officialTitle')}</div>
    ${s.oft ? `<div>${escapeHtml(s.oft)}${s.ofn ? ` <span class="small">(${escapeHtml(s.ofn)})</span>` : ''}</div>` : ''}
    <ul>${segs.map((g) => `<li><span class="badge l${g.lv}">${t(`level${g.lv}` as Key)}</span> <bdi>${at(g.a)} – ${at(g.b)}</bdi></li>`).join('')}</ul>
    <div class="small">${t('officialNote')}</div></div>`;
}

function renderCard() {
  const f = streams.features.find((x) => x.properties.sid === selected);
  const s = selected ? fc.streams[selected] : undefined;
  const card = $('card');
  if (!f || !s) { if (!riskListOpen && !selectedPoint) card.hidden = true; return; }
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
  if (s.area) stats += stat(t('basinArea'), `${s.area.toLocaleString()} ${t('km2')}`);
  stats += stat(t('antecedent'), `${s.ant} ${t('mm')}`);
  stats += stat(t('length'), `${p.km} ${t('km')}`);

  card.innerHTML = `
    <button class="close" aria-label="${t('close')}">×</button>
    <h2>${streamName(p)}</h2>
    <div class="meta">${t(`zone_${p.zone}` as Key)} · ${at(hour)}</div>
    <div class="badges"><span class="badge l${lv}">${t(`level${lv}` as Key)}</span>
      <span class="conf-pill c${cf}" title="${t(`conf${cf}d` as Key)}">${t(`conf${cf}` as Key)}</span></div>
    <div class="small">${t(`conf${cf}d` as Key)}</div>
    ${reportsHtml(p.sid)}
    ${closuresHtml(p.sid)}
    ${officialHtml(s, from, at)}
    <div class="stats">${stats}</div>
    <div class="chart-title">${t('rainChart')}</div>
    <div class="chart">${rainChart(s.md.slice(from), s.p9.slice(from), s.lv.slice(from), s.cf.slice(from), hour - from, startMs + from * 3600e3, getLang() === 'he')}</div>
    <div class="btns">
      <button class="${isSavedStream(p.sid) ? 'primary' : 'secondary'}" id="card-save">${isSavedStream(p.sid) ? '★ ' + t('isSaved') : '☆ ' + t('save')}</button>
      <button class="secondary" id="card-follow">🔔 ${following ? t('unfollow') : t('follow')}</button>
      <button class="secondary" id="card-share">${t('share')}</button>
    </div>`;
  card.hidden = false;
  card.querySelector('.close')!.addEventListener('click', closeCards);
  $('card-follow').addEventListener('click', () => toggleFollow(p.sid));
  $('card-save').addEventListener('click', () => { toggleStream(p.sid); renderCard(); track('save-stream'); });
  $('card-share').addEventListener('click', () => {
    const url = `${location.origin}${location.pathname}?stream=${p.sid}`;
    if (navigator.share) navigator.share({ title: streamName(p), url }).catch(() => {});
    else navigator.clipboard?.writeText(url);
  });
}

function select(sid: string | null, fly = false) {
  if (sid && sid !== selected) {
    const f = streams.features.find((x) => x.properties.sid === sid);
    track('stream-open', { name: f?.properties.he ?? sid });
  }
  selected = sid;
  if (sid) { selectedPoint = null; draftPoint = null; riskListOpen = false; }
  const url = new URL(location.href);
  if (sid) url.searchParams.set('stream', sid); else url.searchParams.delete('stream');
  history.replaceState(null, '', url);
  (map.getSource('streams') as GeoJSONSource | undefined)?.setData(styledData());
  renderCard();
  showBasin(sid);
  if (sid && fly) {
    const f = streams.features.find((x) => x.properties.sid === sid);
    if (f) {
      const b = new maplibregl.LngLatBounds();
      f.geometry.coordinates.flat().forEach((c) => b.extend(c as [number, number]));
      map.fitBounds(b, { padding: mapPadding(), maxZoom: 12 });
    }
  }
}

/** Drainage basin of the selected stream, drawn under the streams. */
const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
async function showBasin(sid: string | null) {
  const src = () => map.getSource('basin') as GeoJSONSource | undefined;
  src()?.setData(EMPTY);
  if (!sid || !fc.streams[sid]?.area) return;
  try {
    const b: { outlet: [number, number]; rects: number[][] } = await fetch(`${BASE}data/basins/${sid}.json?v=${streamsVer}`).then((r) => r.json());
    if (selected !== sid) return;
    const polys = b.rects.map(([x0, y0, x1, y1]) => [[[x0 / 100, y0 / 100], [x1 / 100, y0 / 100], [x1 / 100, y1 / 100], [x0 / 100, y1 / 100], [x0 / 100, y0 / 100]]]);
    src()?.setData({ type: 'FeatureCollection', features: [
      { type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon', coordinates: polys } },
      { type: 'Feature', properties: { outlet: 1 }, geometry: { type: 'Point', coordinates: b.outlet } },
    ] });
  } catch { /* basin is optional */ }
}

function mapPadding() {
  const rtl = getLang() === 'he';
  return isMobile()
    ? { top: 120, bottom: window.innerHeight * 0.5 + 20, left: 30, right: 30 }
    : { top: 130, bottom: 100, left: rtl ? 440 : 40, right: rtl ? 40 : 440 };
}

function closeCards() {
  selectedPoint = null; draftPoint = null; riskListOpen = false;
  if (selected) select(null); else $('card').hidden = true;
  (map.getSource('points') as GeoJSONSource | undefined)?.setData(pointsData());
}

// ---------- saved points ----------
function pointsData(): GeoJSON.FeatureCollection {
  const pts: (SavedPoint | { id: string; name: string; lat: number; lon: number })[] = [...getSaved().points];
  if (draftPoint) pts.push({ id: '_draft', name: '', ...draftPoint });
  return { type: 'FeatureCollection', features: pts.map((p) => ({ type: 'Feature', properties: { id: p.id, name: p.name }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } })) };
}
function refreshPoints() { (map.getSource('points') as GeoJSONSource | undefined)?.setData(pointsData()); }

function nearbyStreams(lat: number, lon: number) {
  return streams.features
    .map((f) => ({ p: f.properties, d: distanceKm(lat, lon, f.geometry.coordinates) }))
    .filter((x) => x.d <= 10)
    .sort((a, b) => maxLevel(b.p.sid) - maxLevel(a.p.sid) || a.d - b.d)
    .slice(0, 12);
}

function nearbyHtml(lat: number, lon: number) {
  const list = nearbyStreams(lat, lon);
  if (!list.length) return `<p class="small">${t('noNearby')}</p>`;
  return `<div class="chart-title">${t('nearby')}</div><ul class="nearby">` + list.map((x) => {
    const now = levelAt(x.p.sid, hour), mx = maxLevel(x.p.sid);
    return `<li><button data-sid="${x.p.sid}"><i class="dot l${mx}"></i><span class="nm">${streamName(x.p)}</span>
      <span class="small">${x.d.toFixed(1)} ${t('km')}</span>
      <span class="badge l${now}">${t(`level${now}` as Key)}</span></button></li>`;
  }).join('') + '</ul>';
}

function bindNearby(card: HTMLElement) {
  card.querySelectorAll<HTMLButtonElement>('.nearby button').forEach((b) => b.addEventListener('click', () => select(b.dataset.sid!, true)));
}

function selectPoint(id: string) {
  if (selected) select(null);
  selectedPoint = id; draftPoint = null; riskListOpen = false;
  refreshPoints();
  renderPointCard();
  const p = getSaved().points.find((x) => x.id === id);
  if (p) map.easeTo({ center: [p.lon, p.lat], zoom: Math.max(map.getZoom(), 10), padding: mapPadding() });
}

function renderPointCard() {
  const p = getSaved().points.find((x) => x.id === selectedPoint);
  const card = $('card');
  if (!p) { card.hidden = true; return; }
  card.innerHTML = `
    <button class="close" aria-label="${t('close')}">×</button>
    <h2>📍 ${escapeHtml(p.name)}</h2>
    <div class="meta">${t('myPoint')} · ${fmtTime(new Date(Date.parse(fc.start) + hour * 3600e3))}</div>
    ${nearbyHtml(p.lat, p.lon)}
    <div class="btns"><button class="secondary" id="pt-del">${t('del')}</button></div>`;
  card.hidden = false;
  card.querySelector('.close')!.addEventListener('click', closeCards);
  $('pt-del').addEventListener('click', () => { removePoint(p.id); closeCards(); });
  bindNearby(card);
}

function openDraft(lat: number, lon: number) {
  if (selected) select(null);
  riskListOpen = false;
  selectedPoint = null; draftPoint = { lat, lon };
  refreshPoints();
  const card = $('card');
  card.innerHTML = `
    <button class="close" aria-label="${t('close')}">×</button>
    <h2>📍 ${t('newPoint')}</h2>
    <form id="pt-form" class="pt-form">
      <input id="pt-name" maxlength="60" required placeholder="${t('pointName')}" />
      <button class="primary">${t('save')}</button>
    </form>
    ${nearbyHtml(lat, lon)}`;
  card.hidden = false;
  card.querySelector('.close')!.addEventListener('click', closeCards);
  $('pt-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = ($('pt-name') as HTMLInputElement).value.trim();
    if (!name) return;
    const pt = addPoint(name, lat, lon);
    draftPoint = null;
    selectPoint(pt.id);
  });
  bindNearby(card);
  map.easeTo({ center: [lon, lat], padding: mapPadding() });
  if (!isMobile()) ($('pt-name') as HTMLInputElement).focus();
}

function openSaved() {
  const s = getSaved();
  const items: string[] = [];
  for (const sid of s.streams) {
    const f = streams.features.find((x) => x.properties.sid === sid);
    if (f) items.push(`<li><button data-sid="${sid}"><i class="dot l${maxLevel(sid)}"></i>${streamName(f.properties)}</button></li>`);
  }
  for (const p of s.points) {
    const mx = Math.max(0, ...nearbyStreams(p.lat, p.lon).map((x) => maxLevel(x.p.sid)));
    items.push(`<li><button data-pt="${p.id}"><i class="dot l${mx}"></i>📍 ${escapeHtml(p.name)}</button></li>`);
  }
  const list = $('saved-list');
  list.innerHTML = items.length ? items.join('') : `<li class="small">${t('noSaved')}</li>`;
  const dlg = $('dlg-saved') as HTMLDialogElement;
  list.querySelectorAll<HTMLButtonElement>('button').forEach((b) => b.addEventListener('click', () => {
    dlg.close();
    if (b.dataset.sid) select(b.dataset.sid, true); else selectPoint(b.dataset.pt!);
  }));
  dlg.showModal();
}
$('btn-saved').addEventListener('click', openSaved);
$('risks').addEventListener('click', () => {
  if (riskListOpen) { closeCards(); return; }
  if (selected) select(null);
  selectedPoint = null; draftPoint = null; refreshPoints();
  riskListOpen = true; renderRiskSheet();
  track('risk-list');
});
$('saved-add').addEventListener('click', () => {
  ($('dlg-saved') as HTMLDialogElement).close();
  closeCards();
  addMode = true;
  toast(t('tapMap'), () => { addMode = false; });
});

let toastCancel: (() => void) | null = null;
function toast(msg: string | null, onCancel?: () => void) {
  const el = $('toast');
  if (!msg) { el.hidden = true; toastCancel = null; return; }
  toastCancel = onCancel || null;
  el.innerHTML = `<span>${msg}</span> <button>${t('cancel')}</button>`;
  el.querySelector('button')!.addEventListener('click', () => { toastCancel?.(); toast(null); });
  el.hidden = false;
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

// ---------- search ----------
const searchEl = $('search') as HTMLInputElement;
const resultsEl = $('search-results');
function runSearch() {
  const q = norm(searchEl.value);
  if (!q) { resultsEl.hidden = true; return; }
  const hits: string[] = [];
  for (const p of getSaved().points) if (norm(p.name).includes(q)) hits.push(`<li><button data-pt="${p.id}">📍 ${escapeHtml(p.name)}</button></li>`);
  const st = streams.features
    .filter((f) => norm(f.properties.he).includes(q) || norm(f.properties.en || '').includes(q))
    .sort((a, b) => Number(norm(b.properties.he).startsWith(q)) - Number(norm(a.properties.he).startsWith(q)) || maxLevel(b.properties.sid) - maxLevel(a.properties.sid) || b.properties.km - a.properties.km)
    .slice(0, 8);
  for (const f of st) hits.push(`<li><button data-sid="${f.properties.sid}"><i class="dot l${maxLevel(f.properties.sid)}"></i>${streamName(f.properties)} <span class="small">${f.properties.km} ${t('km')}</span></button></li>`);
  resultsEl.innerHTML = hits.length ? hits.join('') : `<li class="small none">${t('noResults')}</li>`;
  resultsEl.hidden = false;
  resultsEl.querySelectorAll<HTMLButtonElement>('button').forEach((b) => b.addEventListener('click', () => pick(b)));
}
function pick(b: HTMLButtonElement) {
  searchEl.value = ''; resultsEl.hidden = true; searchEl.blur();
  if (b.dataset.sid) select(b.dataset.sid, true); else selectPoint(b.dataset.pt!);
}
searchEl.addEventListener('input', runSearch);
searchEl.addEventListener('focus', runSearch);
searchEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { const b = resultsEl.querySelector<HTMLButtonElement>('button'); if (b) pick(b); }
  if (e.key === 'Escape') { resultsEl.hidden = true; searchEl.blur(); }
});
document.addEventListener('click', (e) => { if (!(e.target as HTMLElement).closest('.search')) resultsEl.hidden = true; });

// ---------- satellite basemap (EOX Sentinel-2 cloudless, free for non-commercial use) ----------
let satellite = localStorage.getItem('basemap') === 'sat';
function addSatellite() {
  if (map.getSource('sat')) return;
  map.addSource('sat', {
    type: 'raster', tileSize: 256, maxzoom: 15,
    tiles: ['https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/{z}/{y}/{x}.jpg'],
    attribution: '<a href="https://cloudless.eox.at" target="_blank">EOxCloudless 2024</a> by <a href="https://eox.at" target="_blank">EOX IT Services GmbH</a> (Contains modified Copernicus Sentinel data 2024)',
  });
  // Keep imagery under every data layer (rain, radar, streams).
  const below = ['rainfc', 'radar', 'streams-sel'].find((id) => map.getLayer(id));
  map.addLayer({ id: 'sat', type: 'raster', source: 'sat', layout: { visibility: 'none' } }, below);
}
function applyBasemap() {
  addSatellite();
  map.setLayoutProperty('sat', 'visibility', satellite ? 'visible' : 'none');
  if (map.getLayer('hillshade')) map.setLayoutProperty('hillshade', 'visibility', satellite ? 'none' : 'visible');
  map.setPaintProperty('streams-label', 'text-color', satellite ? '#ffffff' : '#0f3d5e');
  map.setPaintProperty('streams-label', 'text-halo-color', satellite ? '#000000' : '#ffffff');
  const btn = $('btn-basemap');
  // The button previews the *other* basemap, like most map apps.
  btn.className = `basemap-btn ${satellite ? 'to-map' : 'to-sat'}`;
  btn.innerHTML = `<span>${satellite ? t('mapView') : t('satView')}</span>`;
  btn.title = btn.textContent || '';
}
$('btn-basemap').addEventListener('click', () => {
  satellite = !satellite;
  localStorage.setItem('basemap', satellite ? 'sat' : 'map');
  applyBasemap();
  track('basemap', { to: satellite ? 'sat' : 'map' });
});

// ---------- install as app ----------
type BIPEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
let installEvent: BIPEvent | null = null;
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e as BIPEvent; maybeOfferInstall(); });
function maybeOfferInstall() {
  if (isStandalone() || localStorage.getItem('installDismissed')) return;
  if (!installEvent && !isIos()) return;
  if (($('dlg-info') as HTMLDialogElement).open || !$('update').hidden) return; // one prompt at a time
  showInstall();
}
function showInstall() {
  const el = $('install');
  $('install-text').textContent = installEvent ? t('installText') : t('installIos');
  $('install-go').hidden = !installEvent;
  el.hidden = false;
}
$('install-go').addEventListener('click', async () => {
  if (!installEvent) return;
  track('install-prompt');
  await installEvent.prompt();
  installEvent = null;
  $('install').hidden = true;
});
$('install-close').addEventListener('click', () => { $('install').hidden = true; localStorage.setItem('installDismissed', '1'); });
$('menu-install').addEventListener('click', () => { ($('dlg-info') as HTMLDialogElement).close(); if (isStandalone()) return; showInstall(); });
$('dlg-info').addEventListener('close', () => setTimeout(maybeOfferInstall, 800));

// ---------- new version notice ----------
interface Release { version: string; date: string; he: string[]; en: string[] }
const APP_VERSION = __APP_VERSION__;
/** Version line in the info screen; a dot on ⓘ and an update button when outdated. */
function renderVersion(latest?: string) {
  const outdated = !!latest && latest !== APP_VERSION;
  const el = $('version');
  el.className = `version ${outdated ? 'old' : 'ok'}`;
  el.innerHTML = outdated
    ? `${t('version')} ${APP_VERSION} · <strong>${t('versionOld').replace('{v}', latest!)}</strong> <button class="primary" id="ver-update">${t('updateNow')}</button>`
    : `${t('version')} ${APP_VERSION}${latest ? ` · ${t('versionOk')} ✓` : ''}`;
  $('btn-info').classList.toggle('has-dot', outdated);
  if (outdated) $('ver-update').addEventListener('click', () => { track('update-click'); doUpdate(); });
}
async function doUpdate() {
  const reg = await navigator.serviceWorker?.getRegistration();
  await reg?.update().catch(() => {});
  location.reload();
}

async function checkVersion() {
  try {
    const rel: Release[] = await fetch(`${BASE}changelog.json?t=${Date.now()}`, { cache: 'no-store' }).then((r) => r.json());
    const latest = rel[0];
    renderVersion(latest?.version);
    if (latest && latest.version !== APP_VERSION) {
      showUpdate(t('newVersion').replace('{v}', latest.version), (getLang() === 'he' ? latest.he : latest.en), true);
    }
  } catch { /* offline */ }
}
function showUpdate(title: string, notes: string[], needsReload: boolean) {
  const el = $('update');
  el.innerHTML = `<div><strong>${title}</strong><ul>${notes.map((n) => `<li>${escapeHtml(n)}</li>`).join('')}</ul></div>
    <div class="row">${needsReload ? `<button class="primary" id="upd-go">${t('updateNow')}</button>` : ''}<button class="secondary" id="upd-close">${needsReload ? t('later') : t('understood')}</button></div>`;
  el.hidden = false;
  $('upd-close').addEventListener('click', () => { el.hidden = true; setTimeout(maybeOfferInstall, 600); });
  $('install').hidden = true;
  if (needsReload) $('upd-go').addEventListener('click', () => { track('update-click'); doUpdate(); });
}
async function whatsNewAfterUpdate() {
  const seen = localStorage.getItem('seenVersion');
  localStorage.setItem('seenVersion', APP_VERSION);
  if (!seen || seen === APP_VERSION) return;
  try {
    const rel: Release[] = await fetch(`${BASE}changelog.json`).then((r) => r.json());
    const cur = rel.find((r) => r.version === APP_VERSION);
    if (cur) showUpdate(t('whatsNew').replace('{v}', cur.version), getLang() === 'he' ? cur.he : cur.en, false);
  } catch { /* ignore */ }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkVersion(); });
setInterval(checkVersion, 30 * 60e3);

// ---------- feedback ----------
const FEEDBACK_API = import.meta.env.VITE_PUSH_API as string | undefined;
$('menu-feedback').addEventListener('click', () => {
  ($('dlg-info') as HTMLDialogElement).close();
  $('fb-status').textContent = '';
  ($('dlg-feedback') as HTMLDialogElement).showModal();
});
$('fb-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = ($('fb-text') as HTMLTextAreaElement).value.trim();
  const contact = ($('fb-contact') as HTMLInputElement).value.trim();
  if (!text) return;
  const status = $('fb-status');
  if (!FEEDBACK_API) {
    // Not configured yet: fall back to a GitHub issue draft.
    const url = `https://github.com/harelrynar/flood-forecast-israel/issues/new?title=${encodeURIComponent('משוב: ' + text.slice(0, 50))}&body=${encodeURIComponent(text + (contact ? `\n\n${contact}` : '') + `\n\nversion ${APP_VERSION}`)}`;
    window.open(url, '_blank', 'noopener');
    return;
  }
  status.textContent = '…';
  try {
    const r = await fetch(`${FEEDBACK_API}/feedback`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, contact, lang: getLang(), version: APP_VERSION, stream: selected, ua: navigator.userAgent.slice(0, 200) }),
    });
    if (!r.ok) throw new Error(String(r.status));
    status.textContent = t('fbThanks');
    ($('fb-text') as HTMLTextAreaElement).value = '';
    setTimeout(() => ($('dlg-feedback') as HTMLDialogElement).close(), 1500);
  } catch { status.textContent = t('fbError'); }
});

// ---------- radar (RainViewer, latest frame) ----------
let radarTime: string | null = null;
async function addRadar() {
  try {
    const meta = await fetch(`https://api.rainviewer.com/public/weather-maps.json?t=${Date.now()}`).then((r) => r.json());
    const frame = meta.radar?.past?.at(-1);
    if (!frame) return;
    if (map.getLayer('radar')) map.removeLayer('radar');
    if (map.getSource('radar')) map.removeSource('radar');
    map.addSource('radar', { type: 'raster', tiles: [`${meta.host}${frame.path}/256/{z}/{x}/{y}/2/1_1.png`], tileSize: 256, maxzoom: 7,
      attribution: '<a href="https://www.rainviewer.com/" target="_blank">RainViewer</a>' });
    map.addLayer({ id: 'radar', type: 'raster', source: 'radar', paint: { 'raster-opacity': 0.6 } }, 'streams-sel');
    radarTime = new Date(frame.time * 1000).toISOString();
  } catch {
    // Radar is optional; try again shortly (mobile networks drop requests).
    setTimeout(() => { if (!map.getLayer('radar')) addRadar(); }, 30000);
  }
  updateRain();
}
function setRadarVisibility() { updateRain(); }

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

function renderMeta() {
  const banner = $('banner');
  banner.hidden = true;
  if (fc.unavailable) { banner.textContent = `⚠ ${t('unavailable')}`; banner.hidden = false; }
  else if (fc.demo) { banner.textContent = `⚠ ${t('demo')}`; banner.hidden = false; }
  else if (fc.stale || Date.now() - Date.parse(fc.generated) > 3 * 3600e3) { banner.textContent = `⚠ ${t('stale')}`; banner.hidden = false; }
  document.body.classList.toggle('has-banner', !banner.hidden);
  $('updated').textContent = `${t('updated')}: ${fmtTime(new Date(fc.generated))}`;
  const se = reports.season, judged = se ? se.hit + se.partial + se.miss : 0;
  $('verification').textContent = !se ? '' : judged
    ? t('verification').replace('{n}', String(judged)).replace('{hit}', String(se.hit)).replace('{partial}', String(se.partial)).replace('{miss}', String(se.miss))
    : t('verificationNone');
}

// ---------- boot ----------
const dataReady = loadData();
let booted = false;
/** Hebrew/English labels and hillshade on top of the vector basemap. */
function localizeBasemap() {
  if (!map.getLayer('label_city') || map.getSource('dem')) return;
  const local = getLang() === 'he'
    ? ['coalesce', ['get', 'name:he'], ['get', 'name']]
    : ['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ['get', 'name']];
  // Hidden labels (by English name), as asked by the app owner.
  const HIDE = ['Palestinian Territories', 'Palestinian Territory', 'State of Palestine', 'Palestine'];
  const name = ['case', ['in', ['coalesce', ['get', 'name:en'], ''], ['literal', HIDE]], '', local];
  for (const l of map.getStyle().layers) {
    if (l.type !== 'symbol' || l.source !== 'openmaptiles') continue;
    const tf = JSON.stringify(map.getLayoutProperty(l.id, 'text-field') ?? '');
    if (tf.includes('name')) map.setLayoutProperty(l.id, 'text-field', name as maplibregl.ExpressionSpecification);
  }
  map.addSource('dem', { type: 'raster-dem', encoding: 'terrarium', tileSize: 256, maxzoom: 12,
    tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
    attribution: 'Terrain: <a href="https://registry.opendata.aws/terrain-tiles/" target="_blank" rel="noopener">Mapzen/AWS</a>' });
  const before = map.getStyle().layers.find((l) => /^(tunnel|road|bridge|highway|building|aeroway)/.test(l.id))?.id;
  map.addLayer({ id: 'hillshade', type: 'hillshade', source: 'dem',
    paint: { 'hillshade-exaggeration': 0.45, 'hillshade-shadow-color': '#5a5045', 'hillshade-highlight-color': '#ffffff', 'hillshade-accent-color': '#6b5d4f' } }, before);
}

map.on('style.load', async () => {
  localizeBasemap();
  if (booted && map.getSource('streams')) return;
  booted = true;
  await dataReady;
  if (map.getSource('streams')) return; // style.load can fire twice while data loads
  addLayers();
  addRainForecast();
  ($('slider') as HTMLInputElement).value = String(hour);
  renderMeta(); renderStrip(); renderRisks(); refresh(); renderUpdated();
  if (selected) select(selected, true);
  addRadar().then(applyBasemap);
});
initAnalytics();
renderVersion();
whatsNewAfterUpdate();
checkVersion();
if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register(`${BASE}sw.js`);
// ---------- refresh ----------
async function reloadAll(force: boolean) {
  const btn = $('btn-refresh');
  btn.classList.add('spin');
  try {
    await loadData(force);
    ($('slider') as HTMLInputElement).value = String(hour);
    renderMeta(); renderStrip(); renderRisks(); refresh();
    await addRadar();
    if (riskListOpen) renderRiskSheet();
  } catch { /* offline: keep what we have */ }
  btn.classList.remove('spin');
  renderUpdated();
}
function renderUpdated() {
  if (!fc) return;
  const mins = Math.max(0, Math.round((Date.now() - Date.parse(fc.generated)) / 60000));
  const el = $('updated-ago');
  el.textContent = mins < 1 ? t('updatedNow') : mins < 60 ? t('updatedMin').replace('{n}', String(mins)) : t('updatedHr').replace('{n}', String(Math.round(mins / 60)));
  el.classList.toggle('late', mins > 45);
}
$('btn-refresh').addEventListener('click', () => { reloadAll(true); track('refresh'); });
setInterval(renderUpdated, 60e3);
document.addEventListener('visibilitychange', () => { if (!document.hidden && fc && Date.now() - Date.parse(fc.generated) > 20 * 60e3) reloadAll(false); });
// Reload data every 15 minutes while open.
setInterval(() => reloadAll(false), 15 * 60e3);
