// Engine aplikace: Leaflet mapa, Web Worker, 3D, přehrávač a veškeré výpočty v hlavním vlákně.
// Neobsahuje žádné formuláře – parametry čte ze store (P()), výsledky pro rozhraní zapisuje
// do store a React komponenty (src/web/ui) je vykreslují. Akce volá rozhraní přes `engine.*`.
import L from 'leaflet';
import { toJtsk, toWgs } from '../core/crs.js';
import { Grid } from '../core/grid.js';
import { atLevel } from '../core/reservoir.js';
import { modelArea } from '../core/damBreak.js';
import { breachBottom, breachOpen } from '../core/breach.js';
import { terrainBreach } from '../core/breachTerrain.js';
import { stationing, samplePolyline } from '../core/rasterize.js';
import { usualFailure } from '../core/damBody.js';
import { damParts, damOutline, damMesh } from '../core/damShape.js';
import { queryLayer } from '../data/cuzkVector.js';
import { floodedBuildings, estimatePeople, areaByMunicipality, summarizeBuildings } from '../core/impacts.js';
import { buildingUse, roadType } from '../core/codeLists.js';
import { hazardClass, floodIntensityEnvelope, HAZARD_CLASSES, seriesAt, describeSeries } from '../core/hazard.js';
import { ArrowLayer, speedColor } from './arrows.js';
import { createLineTracker, addLines, lineStates, cutSegments, byRoad, floodedLines, lineName, CUT_DEPTH } from '../core/lineTracker.js';
import { tiedCrest, heightOption, heightOptions } from '../core/damHeights.js';
import { createTracker, addFeatures, refreshTracker, depthsAt, trackerSummary, affectedList, objectType } from '../core/buildingTracker.js';
import { loadStations, loadClimate, watershedAt, siteArea, isLocalStream, loadDaily, dailyAvailable } from '../data/hydro.js';
import { cacheStats, clearTileCache } from '../data/tileCache.js';
import { usableStations, flowCharacteristics, MAX_AREA_RATIO, mzp, waterBalance, monthly, fillingStatistics, distKm } from '../core/inflow.js';
import { climateAt, TYPICAL } from '../core/climate.js';
import { renderGrid, canvasUrl, depthColor, timeColor, gridPixelMap, CanvasOverlay } from './overlay.js';
import { DemProvider } from '../data/demProvider.js';
import { profilePoints, analyzeDamProfile } from '../core/damProfile.js';
import { findDamSegment, tributarySummary, downstreamOf, stationsOn, nearestSegment, flowAcross, inflowAt, streamName } from '../core/riverNet.js';
import { loadNet, loadMainRivers, geomsInBBox, geomsOf } from '../data/riverData.js';
import { STRENGTH, strengthClass, strengthRange, groupByStrength } from './streams.js';
import { refineFlood, fineBed, shorelines, waterMesh, shoreBand, damSide } from '../core/shoreline.js';
import { waveMap, waveSurface, waveBuffers } from '../core/waveSurface.js';
import { store, P, setStatus, setParam, DEFAULT_PARAMS, LIMITS, validParam, applyLang, probeHint } from './store.js';
import { t as tr, say, num, fail } from '../core/i18n.js';

export const fmt = (v, d = 0) => (v == null || !isFinite(v) ? '–' : num(v, d));
/** Doba v sekundách čitelně: 40 s, 12 min, 2 h 05 min. */
export const fmtDur = (t) => {
  if (t == null || !isFinite(t)) return '–';
  if (t < 60) return `${Math.round(t)} s`;
  const m = Math.round(t / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
};
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const status = setStatus; // text jako funkce () => tr(…): po přepnutí jazyka se přeloží i poslední hlášení
const set = store.set;

let map, layerCtl, worker, damLayer, hoverMk, riversLayer, riverRenderer, tribRenderer, shoreRenderer;
const dem = new DemProvider({ maxTilesInMemory: 40 });
const S = { pts: [], drawing: false, res: null, level: null, overlay: null, buildings: null, spillMarker: null, dambreak: null, probes: [], runId: 0 };

// ================================================================ inicializace mapy
/** Přepínač vrstev s popisky v aktuálním jazyce (při změně jazyka se sestaví znovu). */
function buildLayerControl() {
  const { base, hillshade, waterWms, contourWms } = S.mapLayers;
  if (layerCtl) map.removeControl(layerCtl);
  layerCtl = L.control.layers({
    [tr('ČÚZK – Základní topografická mapa', 'ČÚZK – Base topographic map')]: base.ztm,
    [tr('ČÚZK – Ortofoto', 'ČÚZK – Orthophoto')]: base.orto,
    OpenStreetMap: base.osm,
    [tr('Prázdná mapa (vyniknou toky)', 'Blank map (streams stand out)')]: base.blank,
  }, {
    [tr('Stínovaný reliéf DMR 5G', 'Hillshade DMR 5G')]: hillshade,
    [tr('Vodní toky podle průtoku (DIBAVOD)', 'Streams by flow (DIBAVOD)')]: riversLayer,
    [tr('Vodní síť ZABAGED – služba ČÚZK (od 11)', 'Water network ZABAGED – ČÚZK service (from 11)')]: waterWms,
    [tr('Vrstevnice ZABAGED 1 m (od 16)', 'Contours ZABAGED 1 m (from 16)')]: contourWms,
    ...(S.tribLayer ? { [tr('Přítoky v povodí nádrže (DIBAVOD)', 'Tributaries in the reservoir basin (DIBAVOD)')]: S.tribLayer } : {}),
  }, { position: 'topleft' }).addTo(map);
  // popisky, které Leaflet vyrábí sám a umí je jen anglicky
  const label = (el, text) => { el.title = text; el.setAttribute('aria-label', text); };
  label(map.zoomControl._zoomInButton, tr('Přiblížit', 'Zoom in'));
  label(map.zoomControl._zoomOutButton, tr('Oddálit', 'Zoom out'));
  label(layerCtl._layersLink, tr('Vrstvy mapy', 'Map layers'));
  const at = map.attributionControl, osm = base.osm, credit = tr('© přispěvatelé OpenStreetMap', '© OpenStreetMap contributors');
  at.setPrefix(`<a href="https://leafletjs.com" title="${tr('Knihovna pro interaktivní mapy', 'A library for interactive maps')}">Leaflet</a>`);
  at.removeAttribution(osm.options.attribution);
  osm.options.attribution = credit;
  if (map.hasLayer(osm)) at.addAttribution(credit);
}
function initMap(el) {
  map = L.map(el, { zoomControl: true }).setView([49.8, 15.5], 8);
  const cuzk = (svc) => `https://ags.cuzk.gov.cz/arcgis1/rest/services/${svc}/MapServer/tile/{z}/{y}/{x}`;
  const base = {
    ztm: L.tileLayer(cuzk('ZTM_WM'), { maxZoom: 19, attribution: '© ČÚZK' }),
    orto: L.tileLayer(cuzk('ORTOFOTO_WM'), { maxZoom: 20, attribution: '© ČÚZK' }),
    osm: L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '' }), // doplní buildLayerControl podle jazyka
    blank: L.layerGroup(),
  };
  base.ztm.addTo(map);
  const hillshade = L.tileLayer.wms('https://ags.cuzk.gov.cz/arcgis2/services/dmr5g/ImageServer/WMSServer', {
    layers: 'dmr5g:GrayscaleHillshade', format: 'image/png', transparent: true, opacity: 0.35, attribution: '© ČÚZK DMR 5G',
  });
  const waterWms = L.tileLayer.wms('https://ags.cuzk.gov.cz/arcgis/services/ZABAGED_POLOHOPIS/MapServer/WMSServer', {
    layers: '12,50', format: 'image/png', transparent: true, version: '1.3.0', attribution: '© ČÚZK ZABAGED', minZoom: 11,
  });
  const contourWms = L.tileLayer.wms('https://ags.cuzk.gov.cz/arcgis/services/ZABAGED_VRSTEVNICE/MapServer/WMSServer', {
    layers: '0', format: 'image/png', transparent: true, version: '1.3.0', attribution: '© ČÚZK ZABAGED', minZoom: 16, maxZoom: 20,
  });
  riversLayer = L.layerGroup(null, { attribution: 'DIBAVOD © VÚV TGM' });
  S.mapLayers = { base, hillshade, waterWms, contourWms };
  buildLayerControl();
  map.createPane('dam').style.zIndex = 410; // nad hloubkou vody
  map.createPane('trib').style.zIndex = 380;
  map.createPane('rivers').style.zIndex = 370;
  L.control.scale({ imperial: false, position: 'bottomright' }).addTo(map);
  riverRenderer = L.canvas({ padding: 0.3, tolerance: 4, pane: 'rivers' });
  tribRenderer = L.canvas({ padding: 0.3, tolerance: 4, pane: 'trib' });
  shoreRenderer = L.canvas({ padding: 0.3 });
  damLayer = L.layerGroup().addTo(map);
  hoverMk = L.circleMarker([0, 0], { radius: 6, color: '#111', weight: 2, fillColor: '#fff', fillOpacity: 1, interactive: false });

  map.on('moveend', drawRivers);
  riversLayer.on('add', drawRivers);
  map.on('layeradd layerremove', (e) => { if (e.layer === riversLayer || e.layer === S.tribLayer) publishStreams(); });
  map.on('baselayerchange', (e) => {
    const blank = e.layer === base.blank;
    el.classList.toggle('blank-map', blank);
    // prázdná mapa bez toků nic neukáže; až po obsluze kliknutí, jinak by přepínač vrstev toky nezaškrtl
    if (blank) setTimeout(() => riversLayer.addTo(map));
  });
  map.on('click', onMapClick);
  map.on('dblclick', () => finishDrawing());
  map.on('mousemove', onMapMove);
  document.addEventListener('keydown', onKey);
}

// ================================================================ vodní toky DIBAVOD (místní data)
const RV = { seq: 0, ll: new Map() };
/** Nejslabší třída toků (STRENGTH), která se při daném přiblížení kreslí; pod 10 jen hlavní řeky. */
const riverMinClass = (z) => (z >= 13 ? 0 : z >= 12 ? 1 : z >= 11 ? 2 : z >= 10 ? 3 : z >= 8 ? 4 : 5);
const latLngs = (pts) => pts.map(([x, y]) => toWgs(x, y).reverse());
/** Čáry úseku ve WGS84; převod je pomalý, proto si je mapa pamatuje. */
function reachLine(sg, coords) {
  let ll = RV.ll.get(sg);
  if (!ll) RV.ll.set(sg, (ll = latLngs(coords)));
  return ll;
}
async function drawRivers() {
  if (!map.hasLayer(riversLayer)) return;
  const seq = ++RV.seq, z = map.getZoom(), min = riverMinClass(z);
  let groups, net;
  try {
    if (z < 10) {
      if (RV.shown === min) return;
      const { q, t, c, names } = await loadMainRivers();
      RV.main ??= c.map(latLngs);
      groups = RV.main.map((ll, i) => ({ name: names[t[i]], k: strengthClass(q[i]), lines: [ll] })).filter((g) => g.k >= min).sort((a, b) => a.k - b.k);
    } else {
      let geoms;
      [net, geoms] = await Promise.all([loadNet(), geomsInBBox(viewBBox5514(Infinity))]);
      if (seq !== RV.seq) return;
      if (RV.ll.size > 150000) RV.ll.clear();
      groups = groupByStrength(net, geoms, min).map((g) => ({ name: net.tokName[g.tok], k: g.k, lines: g.lines.map((p, i) => reachLine(g.segs[i], p)) }));
    }
  } catch (e) { status(() => tr('Vodní toky DIBAVOD nejsou k dispozici: ', 'DIBAVOD streams are not available: ') + e.message, 'error'); return; }
  if (seq !== RV.seq) return;
  RV.shown = z < 10 ? min : null;
  riversLayer.clearLayers();
  for (const g of groups) {
    L.polyline(g.lines, { renderer: riverRenderer, color: STRENGTH[g.k][1], weight: STRENGTH[g.k][2] * (z < 10 ? 0.6 : 1), opacity: 1 })
      .bindTooltip(() => streamTip(g.name, g.k), { sticky: true }).addTo(riversLayer);
  }
}
const streamTip = (name, k) => `<b>${esc(streamName(name))}</b><br>${tr('průměrný průtok', 'mean flow')} ${strengthRange(k)}`;
/** Legenda toků a tlačítko podle toho, co je v mapě; vlastní povodí nádrže vynikne nad ostatními toky. */
function publishStreams() {
  const trib = !!S.tribLayer && map.hasLayer(S.tribLayer), rivers = map.hasLayer(riversLayer);
  map.getPane('rivers').style.opacity = trib ? 0.45 : 1;
  set({ streams: { map: trib || rivers, rivers } });
}
function toggleRivers() { if (map.hasLayer(riversLayer)) map.removeLayer(riversLayer); else riversLayer.addTo(map); }

/** Obálka výřezu mapy v EPSG:5514 (nejvýš max metrů na stranu). */
function viewBBox5514(max = 30000) {
  const b = map.getBounds();
  const pts = [b.getSouthWest(), b.getNorthEast(), b.getNorthWest(), b.getSouthEast()].map((p) => toJtsk(p.lng, p.lat));
  let x0 = Math.min(...pts.map((p) => p[0])), x1 = Math.max(...pts.map((p) => p[0]));
  let y0 = Math.min(...pts.map((p) => p[1])), y1 = Math.max(...pts.map((p) => p[1]));
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  if (x1 - x0 > max) { x0 = cx - max / 2; x1 = cx + max / 2; }
  if (y1 - y0 > max) { y0 = cy - max / 2; y1 = cy + max / 2; }
  return [x0, y0, x1, y1];
}

// ================================================================ kreslení hráze
// Vrstvy hráze jsou neinteraktivní a dvojklik se detekuje i ručně.
const NOINT = { interactive: false, bubblingMouseEvents: false };
function redrawDam(tmp) {
  damLayer.clearLayers();
  const pts = tmp ? [...S.pts, tmp] : S.pts;
  // spočtená klenba má vlastní osu (drawFootprint), z nakreslené zůstane jen tenká čára
  const thin = S.res?.dam.body?.type === 'arch' ? { weight: 2, dashArray: '5 6' } : { weight: 4 };
  const axis = pts.length > 1 ? L.polyline(pts, { color: '#c4312b', ...thin, ...NOINT }).addTo(damLayer) : null;
  if (tmp && S.pts.length) L.polyline([S.pts[S.pts.length - 1], tmp], { color: '#c4312b', weight: 2, dashArray: '4 4', ...NOINT }).addTo(damLayer);
  const movable = !S.drawing && !S.existing && pts.length > 1 && S.breakState !== 'running';
  S.pts.forEach((p, i) => {
    const mk = (movable ? axisHandle(p, i, axis) : L.circleMarker(p, { radius: 4, color: '#c4312b', fillOpacity: 1, ...NOINT })).addTo(damLayer);
    if (!S.existing && i > 0 && i < S.pts.length - 1) mk.bindTooltip(`${tr('lom', 'bend')} ${i}`, { permanent: true, direction: 'right', className: 'vertex-tip', offset: [6, 0] });
  });
  set({ nPts: S.pts.length, axis: axisKey(S.pts) });
  scheduleProfile(tmp);
}
const axisKey = (pts) => pts.map((p) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`).join(' ');
/** Bod nové hráze, který jde přetáhnout; profil se přepočítává už během tažení. */
function axisHandle(p, i, axis) {
  const icon = L.divIcon({ className: 'dam-handle', iconSize: [26, 26] });
  return L.marker(p, { icon, draggable: true, autoPan: true, keyboard: false, title: tr('Tažením bod posunete', 'Drag to move the point') })
    .on('drag', (e) => { S.pts[i] = e.target.getLatLng(); axis.setLatLngs(S.pts); scheduleProfile(); })
    .on('dragend', () => {
      redrawDam();
      updateUrl();
      status(() => tr('Osa hráze je posunutá.', 'The dam axis has been moved.'));
    });
}
/** Vrátí osu a nastavení, pro které je zátopa spočtená. */
function restoreDesign() {
  const { pts, params } = S.computed;
  S.pts = [...pts];
  if (P().damType !== params.damType) setParam('mode', usualFailure(params.damType));
  set((s) => ({ params: { ...s.params, ...params } }));
  redrawDam();
  updateUrl();
  status(() => tr('Hráz je zase taková, pro jakou platí výsledky.', 'The dam is again the one the results are for.'));
}
function startDrawing() {
  resetAll();
  S.drawing = true; S.pts = []; S.lastClick = null; S.existing = null;
  set({ drawing: true, tab: 'new' });
  map.doubleClickZoom.disable();
  map.getContainer().style.cursor = 'crosshair';
  status(() => tr('Kreslení hráze: klikejte napříč údolím, dvojklik nebo Enter ukončí.', 'Drawing the dam: click across the valley, double-click or Enter to finish.'), 'info');
  redrawDam();
}
function finishDrawing(cancel = false) {
  if (!S.drawing) return;
  S.drawing = false;
  while (S.pts.length > 1 && map.latLngToContainerPoint(S.pts.at(-1)).distanceTo(map.latLngToContainerPoint(S.pts.at(-2))) < 6) S.pts.pop();
  if (cancel || S.pts.length < 2) S.pts = [];
  set({ drawing: false });
  map.getContainer().style.cursor = S.probeMode ? 'help' : '';
  setTimeout(() => map.doubleClickZoom.enable(), 300);
  redrawDam();
  if (S.pts.length >= 2) status(() => tr('Hráz nakreslena – zkontrolujte profil a spočítejte zátopu.', 'Dam drawn – check the profile and compute the flood.'));
  else status(() => tr('Kreslení zrušeno.', 'Drawing cancelled.'));
}
function undoPoint() { if (S.drawing && S.pts.length) { S.pts.pop(); redrawDam(); } }
function onMapClick(e) {
  if (S.drawing) {
    const t = performance.now(), p = e.containerPoint;
    if (S.lastClick && t - S.lastClick.t < 450 && p.distanceTo(S.lastClick.p) < 8) { S.lastClick = null; finishDrawing(); return; }
    S.lastClick = { t, p };
    S.pts.push(e.latlng);
    redrawDam();
    return;
  }
  if (S.probeMode) addProbe(e.latlng);
}
let probePending = null;
function onMapMove(e) {
  if (S.drawing) { if (S.pts.length) redrawDam(e.latlng); return; }
  if (!probePending) requestAnimationFrame(() => { S.cursor = probePending; probePending = null; set({ probeHtml: probeAt(S.cursor).html }); });
  probePending = e.latlng;
}
function onKey(e) {
  const typing = e.target.closest?.('input,select,textarea');
  if (S.drawing && !typing) {
    if (e.key === 'Enter') finishDrawing();
    else if (e.key === 'Escape') finishDrawing(true);
    else if (e.key === 'Backspace') { undoPoint(); e.preventDefault(); }
    return;
  }
  if (e.code === 'Space' && store.get().player.visible && !/INPUT|SELECT|TEXTAREA|BUTTON/.test(document.activeElement?.tagName)) { e.preventDefault(); togglePlayback(); }
  if (e.key === 'Escape' && store.get().v3.open) close3D();
}
function clearDam() { finishDrawing(true); S.pts = []; redrawDam(); resetAll(); status(() => tr('Hráz smazána.', 'Dam deleted.')); }

// ================================================================ profil terénu pod osou
let profSeq = 0, profPending = null, profBusy = false;
function scheduleProfile(tmp) { profPending = { tmp }; if (!profBusy) runProfile(); }
async function runProfile() {
  profBusy = true;
  while (profPending) {
    const { tmp } = profPending; profPending = null;
    const ll = tmp ? [...S.pts, tmp] : S.pts;
    if (ll.length < 2 || S.existing) { if (store.get().profile) set({ profile: null }); continue; }
    const seq = ++profSeq;
    const line = ll.map((p) => toJtsk(p.lng, p.lat));
    const res = Math.max(2, +P().res);
    const prof = profilePoints(line, res, 800);
    try {
      const z = await dem.sampleAt(prof, res);
      if (seq !== profSeq) continue;
      prof.forEach((p, i) => { p.z = z[i]; });
      const an = analyzeDamProfile(line, prof, { damHeight: +P().height, freeboard: +P().freeboard, arch: P().damType === 'arch' });
      set({ profile: { prof, an, fixed: tmp ? an.vertices[S.pts.length - 1]?.s ?? null : null } });
    } catch (err) {
      set({ profile: { error: () => tr('Profil se nepodařilo načíst: ', 'Failed to load the profile: ') + err.message } });
    }
  }
  profBusy = false;
}
function hoverProfile(pt) {
  if (!pt) { hoverMk.remove(); return; }
  hoverMk.setLatLng(toWgs(pt.x, pt.y).reverse()).addTo(map);
}

// ================================================================ worker a úplný reset
function initWorker() {
  worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = (e) => {
    const m = e.data;
    if (m.run != null && m.run !== S.runId) return; // zpráva k předchozí hrázi
    if (m.type === 'status') status(m.msg, 'busy');
    else if (m.type === 'error') {
      status(() => tr('Chyba: ', 'Error: ') + say(m.msg), 'error');
      set((s) => ({ computing: false, existingPending: false, heights: s.heights?.loading ? { error: () => say(m.msg) } : s.heights, ensemble: s.ensemble?.running ? null : s.ensemble }));
      if (S.breakState === 'running') setBreakState(S.dambreak?.grid ? 'paused' : 'idle');
    } else if (m.type === 'reservoir') onReservoir(m);
    else if (m.type === 'heights') onHeights(m);
    else if (m.type === 'dambreak-init') onBreakInit(m);
    else if (m.type === 'frame') onFrame(m);
    else if (m.type === 'dambreak-done') onBreakDone(m);
    else if (m.type === 'dambreak-paused') onBreakPaused(m);
    else if (m.type === 'dambreak-reset') onBreakReset();
    else if (m.type === 'progress') set({ breakT: { t: m.t, tEnd: m.tEnd, wall: m.wallMs } });
    else if (m.type === 'ensemble-progress') set((s) => ({ ensemble: { ...s.ensemble, k: m.k, n: m.n, t: m.t, tEnd: m.tEnd } }));
    else if (m.type === 'ensemble-result') onEnsembleResult(m);
  };
}

/**
 * Úplný reset při nové hrázi: zahodí výsledky, vrstvy, simulaci, 3D, sondy a ve workeru
 * nádrž i syntetické dno. Nové číslo běhu zneplatní běžící asynchronní úlohy.
 */
function resetAll() {
  S.impAbort?.abort();
  S.runId++;
  worker.postMessage({ type: 'clear', run: S.runId });
  clearTimeout(sharpTimer); sharpSeq++; clearTimeout(V3.timer); renderPending = false;
  if (S.tribLayer) layerCtl.removeLayer(S.tribLayer);
  for (const k of ['overlay', 'buildings', 'spillMarker', 'tribLayer', 'shoreLayer', 'arrows', 'roads', 'limitLayer', 'footprint']) if (S[k]) {
    if (typeof S[k]._url === 'string') URL.revokeObjectURL(S[k]._url);
    map.removeLayer(S[k]); S[k] = null;
  }
  hoverMk.remove();
  for (const p of S.probes) map.removeLayer(p.mk);
  S.probes = [];
  Object.assign(S, { res: null, level: null, resCells: null, sharp: null, fine: null, existing: null, flow: null, ws: null, analogs: null, trib: null, tribSel: null, tribByTok: null, inflow: null, dambreak: null });
  stopPlayback(); V3.back = null; V3.playT = null; V3.dcache = []; V3.maps = new Map(); V3.surf = null; V3.pool = null; V3.cut = null; S.cursor = null; flood = null;
  V2.D = null;
  if (store.get().v3.open) close3D();
  if (V3.view) { V3.view.dispose(); V3.view = null; }
  set((s) => ({
    computing: false, existingPending: false, heights: null, res: null, level: null, sharpInfo: null, warnings: [], impacts: null, breakImpacts: null, breakObjects: null,
    ws: null, wsError: null, analogs: [], fill: null, fillBusy: false, trib: null, tribSel: null,
    breakState: 'idle', breakInfo: null, breakT: null, outflow: null, legend: null, shown: null, probeHtml: probeHint, nProbes: 0,
    player: { visible: false, t0: 0, t1: 0, t: 0, playing: false },
    params: { ...s.params, area: '', mzp: '', station: -1, view: 'hmax' },
  }));
}
const current = () => { const r = S.runId; return () => r === S.runId; };

// ================================================================ existující nádrže (DIBAVOD A05)
async function loadNadrze() {
  try {
    const [list, tvar] = await Promise.all([
      fetch(`${import.meta.env.BASE_URL}data/nadrze.json`).then((r) => r.json()),
      // parametry tvaru dna ověřené dávkovým zpracováním (tools/batch-reservoirs.mjs)
      fetch(`${import.meta.env.BASE_URL}data/nadrze-tvar.json`).then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
    ]);
    for (const n of list) if (tvar[n.id]) n.bathy = tvar[n.id];
    const strip = (s) => s.replace(/^(VD|ČEZ VE - VD)\s+/i, '');
    const ok = list.filter((n) => n.kota_zas && n.obj_stal != null && n.obj_zas != null || n.obj_celk)
      .map((n) => ({ ...n, label: strip(n.nazev), volume: (n.obj_stal ?? 0) + (n.obj_zas ?? 0) || n.obj_celk }))
      .sort((a, b) => a.label.localeCompare(b.label, 'cs'));
    set({ nadrze: ok });
  } catch { set({ nadrze: [] }); }
}
/** Nastavení nové hráze, na kterých závisí spočtená zátopa. */
const designOf = (p) => [p.damType, p.height, p.res, p.side].join();
/** Osa nebo nastavení se od spočtené zátopy liší. */
export const isStale = (s) => !!s.res?.design && (s.res.design !== designOf(s.params) || s.res.axis !== s.axis);

function loadExisting(n) {
  if (!n) return;
  if (S.drawing) finishDrawing(true);
  resetAll();
  S.pts = []; S.damLine = null; redrawDam();
  S.existing = { pending: true };
  set({ existingPending: n.id, tab: 'existing' });
  map.setView(toWgs(n.x, n.y).reverse(), 14);
  worker.postMessage({ type: 'existing', nadrz: n, run: S.runId, dataBase: new URL(`${import.meta.env.BASE_URL}data/`, location.href).href });
  status(() => tr(`Připravuji nádrž ${n.label}…`, `Preparing reservoir ${n.label}…`), 'busy');
  S.t0 = performance.now();
}

// ================================================================ výpočet zátopy
async function compute() {
  if (S.pts.length < 2) return;
  // otevřený 3D pohled se po přepočtu vrátí se stejným výřezem a kamerou
  const back = store.get().v3.open ? (V3.view?.terrain ? { box: V3.bbox, pose: V3.view.pose() } : {}) : null;
  const heights = store.get().heights;
  resetAll();
  V3.back = back;
  redrawDam();
  const damLine = S.pts.map((p) => toJtsk(p.lng, p.lat));
  const { side, damType, height, res } = P();
  S.computed = { pts: [...S.pts], line: damLine, axis: axisKey(S.pts), params: { side, damType, height, res }, heights };
  S.existing = null; S.damLine = damLine; S.design = designOf(P()); S.t0 = performance.now(); S.flow = null;
  set({ computing: true });
  const ok = current();
  if (side === 'auto') {
    status(() => tr('Zjišťuji směr toku (DIBAVOD)…', 'Determining flow direction (DIBAVOD)…'), 'busy');
    try { S.flow = await damFlow(damLine); } catch (e) { console.warn(e); }
  }
  if (!ok()) return;
  worker.postMessage({
    type: 'reservoir', damLine, run: S.runId,
    opt: { damType: P().damType, damHeight: +P().height, res: +P().res, side: side === 'auto' ? 'auto' : +side, flow: S.flow ? { up: S.flow.up, down: S.flow.down } : undefined },
  });
  status(() => tr('Počítám zátopu…', 'Computing the flood…'), 'busy');
}
async function damFlow(damLine) {
  const net = await loadNet();
  const xs = damLine.map((p) => p[0]), ys = damLine.map((p) => p[1]);
  const near = await geomsInBBox([Math.min(...xs) - 300, Math.min(...ys) - 300, Math.max(...xs) + 300, Math.max(...ys) + 300]);
  const ds = findDamSegment(net, near, damLine, damLine[Math.floor(damLine.length / 2)], 0);
  if (!ds?.crossing) return null;
  return flowAcross(net, near, ds.seg, damLine);
}

function onReservoir(m) {
  S.res = { grid: new Grid(m.grid), levels: m.levels, order: m.order, ...m.result };
  const r = S.res, body = r.dam.body;
  S.damLine = m.damLine; // u klenby vyklenutá osa
  if (m.existing) {
    S.existing = m.existing;
    S.pts = m.damLine.map(([x, y]) => L.latLng(toWgs(x, y).reverse()));
  }
  redrawDam();
  if (body) drawFootprint();
  setTimeout(refreshCache, 3000);
  const sec = (performance.now() - S.t0) / 1000, cells = r.grid.width * r.grid.height / 1e6;
  status(() => tr(`Zátopa spočtena za ${fmt(sec, 1)} s (DMR ${r.grid.res} m, ${fmt(cells, 1)} mil. buněk).`, `Flood computed in ${fmt(sec, 1)} s (DEM ${r.grid.res} m, ${fmt(cells, 1)} M cells).`), 'ok');
  let level = Math.min(r.crestLevel - +P().freeboard, r.maxLevel);
  const w = [];
  let existing = null;
  if (S.existing) {
    const e = S.existing, o = e.official;
    level = Math.min(e.normalLevel, r.maxLevel);
    set((s) => ({ params: { ...s.params, mode: usualFailure(e.typ_hraze) } }));
    existing = {
      nazev: e.nazev, tok: e.tok, typ: e.typ_hraze, vyska: e.vyska_hraze, zs: e.zs, official: o, bed: e.bed, fit: e.fit,
      ref: e.ref, crest: e.crest, waterPolyArea: e.waterPolyArea, scan: e.scan ?? null, a05: e.a05, bathySource: !!e.bathySource, modelVolumeRef: e.modelVolumeRef, modelAreaZas: e.modelAreaZas, officialAreaZas: e.officialAreaZas, officialAreaSrc: e.officialAreaSrc,
    };
    for (const t of e.warnings) w.push({ text: t });
  }
  if (r.spill) {
    w.push({ text: () => tr(`Voda při hladině ${fmt(r.spill.level, 2)} m n. m. přetéká mimo nádrž (obtékání hráze nebo sedlo do jiného údolí) – viz červený kroužek v mapě. Prodlužte hráz nebo snižte korunu.`, `At ${fmt(r.spill.level, 2)} m a.s.l. water spills out of the reservoir (around the dam or over a saddle into another valley) – see the red circle on the map. Extend the dam or lower the crest.`), level: 'error' });
    S.spillMarker = L.circleMarker(toWgs(...r.spill.xy).reverse(), { radius: 8, color: '#c4312b', weight: 3, fill: false }).addTo(map).bindTooltip(() => tr('přeliv', 'spill'));
  }
  if (!r.dam.leftTied || !r.dam.rightTied) w.push({ text: () => tr(`Konec hráze (${!r.dam.leftTied ? 'začátek' : ''}${!r.dam.leftTied && !r.dam.rightTied ? ' i ' : ''}${!r.dam.rightTied ? 'konec' : ''}) leží pod korunou – hráz není zavázaná do svahu.`, `Dam end (${!r.dam.leftTied ? 'start' : ''}${!r.dam.leftTied && !r.dam.rightTied ? ' and ' : ''}${!r.dam.rightTied ? 'end' : ''}) lies below the crest – the dam is not tied into the slope.`), level: 'error' });
  if (!r.complete) w.push({ text: () => tr('Zátopa dosáhla okraje dostupných dat (hranice ČR nebo paměťový limit) – výsledek je neúplný.', 'The flood reached the edge of available data (Czech border or memory limit) – the result is incomplete.'), level: 'error' });
  S.level = level;
  const kept = S.computed?.heights?.data; // porovnání výšek platí dál, změnila-li se jen výška nebo typ
  set({
    computing: false, existingPending: false, warnings: w, level, heights: !existing && kept?.key === heightsKey() ? { data: kept } : null,
    res: {
      curve: r.curve, minLevel: r.curve.h[0], maxLevel: r.maxLevel, crestLevel: r.crestLevel, zFoot: r.zFoot,
      dam: { crestLength: r.dam.crestLength, profile: r.dam.profile, body }, sideMethod: r.sideMethod, flowName: S.flow?.name ?? null,
      gridRes: r.grid.res, existing, design: existing ? null : S.design, axis: existing ? null : S.computed.axis, height: existing ? null : +S.computed.params.height,
    },
  });
  updateLevel();
  setupFilling();
  updateUrl();
  if (V3.back) open3D(V3.back);
  if (m.existing) setTimeout(() => { if (S.overlay) map.fitBounds(S.overlay.getBounds(), { maxZoom: 15 }); }, 800);
}

// ---------------------------------------------------------------- volba výšky hráze
/** Pata pod nakreslenou osou: od ní se zadává výška, i když vyklenutá klenba stojí na jiném terénu. */
const drawnFoot = () => S.res.crestLevel - S.computed.params.height;
const heightsKey = () => [S.computed.axis, S.res.side, S.res.grid.res].join('|');
/** Podklady pro heightOption: terén a osa jsou ze spočtené zátopy, čára objemů z vyšší hráze. */
const heightBase = (d) => ({ curve: d.curve, prof: d.prof, zFoot: drawnFoot(), side: S.res.side, grid: S.res.grid, line: S.computed.line, type: S.res.dam.body.type });
/** Kam až se porovnává: dvojnásobek spočtené výšky, aspoň o 20 m víc [m]. */
const heightRange = () => { const h = +S.computed.params.height; return Math.min(LIMITS.height[1], Math.max(2 * h, h + 20)); };
/** Spočte zátopu za vyšší hrází v téže ose; z ní plynou nádrže pro všechny výšky. */
function compareHeights() {
  const r = S.res, foot = drawnFoot(), tied = tiedCrest(r.dam.profile.map(([s, z]) => ({ s, z }))) - foot;
  const range = heightRange(), top = Math.floor(Math.min(tied, range) * 10) / 10;
  if (!(top > 3)) { set({ heights: { error: () => tr('Osa hráze nesahá do svahů. Prodlužte ji a zátopu přepočítejte.', 'The dam axis does not reach into the slopes. Extend it and recompute the flood.') } }); return; }
  S.heightsRun = { top, why: tied <= range ? 'tied' : 'range' };
  set({ heights: { loading: true } });
  worker.postMessage({ type: 'heights', run: S.runId, key: heightsKey(), damLine: S.computed.line, opt: { damHeight: top, crestLevel: foot + top, side: r.side, res: r.grid.res } });
  status(() => tr('Počítám zátopu pro vyšší hráz…', 'Computing the flood for a higher dam…'), 'busy');
}
function onHeights({ key, curve, prof, spill, edge, res }) {
  let { top, why } = S.heightsRun;
  const foot = drawnFoot();
  for (const [level, reason] of [[spill, 'spill'], [edge, 'edge'], [tiedCrest(prof), 'tied']]) if (level != null && level - foot < top) { top = Math.floor((level - foot) * 10) / 10; why = reason; }
  set({ heights: { data: { key, curve, prof, top, why, res } } });
  status(() => tr('Porovnání výšek je v kroku 2.', 'The comparison of heights is in step 2.'), 'ok');
}
function applyHeight(h) { setParam('height', h); return compute(); }

/** Půdorys nové hráze v mapě: kam až sahají paty obou líců, u klenby i její osa. */
function drawFootprint() {
  const r = S.res, b = r.dam.body, ll = (line) => line.map((p) => toWgs(...p).reverse());
  const parts = damParts(S.damLine, r.side, b, r.crestLevel, (x, y) => r.grid.sample(x, y));
  const style = { pane: 'dam', color: '#333', weight: 1, fillColor: b.type === 'fill' ? '#8f7f62' : '#8b9096', fillOpacity: 0.55, ...NOINT };
  S.footprint = L.layerGroup(damOutline(S.damLine, parts, b.section).map((ring) => L.polygon(ll(ring), style))).addTo(map);
  if (b.type === 'arch') L.polyline(ll(S.damLine), { pane: 'dam', color: '#c4312b', weight: 4, ...NOINT }).addTo(S.footprint);
}

function setLevel(h) {
  if (!S.res) return;
  S.level = Math.max(S.res.curve.h[0], Math.min(S.res.maxLevel, h));
  set({ level: S.level });
  updateLevel();
  clearTimeout(S.urlTimer); S.urlTimer = setTimeout(updateUrl, 600);
}
let renderPending = false;
function updateLevel() {
  if (!S.res) return;
  set({ sharpInfo: null });
  if (!renderPending) { renderPending = true; requestAnimationFrame(() => { renderPending = false; drawReservoir(); }); }
  updateFillEstimate();
  refreshProbes();
}

async function drawReservoir() {
  const r = S.res, h = S.level;
  if (!r) return;
  const z = r.grid.data, lev = r.levels;
  let c0 = Infinity, r0 = Infinity, c1 = -1, r1 = -1;
  for (let k = 0; k < r.order.length; k++) {
    const i = r.order[k]; if (lev[i] > h) break;
    const c = i % r.grid.width, rr = (i - c) / r.grid.width;
    if (c < c0) c0 = c; if (c > c1) c1 = c; if (rr < r0) r0 = rr; if (rr > r1) r1 = rr;
  }
  if (c1 < 0) return;
  S.resCells = [c0, r0, c1, r1];
  S.sharp = null;
  if (S.shoreLayer) { map.removeLayer(S.shoreLayer); S.shoreLayer = null; }
  const dmax = h - r.zFoot;
  const { canvas, bounds } = renderGrid(r.grid, (i) => (lev[i] <= h ? depthColor(h - z[i], dmax) : null), [c0, r0, c1, r1]);
  const url = await canvasUrl(canvas);
  if (S.level !== h || S.res !== r) { URL.revokeObjectURL(url); return; }
  clearTimeout(sharpTimer);
  if (P().sharp) sharpTimer = setTimeout(drawSharp, 250);
  if (S.overlay) { if (typeof S.overlay._url === 'string') URL.revokeObjectURL(S.overlay._url); map.removeLayer(S.overlay); }
  S.overlay = L.imageOverlay(url, bounds, { opacity: 0.85 }).addTo(map);
  S.overlay._url = url;
  S.overlay.bringToFront();
  set({ shown: 'reservoir', legend: { title: () => tr('Hloubka nádrže', 'Reservoir depth'), stops: [0.1, 0.33, 0.66, 1].map((f) => [depthColor(f * dmax, dmax), () => `${fmt(f * dmax, 1)} m`]) } });
}

// ---------------------------------------------------------------- ostrý okraj (DMR 5G 2 m)
let sharpTimer = null, sharpSeq = 0;
const FINE_RES = 2, FINE_MAX_CELLS = 9e6;
const beds = new WeakMap(); // mřížka → { r, z }
/** Výšky na mřížce včetně dna existující nádrže; na hladině nezávisí, takže stačí spočítat jednou. */
function bedOn(grid) {
  const r = S.res, e = S.existing;
  if (!e || grid === r.grid) return grid.data;
  let b = beds.get(grid);
  if (b?.r !== r) beds.set(grid, b = { r, z: fineBed(grid, r.grid, { carvedBelow: e.zs, water: e.water }) });
  return b.z;
}
/** Nakreslená hráz v DMR není, vodu u ní ohraničí osa; skutečnou hráz obsahuje DMR. */
const drawnDamSide = (r) => (!S.existing && S.damLine && r.side ? damSide(S.damLine, r.side, 3 * r.grid.res) : undefined);
let flood = null;
/** Zátopa při aktuální hladině na dané mřížce i s břehovou čárou (společná pro mapu a 3D). */
function floodOn(grid) {
  const r = S.res, h = S.level;
  if (flood?.r === r && flood.h === h && flood.grid === grid) return flood;
  const dam = drawnDamSide(r), f = refineFlood(grid, r.grid, r.levels, h, { bed: bedOn(grid), dam });
  return (flood = { r, h, grid, dam, ...f, lines: shorelines(grid, f.depth, f.z, h, { dam }) });
}
/** Obálka zatopené oblasti při aktuální hladině s okrajem dvou buněk (5514). */
function floodBox() {
  const [c0, r0, c1, r1] = S.resCells, g = S.res.grid, pad = 2 * g.res;
  return [g.xmin + c0 * g.res - pad, g.ymax - (r1 + 1) * g.res - pad, g.xmin + (c1 + 1) * g.res + pad, g.ymax - r0 * g.res + pad];
}
const covers = (o, i) => !!o && o[0] <= i[0] && o[1] <= i[1] && o[2] >= i[2] && o[3] >= i[3];
async function drawSharp() {
  const r = S.res, h = S.level;
  if (!r || !S.resCells || S.dambreak?.grid) return;
  const seq = ++sharpSeq;
  const g = r.grid, bb = floodBox();
  const cells = ((bb[2] - bb[0]) / FINE_RES) * ((bb[3] - bb[1]) / FINE_RES);
  let fine;
  if (cells > FINE_MAX_CELLS) fine = g;
  else {
    if (!covers(S.fine?.bbox, bb)) {
      const big = [bb[0] - 300, bb[1] - 300, bb[2] + 300, bb[3] + 300];
      const use = ((big[2] - big[0]) * (big[3] - big[1])) / FINE_RES ** 2 <= FINE_MAX_CELLS ? big : bb;
      status(() => tr('Načítám DMR 5G (2 m) pro okraj zátopy…', 'Loading DMR 5G (2 m) for the flood edge…'), 'busy');
      try { S.fine = { grid: await dem.getGrid(use, FINE_RES, (d, n) => status(() => `${tr('DMR 5G (2 m) pro okraj zátopy', 'DMR 5G (2 m) for the flood edge')} ${d}/${n}`, 'busy')), bbox: use }; } catch (e) { status(() => tr('DMR 5G se nepodařilo načíst: ', 'Failed to load DMR 5G: ') + e.message, 'error'); return; }
      status(() => tr('Okraj zátopy zpřesněn podle DMR 5G (2 m).', 'Flood edge refined with DMR 5G (2 m).'), 'ok');
    }
    fine = S.fine.grid;
  }
  if (seq !== sharpSeq || S.level !== h || S.res !== r) return;
  const rf = floodOn(fine);
  const dmax = h - r.zFoot;
  const { canvas, bounds } = renderGrid(fine, (i) => (rf.depth[i] > 0 ? depthColor(rf.depth[i], dmax) : null), null, 2600);
  const url = await canvasUrl(canvas);
  if (seq !== sharpSeq || S.level !== h || S.dambreak?.grid) { URL.revokeObjectURL(url); return; }
  if (S.overlay) { if (typeof S.overlay._url === 'string') URL.revokeObjectURL(S.overlay._url); map.removeLayer(S.overlay); }
  S.overlay = L.imageOverlay(url, bounds, { opacity: 0.85 }).addTo(map);
  S.overlay._url = url;
  if (S.shoreLayer) map.removeLayer(S.shoreLayer);
  S.shoreLayer = L.polyline(rf.lines.filter((l) => l.length > 2).map((l) => l.map(([x, y]) => toWgs(x, y).reverse())),
    { color: '#08306b', weight: 1.3, opacity: 0.9, renderer: shoreRenderer, interactive: false }).addTo(map);
  S.sharp = rf;
  set({ sharpInfo: { area: rf.area, dmr5g: fine !== g } });
  refreshProbes();
}

// ================================================================ sonda hloubky
function setProbeMode(on) {
  S.probeMode = on;
  set({ probeMode: on });
  if (!S.drawing) map.getContainer().style.cursor = on ? 'help' : '';
}
function clearProbes() { for (const p of S.probes) map.removeLayer(p.mk); S.probes = []; set({ nProbes: 0 }); V3.view?.render(); updateProbeSeries(); }

/** Hodnoty v bodě: zátopa (při aktuální hladině) a výsledky 2D modelu protržení. */
function probeAt(ll) {
  const [x, y] = toJtsk(ll.lng, ll.lat);
  const lines = [], short = [];
  const r = S.res;
  const pre = S.dambreak?.grid ? tr('Nádrž před průlomem', 'Reservoir before breach') : tr('Nádrž', 'Reservoir');
  if (r) {
    const h = S.level;
    let z = NaN, d = NaN, src = r.grid.res;
    const sh = S.sharp?.h === h ? S.sharp : null;
    const fi = sh ? sh.grid.indexOf(x, y) : -1;
    if (fi >= 0) { z = sh.z[fi]; d = sh.depth[fi]; src = sh.grid.res; }
    else {
      const i = r.grid.indexOf(x, y);
      if (i >= 0) { z = r.grid.sample(x, y); if (!isFinite(z)) z = r.grid.data[i]; d = r.levels[i] <= h ? h - z : NaN; }
    }
    if (isFinite(z)) {
      if (d > 0) {
        lines.push(tr(`${pre}: hloubka <b>${fmt(d, 2)} m</b> (hladina ${fmt(h, 2)}, dno ${fmt(z, 2)} m n. m.)`, `${pre}: depth <b>${fmt(d, 2)} m</b> (level ${fmt(h, 2)}, bed ${fmt(z, 2)} m a.s.l.)`));
        short.push(S.dambreak?.grid ? `${tr('před', 'before')} ${fmt(d, 1)} m` : `${fmt(d, 1)} m`);
      } else lines.push(tr(`${pre}: sucho – terén ${fmt(z, 2)} m n. m. (${z >= h ? `${fmt(z - h, 2)} m nad hladinou` : 'pod hladinou, ale mimo nádrž'})`, `${pre}: dry – terrain ${fmt(z, 2)} m a.s.l. (${z >= h ? `${fmt(z - h, 2)} m above the level` : 'below the level but outside the reservoir'})`));
      lines[lines.length - 1] += ` <span class="probe-src">${tr('DMR', 'DEM')} ${src} m</span>`;
    }
  }
  const D = S.dambreak;
  if (D?.grid && (D.h || D.hmax)) {
    const j = D.grid.indexOf(x, y);
    if (j >= 0 && isFinite(D.z?.[j] ?? 0)) {
      const play = V3.playT != null && D.rec?.t.length && P().view === 'play', bed = (t) => D.z && modelBed(D, t)[j];
      let hn = D.h?.[j] ?? 0, tNow = D.t ?? 0;
      if (play) { const w = waveAt(D, V3.playT); hn = w.B ? w.A[j] + (w.B[j] - w.A[j]) * w.f : w.A[j]; tNow = V3.playT; }
      const zt = bed(tNow);
      const hm = D.hmax?.[j], ar = D.arrival?.[j];
      const parts = [`${play ? tr('v čase', 'at time') : tr('teď', 'now')} <b>${fmt(hn, 2)} m</b>${hn > 0.01 && zt != null ? ` (${tr('hladina', 'level')} ${fmt(zt + hn, 2)})` : ''}`];
      if (hm != null) parts.push(`max ${fmt(hm, 2)} m`);
      if (ar === ar && ar != null) parts.push(`${tr('první zaplavení za', 'first flooded after')} ${fmtDur(ar)}`);
      else if (ar != null && !D.initialWet?.[j]) parts.push(tr('nezaplaveno', 'not flooded')); // dno nádrže bylo pod vodou už před průlomem
      lines.push(`${tr('Vlna', 'Wave')} (t = ${fmtDur(tNow)}): ${parts.join(', ')}${zt != null ? `; ${tr('terén', 'terrain')} ${fmt(zt, 2)} ${tr('m n. m.', 'm a.s.l.')}` : ''}`);
      if (D.vmax && hm > 0.05 && !D.initialWet[j]) {
        const vm = D.vmax[j], hz = hazardClass(hm, vm, D.hvmax[j]), tp = D.tPeak?.[j];
        lines.push(`${tr('Ohrožení', 'Hazard')} <b>${hz ? HAZARD_CLASSES[hz - 1].k : '–'}</b>${hz ? ` (${HAZARD_CLASSES[hz - 1].text()})` : ''} · ${tr('max. rychlost', 'max. velocity')} ${fmt(vm, 1)} m/s · h·v ${fmt(D.hvmax[j], 1)} m²/s · ${tr('intenzita IP', 'intensity IP')} ${fmt(floodIntensityEnvelope(hm, D.hvmax[j]), 2)}`
          + `<br>${tr('Kulminace za', 'Peak after')} ${fmtDur(tp)}${zt != null ? ` (${tr('hladina', 'level')} ${fmt(bed(tp) + hm, 2)} ${tr('m n. m.', 'm a.s.l.')})` : ''} · ${tr('zaplaveno', 'flooded')} ${fmtDur(D.wetTime?.[j])}`);
      }
      short.push(play ? `${tr('vlna', 'wave')} ${fmt(hn, 1)} m (max ${fmt(hm ?? hn, 1)})` : `${tr('vlna', 'wave')} ${fmt(hm ?? hn, 1)} m${ar === ar && ar != null ? `, ${fmtDur(ar)}` : ''}`);
    }
  }
  return { html: lines.join('<br>') || tr('Mimo spočtenou oblast.', 'Outside the computed area.'), short: short.join(' · ') || tr('sucho', 'dry') };
}
function addProbe(ll) {
  const mk = L.circleMarker(ll, { radius: 4, color: '#111', weight: 1.5, fillColor: '#ffd400', fillOpacity: 1, bubblingMouseEvents: false })
    .bindTooltip('', { permanent: true, direction: 'top', offset: [0, -4], className: 'probe-tip' }).addTo(map);
  const p = { ll, mk, xy: toJtsk(ll.lng, ll.lat), text: '' };
  mk.on('click', () => { map.removeLayer(mk); S.probes = S.probes.filter((q) => q !== p); set({ nProbes: S.probes.length }); V3.view?.render(); updateProbeSeries(null); });
  S.probes.push(p);
  S.seriesSel = null; // průběh v čase pro nově připnutý bod
  set({ nProbes: S.probes.length });
  refreshProbes();
  updateUrl();
}
function refreshProbeTips() {
  for (const p of S.probes) { p.text = probeAt(p.ll).short; p.mk.setTooltipContent(p.text); }
  refreshCursor();
  if (V3.view && store.get().v3.open) V3.view.render();
}
function refreshProbes() { refreshProbeTips(); schedule3D(); updateProbeSeries(); }

/** Průběh hloubky a rychlosti v čase ve zvoleném připnutém bodě (graf v kroku 5). */
function updateProbeSeries(sel = S.seriesSel) {
  const D = S.dambreak;
  if (!D?.rec?.t.length || !S.probes.length) { if (store.get().probeSeries) set({ probeSeries: null }); return; }
  const k = sel == null || sel >= S.probes.length ? S.probes.length - 1 : sel;
  S.seriesSel = k;
  const p = S.probes[k], j = D.grid.indexOf(...p.xy);
  if (j < 0) { set({ probeSeries: { k, n: S.probes.length, outside: true } }); return; }
  const sr = seriesAt(D.rec, j), d = describeSeries(sr);
  // přesnější obálky z řešiče (každý krok, ne jen snímky)
  if (D.hmax && !D.initialWet[j]) {
    if (D.hmax[j] > d.peak) d.peak = D.hmax[j];
    if (D.tPeak?.[j] === D.tPeak?.[j]) d.tPeak = D.tPeak[j];
    if (D.arrival?.[j] === D.arrival?.[j]) d.arrival = D.arrival[j];
    if (D.vmax?.[j] > d.vmax) d.vmax = D.vmax[j];
    if (D.wetTime) d.duration = D.wetTime[j];
    d.hazard = hazardClass(D.hmax[j], D.vmax?.[j] ?? 0, D.hvmax?.[j] ?? 0);
  }
  if (D.ens) {
    const vals = [D, D.ens.fast, D.ens.slow].filter(Boolean);
    const arr = vals.map((a) => a.arrival[j]).filter((x) => x === x);
    const pk = vals.map((a) => a.hmax[j]);
    d.range = { arrival: arr.length ? [Math.min(...arr), Math.max(...arr)] : null, missing: vals.length - arr.length, peak: [Math.min(...pk), Math.max(...pk)] };
  }
  const z = D.z && modelBed(D, d.tPeak ?? 0)[j]; // k hladině při kulminaci
  set({ probeSeries: { k, n: S.probes.length, t: sr.t, h: sr.h, v: sr.v, z: z ?? null, d, reservoir: !!(D.initialWet ?? reservoirCells(D))[j] } });
}
function selectProbeSeries(k) { updateProbeSeries(k); }

/** Výšky 2D modelu v čase t od začátku porušení: buňky průlomu klesají, ostatní se nemění. */
function modelBed(D, t) {
  const { cells, z0, z1 } = D.opening, f = breachOpen(D.breach, t);
  for (let k = 0; k < cells.length; k++) D.z[cells[k]] = z0[k] + f * (z1[k] - z0[k]);
  return D.z;
}

// ================================================================ 3D pohled
const V3 = { view: null, mod: null, timer: null, seq: 0, dcache: [], maps: new Map() };
const set3 = (p) => set((s) => ({ v3: { ...s.v3, ...p } }));
function attach3D(host, labels) { V3.host = host; V3.labels = labels; }

/** Nejjemnější síť [m], na které má výřez nejvýš půl milionu vrcholů. */
const gridRes = (bb) => [2, 5, 10, 20, 40].find((r) => (bb[2] - bb[0]) * (bb[3] - bb[1]) / r ** 2 <= 5e5) ?? 40;

/**
 * @param {object} [o]
 * @param {number[]} [o.box] výřez v EPSG:5514, jinak podle mapy
 * @param {object} [o.pose] kamera předchozího pohledu (View3D.pose), jinak celý výřez
 */
async function open3D({ box, pose } = {}) {
  set3({ open: true, info: () => tr('Načítám 3D…', 'Loading 3D…') });
  const seq = ++V3.seq;
  await new Promise((r) => requestAnimationFrame(r)); // panel 3D musí být vidět (rozměry plátna)
  if (!V3.mod) { status(() => tr('Načítám 3D knihovnu…', 'Loading the 3D library…'), 'busy'); V3.mod = await import('./view3d.js'); }
  if (!V3.view) { V3.view = new V3.mod.View3D(V3.host); init3DProbe(V3.view); }
  const bb = box ?? viewBBox5514(), res = gridRes(bb);
  const loading = () => tr('Načítám výšková data', 'Loading elevation data');
  set3({ info: () => `${loading()}…` });
  let grid;
  try { grid = await dem.getGrid(bb, res, (d, t) => set3({ info: () => `${loading()} ${d}/${t}` })); } catch (e) { set3({ info: () => tr('Výšková data se nepodařilo načíst: ', 'Failed to load the elevation data: ') + e.message }); return; }
  if (seq !== V3.seq) return;
  if (S.existing && S.res) grid.data = bedOn(grid);
  V3.bbox = [grid.xmin, grid.ymax - grid.height * grid.res, grid.xmin + grid.width * grid.res, grid.ymax];
  V3.view.resize?.();
  V3.view.setTerrain(grid);
  V3.maps = new Map(); V3.surf = null; V3.cut = null;
  V3.view.setExaggeration(+P().v3exag);
  V3.view.home();
  if (pose) V3.view.setPose(pose);
  const [ew, ns] = [V3.bbox[2] - V3.bbox[0], V3.bbox[3] - V3.bbox[1]].map((m) => m / 1000);
  V3.info = () => tr(`výřez ${fmt(ew, 1)} × ${fmt(ns, 1)} km, DMR ${res} m`, `extent ${fmt(ew, 1)} × ${fmt(ns, 1)} km, DEM ${res} m`);
  set3({ info: V3.info });
  set3DTexture();
  set3DOverlays();
  setupPlayer();
  status(() => tr('3D pohled připraven.', '3D view ready.'), 'ok');
}
function close3D() { V3.view?.setMarker(null); V3.hover = V3.at = null; set3({ open: false, probeHtml: '' }); V3.seq++; stopPlayback(); }
function set3DTexture() {
  const v = V3.view, svc = P().v3base;
  if (!v?.terrain) return;
  if (!svc) { v.setTexture(null); set3({ info: V3.info }); return; }
  const [x0, y0, x1, y1] = V3.bbox;
  const k = Math.min(4096, Math.max(1024, Math.round(Math.max(x1 - x0, y1 - y0) / 2))) / Math.max(x1 - x0, y1 - y0);
  const w = Math.round((x1 - x0) * k), h = Math.round((y1 - y0) * k);
  const url = `https://ags.cuzk.gov.cz/arcgis1/rest/services/${svc}/MapServer/export?bbox=${x0},${y0},${x1},${y1}&bboxSR=5514&imageSR=5514&size=${w},${h}&format=jpg&f=image`;
  set3({ info: () => tr('Načítám podkladovou mapu…', 'Loading the base map…') });
  v.setTexture(url).then(() => set3({ info: V3.info }), () => set3({ info: () => tr('Podkladovou mapu se nepodařilo načíst. ', 'Failed to load the base map. ') + V3.info() }));
}
/** Osa existující hráze v úrovni koruny, na svazích po terénu; stavby na koruně užší než 30 m vynechá. */
function crestLine(v) {
  const k = Math.ceil(15 / v.grid.res), pts = samplePolyline(S.damLine, v.grid.res);
  const over = (f, z) => z.map((_, i) => f(...z.slice(Math.max(0, i - k), i + k + 1)));
  const z = over(Math.max, over(Math.min, pts.map(({ x, y }) => Math.max(S.res.crestLevel, v.heightAt(x, y) + v.origin()[2]))));
  return pts.map(({ x, y }, i) => [x, y, z[i]]);
}
function set3DOverlays() {
  const v = V3.view;
  if (!v?.terrain) return;
  v.setBreach(null);
  V3.damAt = null;
  draw3DLines();
  update3DWater();
}
/** Toky ve výřezu 3D (barva a šířka podle průtoku, vybraný přítok oranžově) a osa existující hráze. */
async function draw3DLines() {
  const v = V3.view;
  if (!v?.terrain) return;
  // těleso existující hráze je v DMR, osu ukáže čára; zůstane i nad průlomem
  const crest = S.existing && S.damLine ? [{ lines: [crestLine(v)], color: '#c4312b', width: 3 }] : [];
  if (!P().v3rivers) { v.setLines(crest); return; }
  const seq = V3.lineSeq = (V3.lineSeq ?? 0) + 1;
  try {
    const [net, geoms] = await Promise.all([loadNet(), geomsInBBox(V3.bbox)]);
    if (seq !== V3.lineSeq || !v.terrain) return;
    const byStyle = new Map();
    for (const g of groupByStrength(net, geoms)) {
      const sel = g.tok === S.tribSel, key = sel ? -1 - g.k : g.k;
      if (!byStyle.has(key)) byStyle.set(key, { color: sel ? SELECTED : STRENGTH[g.k][1], width: STRENGTH[g.k][2] + (sel ? 2 : 0.6), lines: [] });
      byStyle.get(key).lines.push(...g.lines);
    }
    v.setLines([...byStyle.values(), ...crest]);
    update3DWater(); // u vlny se toky zeslabí
  } catch (e) {
    v.setLines(crest);
    status(() => tr('Vodní toky DIBAVOD nejsou k dispozici: ', 'DIBAVOD streams are not available: ') + e.message, 'error');
  }
}
/** Hráz ve 3D; v čase zobrazené vlny je v ní průlom (stejný jako v 2D modelu). */
function update3DDam() {
  const v = V3.view, r = S.res, b = r?.dam.body, D = S.dambreak;
  const open = D?.breach && P().v3water !== 'reservoir' ? breachOpen(D.breach, V3.playT ?? D.t ?? 0) : 0, breach = open ? D.breach : null, was = V3.damAt;
  if (was?.open === open && was.breach === breach) return;
  V3.damAt = { open, breach };
  if (!b) {
    v.setDam(null);
    if (open && V3.cut?.breach !== breach) { v.setBreach(null); V3.cut = { breach, ...terrainBreach(v.grid, r, S.damLine, breach) }; }
    // ze zbytku betonové hráze kouká beton; když zmizí celá, odkryje se pod ní zem
    v.setBreach(open ? V3.cut : null, open, breach?.bottomWidth < Infinity && usualFailure(S.existing.typ_hraze) === 'instant');
    return;
  }
  const z0 = v.origin()[2], [fx, fy] = r.footXY;
  if (!was) V3.dam = damParts(S.damLine, r.side, b, r.crestLevel, (x, y) => v.heightAt(x, y) + z0);
  const cut = open ? (s) => open * (r.crestLevel - breachBottom(breach, r.zFoot, Math.hypot(s.x - fx, s.y - fy))) : undefined;
  v.setDam(damMesh(V3.dam, r.side, b, r.crestLevel, v.origin(), cut), b.type);
}
/** Kamera na hráz ze vzdušní strany; z hrubého nebo jiného výřezu se nejdřív načte okolí hráze. */
async function viewDam() {
  const r = S.res, axis = stationing(S.damLine), b = V3.bbox, breach = S.dambreak?.breach;
  // střed koruny mezi svahy; existující hráz má korunu v DMR po celé ose
  const low = S.existing ? [] : r.dam.profile.filter(([, z]) => z < r.crestLevel);
  let s0 = low[0]?.[0] ?? 0, s1 = low.at(-1)?.[0] ?? axis.length;
  // z dlouhé protržené hráze jen okolí průlomu, jinak by v ní nebyl vidět
  if (breach) { const s = axis.at(...r.footXY), w = Math.max(250, 1.5 * breach.avgWidth); s0 = Math.max(s0, s - w); s1 = Math.min(s1, s + w); }
  const crest = Array.from({ length: 21 }, (_, i) => axis.point(s0 + (s1 - s0) * i / 20)), [x, y] = crest[10];
  const R = Math.max(600, 1.2 * (s1 - s0)), box = [x - R, y - R, x + R, y + R];
  const inside = V3.view?.terrain && crest.every((p) => p[0] > b[0] && p[0] < b[2] && p[1] > b[1] && p[1] < b[3]);
  if (!inside || V3.view.grid.res > gridRes(box)) await open3D({ box });
  if (!V3.view?.terrain || S.res !== r) return;
  // po vodě: kolmo ke spojnici konců zobrazené koruny, na stranu, kde není nádrž
  const [p, q] = [crest[0], crest.at(-1)], L = Math.hypot(q[0] - p[0], q[1] - p[1]), n = [(p[1] - q[1]) / L, (q[0] - p[0]) / L];
  const wet = (k) => { let c = 0; for (let d = 1; d <= 40; d++) { const j = r.grid.indexOf(x + k * d * r.grid.res * n[0], y + k * d * r.grid.res * n[1]); if (j >= 0 && r.levels[j] <= S.level) c++; } return c; };
  const k = wet(1) > wet(-1) ? -1 : 1;
  V3.view.lookAt(crest.map((c) => [...c, r.crestLevel]), (r.zFoot + r.crestLevel) / 2, [k * n[0], k * n[1]]);
}
function setExaggeration(x) { V3.view?.setExaggeration(x); }

// ---- záznam snímků vlny pro přehrávání: řídce (jen mokré buňky, hloubka v cm)
function recordFrame(D, t, h, u, v) {
  const rec = (D.rec ??= { t: [], idx: [], val: [], vu: [], vv: [], bytes: 0 });
  if (rec.t.length && t <= rec.t[rec.t.length - 1] + 1e-6) return;
  let n = 0;
  for (let i = 0; i < h.length; i++) if (h[i] > 0.01) n++;
  const idx = new Uint32Array(n), val = new Uint16Array(n), vu = new Int16Array(n), vv = new Int16Array(n);
  const cl = (x) => Math.max(-32767, Math.min(32767, Math.round(x * 100)));
  for (let i = 0, k = 0; i < h.length; i++) if (h[i] > 0.01) { idx[k] = i; val[k] = Math.min(65535, Math.round(h[i] * 100)); if (u) { vu[k] = cl(u[i]); vv[k] = cl(v[i]); } k++; }
  rec.t.push(t); rec.idx.push(idx); rec.val.push(val); rec.vu.push(vu); rec.vv.push(vv); rec.bytes += n * 10;
  if (rec.bytes > 400e6) {
    const keep = (_, i) => i % 2 === 0 || i === rec.t.length - 1;
    for (const k of ['t', 'idx', 'val', 'vu', 'vv']) rec[k] = rec[k].filter(keep);
    rec.bytes = rec.idx.reduce((a, x) => a + x.length * 10, 0);
  }
}
function denseFrame(D, k) {
  const c = V3.dcache;
  const hit = c.find((e) => e.D === D && e.k === k);
  if (hit) return hit.a;
  const N = D.grid.width * D.grid.height;
  const old = c.length >= 3 ? c.shift().a : null;
  const a = old && old.length === N ? old.fill(0) : new Float32Array(N);
  const idx = D.rec.idx[k], val = D.rec.val[k];
  for (let m = 0; m < idx.length; m++) a[idx[m]] = val[m] / 100;
  c.push({ D, k, a });
  return a;
}
/** Rychlost snímku k jako hustá pole (m/s). */
function denseVel(D, k) {
  if (V3.vcache?.D === D && V3.vcache.k === k) return V3.vcache;
  const N = D.grid.width * D.grid.height, u = new Float32Array(N), v = new Float32Array(N);
  const idx = D.rec.idx[k], a = D.rec.vu[k], b = D.rec.vv[k];
  for (let m = 0; m < idx.length; m++) { u[idx[m]] = a[m] / 100; v[idx[m]] = b[m] / 100; }
  return (V3.vcache = { D, k, u, v });
}
const frameIndex = (D, t) => { const T = D.rec.t; let k = 0; while (k < T.length - 1 && T[k + 1] <= t + 1e-6) k++; return k; };
function waveAt(D, t) {
  const T = D.rec.t;
  let k = 0;
  while (k < T.length - 2 && T[k + 1] <= t) k++;
  const A = denseFrame(D, k);
  if (k + 1 < T.length && t > T[k]) return { A, B: denseFrame(D, k + 1), f: Math.min(1, (t - T[k]) / (T[k + 1] - T[k])) };
  return { A, B: null, f: 0 };
}

// ---- 2D přehrávání: převzorkování do pixelů jednou, pak jen přebarvení canvasu
const V2 = { D: null };
function draw2DPlay() {
  const D = S.dambreak;
  if (!D?.grid || !D.rec?.t.length || V3.playT == null || P().view !== 'play') return;
  if (V2.D !== D) {
    const pm = gridPixelMap(D.grid, null, 1400);
    const cv = document.createElement('canvas');
    cv.width = pm.W; cv.height = pm.H;
    const ctx = cv.getContext('2d');
    Object.assign(V2, { D, pm, cv, ctx, img: ctx.createImageData(pm.W, pm.H), ov: new CanvasOverlay(cv, pm.bounds, { opacity: 0.85 }) });
    V2.lut = depthLut(10);
  }
  if (S.overlay !== V2.ov) {
    if (S.overlay) { if (typeof S.overlay._url === 'string') URL.revokeObjectURL(S.overlay._url); map.removeLayer(S.overlay); }
    S.overlay = V2.ov.addTo(map);
    set({ shown: 'wave', legend: { title: () => tr('Hloubka v čase', 'Depth over time'), stops: [0.5, 2, 5, 10].map((d) => [depthColor(d, 10), () => `${fmt(d, 1)} m`]) } });
  }
  const { A, B, f } = waveAt(D, V3.playT);
  const { idx } = V2.pm, px = V2.img.data, lut = V2.lut;
  px.fill(0);
  for (let p = 0; p < idx.length; p++) {
    const i = idx[p];
    if (i < 0) continue;
    const h = B ? A[i] + (B[i] - A[i]) * f : A[i];
    if (h <= 0.05) continue;
    const k = 3 * Math.min(255, (h * 25.5) | 0), o = 4 * p;
    px[o] = lut[k]; px[o + 1] = lut[k + 1]; px[o + 2] = lut[k + 2]; px[o + 3] = 200;
  }
  V2.ctx.putImageData(V2.img, 0, 0);
}
function depthLut(dmax) {
  const lut = new Uint8Array(768);
  for (let k = 0; k < 256; k++) { const c = depthColor((k / 255) * dmax, dmax); lut[3 * k] = c[0]; lut[3 * k + 1] = c[1]; lut[3 * k + 2] = c[2]; }
  return lut;
}
function update3DWater() {
  const v = V3.view;
  if (!v?.terrain) return;
  update3DDam();
  const mode = P().v3water, D = S.dambreak, wave = mode === 'auto' && !!D?.grid && !!D.z && !!(D.h || D.hmax);
  v.fadeLines(wave);
  if (mode === 'none') { v.hideWater(); return; }
  if (wave) {
    const tg = v.grid;
    if (V3.surf?.surf.length !== tg.data.length) V3.surf = waveBuffers(tg.data.length);
    if (!V3.maps.has(D.grid)) V3.maps.set(D.grid, waveMap(D.grid, tg, S.damLine));
    const frame = V3.playT != null && D.rec?.t.length ? waveAt(D, V3.playT) : { A: D.h ?? D.hmax };
    const { surf, depth } = waveSurface(V3.maps.get(D.grid), D.grid.width, modelBed(D, V3.playT ?? D.t ?? 0), frame, tg, V3.surf);
    V3.lut10 ??= depthLut(10);
    v.updateWater(surf, depth, V3.lut10, 10);
    return;
  }
  if (S.res) updatePool(v); else v.hideWater();
}
/**
 * Klidná hladina nádrže ve 3D: tatáž břehová čára jako v mapě. Zdroj je nejjemnější mřížka,
 * kterou máme: DMR 5G (2 m) načtený pro ostrý okraj, síť zátopy, nebo terén 3D.
 */
function updatePool(v) {
  const r = S.res, h = S.level, tg = v.grid;
  const fine = P().sharp && S.resCells && covers(S.fine?.bbox, floodBox()) ? S.fine.grid : null;
  const grid = [fine, r.grid, tg].reduce((a, b) => (a && a.res <= b.res ? a : b));
  const P0 = V3.pool;
  if (v.pool && P0 && P0.r === r && P0.h === h && P0.grid === grid && P0.tg === tg) return;
  V3.pool = { r, h, grid, tg };
  const f = floodOn(grid), origin = v.origin();
  const mesh = waterMesh(grid, f.depth, f.z, h, { dam: f.dam, bbox: v.extent(), origin });
  const band = shoreBand(tg, grid, f.depth, f.z, h, mesh.edge, { origin });
  const dmax = Math.max(1, h - r.zFoot);
  if (V3.lutMax !== dmax) { V3.lutMax = dmax; V3.lutR = depthLut(dmax); }
  v.setPool({
    level: h, mesh, band, lines: f.lines,
    color: depthTexture(f, V3.lutR, dmax),
    at: (x, y) => { const i = grid.indexOf(x, y); return i >= 0 && f.depth[i] > 0; },
  });
}
/**
 * Barvy hloubky do textury (nejvýš 2048 px na delší stranu). Souš má barvu nejmělčí vody, jen
 * bod hned vedle vody barvu její hloubky – jinak by se do hluboké vody u hráze prolínal světlý lem.
 */
function depthTexture({ grid: g, depth }, lut, dmax) {
  const k = Math.max(1, Math.max(g.width, g.height) / 2048), width = Math.round(g.width / k), height = Math.round(g.height / k);
  const shade = new Uint8Array(width * height), wet = new Uint8Array(width * height);
  for (let r = 0, p = 0; r < height; r++) {
    const row = Math.min(g.height - 1, Math.floor((r + 0.5) * g.height / height)) * g.width;
    for (let c = 0; c < width; c++, p++) {
      const d = depth[row + Math.min(g.width - 1, Math.floor((c + 0.5) * g.width / width))];
      if (d > 0) { wet[p] = 1; shade[p] = Math.min(255, (d / dmax * 255) | 0); }
    }
  }
  for (let r = 1; r < height - 1; r++) for (let c = 1, p = r * width + 1; c < width - 1; c++, p++) {
    if (!wet[p]) continue;
    for (let dr = -width; dr <= width; dr += width) for (let dc = -1; dc <= 1; dc++) {
      const q = p + dr + dc;
      if (!wet[q] && shade[q] < shade[p]) shade[q] = shade[p];
    }
  }
  const data = new Uint8Array(4 * width * height);
  for (let p = 0, o = 0; p < shade.length; p++, o += 4) {
    const q = 3 * shade[p];
    data[o] = lut[q]; data[o + 1] = lut[q + 1]; data[o + 2] = lut[q + 2]; data[o + 3] = 255;
  }
  return { data, width, height, bbox: g.bbox };
}
function schedule3D() {
  if (!V3.view || !store.get().v3.open || V3.playing) return;
  clearTimeout(V3.timer);
  V3.timer = setTimeout(() => { update3DWater(); refreshCursor(); }, 120);
}

// ---- přehrávač vlny
const setPlayer = (p) => set((s) => ({ player: { ...s.player, ...p } }));
function setupPlayer() {
  const D = S.dambreak, rec = D?.rec;
  const ok = !!(rec && rec.t.length > 1 && S.breakState !== 'running');
  if (!ok) { setPlayer({ visible: false }); return; }
  const t0 = rec.t[0], t1 = rec.t[rec.t.length - 1];
  if (V3.playT == null || V3.playT > t1) V3.playT = t1;
  setPlayer({ visible: true, t0, t1, t: V3.playT });
}
function stopPlayback() { V3.playing = false; setPlayer({ playing: false }); }
function setView(v) {
  set((s) => ({ params: { ...s.params, view: v } }));
  S.arrowsK = -1;
  if (v === 'play') { if (V3.playT == null) setupPlayer(); draw2DPlay(); lastPlayK = -1; trackPlayback(); redrawArrows(); } else { showBreakRaster(v); if (S.dambreak?.tracker) publishObjects(); }
  refreshProbes();
}
function togglePlayback() {
  const rec = S.dambreak?.rec;
  if (!rec || rec.t.length < 2) return;
  if (V3.playing) { stopPlayback(); return; }
  if (V3.playT == null || V3.playT >= rec.t.at(-1) - 1e-6) V3.playT = rec.t[0];
  V3.playing = true; V3.lastTs = null;
  if (P().view !== 'play') set((s) => ({ params: { ...s.params, view: 'play' } }));
  setPlayer({ playing: true });
  requestAnimationFrame(playStep);
}
function playStep(ts) {
  if (!V3.playing) return;
  const rec = S.dambreak?.rec;
  if (!rec) { stopPlayback(); return; }
  const dt = V3.lastTs == null ? 0 : Math.min(0.1, (ts - V3.lastTs) / 1000);
  V3.lastTs = ts;
  let t = V3.playT + dt * +P().speed;
  const t1 = rec.t.at(-1);
  if (t >= t1) { if (P().loop) t = rec.t[0]; else { t = t1; stopPlayback(); } }
  V3.playT = t;
  setPlayer({ t });
  drawPlay();
  if (V3.playing) requestAnimationFrame(playStep);
}
function seek(t) {
  V3.playT = t;
  if (P().view !== 'play') set((s) => ({ params: { ...s.params, view: 'play' } }));
  setPlayer({ t });
  drawPlay();
}
function drawPlay() {
  draw2DPlay();
  trackPlayback();
  if (S.arrows && S.dambreak?.rec) { const k = frameIndex(S.dambreak, V3.playT); if (k !== S.arrowsK) { S.arrowsK = k; S.arrows.redraw(); } }
  if (V3.view && store.get().v3.open) {
    update3DWater();
  }
  refreshProbeTips();
}

// ---- sonda ve 3D
function init3DProbe(v) {
  const el = v.renderer.domElement;
  let pending = null, down = null;
  el.addEventListener('pointermove', (e) => {
    if (!pending) requestAnimationFrame(() => { const ev = pending; pending = null; probe3D(ev.clientX, ev.clientY); });
    pending = e;
  });
  el.addEventListener('pointerleave', () => { V3.hover = null; v.setMarker(null); });
  el.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
  el.addEventListener('pointerup', (e) => {
    if (!down || e.button !== 0 || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5 || !S.probeMode) return;
    const h = v.pick(e.clientX, e.clientY);
    if (h) addProbe(L.latLng(toWgs(h.x, h.y).reverse()));
  });
  v.onRender = renderPinLabels;
}
function probe3D(cx, cy) {
  const v = V3.view, h = v.pick(cx, cy);
  V3.hover = h ? { cx, cy } : null;
  V3.at = h;
  v.setMarker(h);
  show3DProbe();
}
/** Nový text sondy v mapě i ve 3D pro naposledy ukázané místo (jiný čas vlny, hladina, jazyk). */
function refreshCursor() {
  if (S.cursor) set({ probeHtml: probeAt(S.cursor).html });
  if (!V3.at) return;
  if (V3.hover) { probe3D(V3.hover.cx, V3.hover.cy); return; }
  const z = V3.view.surfaceZ(V3.at.x, V3.at.y);
  if (z === z) V3.at.z = z;
  show3DProbe();
}
function show3DProbe() {
  const h = V3.at, v = V3.view;
  set3({ probeHtml: h ? `${tr(`povrch ve 3D ${fmt(h.z, 1)} m n. m. (DMR ${v.grid.res} m)`, `3D surface ${fmt(h.z, 1)} m a.s.l. (DEM ${v.grid.res} m)`)}<br>${probeAt(L.latLng(toWgs(h.x, h.y).reverse())).html}` : '' });
}
function renderPinLabels() {
  const v = V3.view, host = V3.labels;
  if (!host) return;
  while (host.children.length > S.probes.length) host.lastChild.remove();
  while (host.children.length < S.probes.length) host.appendChild(Object.assign(document.createElement('div'), { className: 'v3-label' }));
  S.probes.forEach((p, k) => {
    const el = host.children[k];
    const z = v.surfaceZ(p.xy[0], p.xy[1]);
    const s = z === z ? v.project(p.xy[0], p.xy[1], z) : null;
    if (!s) { el.style.display = 'none'; return; }
    el.style.display = '';
    el.style.left = `${s[0]}px`; el.style.top = `${s[1]}px`;
    if (el.textContent !== p.text) el.textContent = p.text || '…';
  });
}

// ================================================================ exporty
const download = (name, text, type = 'text/plain') => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
function exportCsv() {
  const c = S.res.curve;
  download(tr('cara_HAV.csv', 'HAV_curve.csv'), `${tr('hladina_m_nm;plocha_m2;objem_m3', 'level_m_asl;area_m2;volume_m3')}\n` + c.h.map((h, i) => `${h.toFixed(2)};${c.area[i].toFixed(0)};${c.volume[i].toFixed(0)}`).join('\n'), 'text/csv');
}
function exportGeojson() {
  const r = S.res, h = S.level, g = r.grid, polys = [];
  for (let row = 0; row < g.height; row++) {
    let start = -1;
    for (let c = 0; c <= g.width; c++) {
      const i = row * g.width + c;
      const wet = c < g.width && r.levels[i] <= h;
      if (wet && start < 0) start = c;
      if (!wet && start >= 0) {
        const x0 = g.xmin + start * g.res, x1 = g.xmin + c * g.res, y0 = g.ymax - (row + 1) * g.res, y1 = g.ymax - row * g.res;
        polys.push([[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]].map((p) => toWgs(...p))]);
        start = -1;
      }
    }
  }
  download(tr('zatopa.geojson', 'flood_extent.geojson'), JSON.stringify({ type: 'Feature', properties: { [tr('hladina', 'level')]: h }, geometry: { type: 'MultiPolygon', coordinates: polys } }), 'application/geo+json');
}

// ================================================================ dopady (RÚIAN)
function depthArray() {
  const r = S.res, h = S.level;
  const d = new Float32Array(r.grid.width * r.grid.height).fill(NaN);
  let bb = [Infinity, Infinity, -Infinity, -Infinity];
  for (let k = 0; k < r.order.length; k++) {
    const i = r.order[k]; if (r.levels[i] > h) break;
    d[i] = h - r.grid.data[i];
    const [x, y] = r.grid.center(i);
    bb = [Math.min(bb[0], x), Math.min(bb[1], y), Math.max(bb[2], x), Math.max(bb[3], y)];
  }
  return { depth: d, bbox: bb };
}
// Budovy v zátopě se stahují po dlaždicích 1 × 1 km, které zátopa skutečně zasahuje (ne celá
// obálka – údolí s městem a okolní sídla mimo vodu by daly desítky tisíc budov a jediný dotaz
// stránkovaný po 2000 by trval minuty). Nejvýš IMP_PARALLEL dlaždic najednou, každá stránka
// s časovým limitem; stažené dlaždice zůstávají v paměti, takže jiná hladina už jen dopočítá.
const IMP_TILE = 1000, IMP_PARALLEL = 4;
const impTiles = new Map(); // "tx,ty" → features RÚIAN (jen úspěšně stažené)
let bldRenderer = null;
const buildingRenderer = () => (bldRenderer ??= L.canvas({ padding: 0.3, tolerance: 3 }));
/** Čáry zaplavených komunikací do vrstvy S.roads. */
const drawRoad = (r, segs, tip) => segs.forEach((seg) => L.polyline(seg.map((p) => toWgs(...p).reverse()), { color: r.kind === 'zeleznice' ? '#3b0f70' : '#e31a1c', weight: 5, opacity: 0.9, dashArray: r.kind === 'zeleznice' ? '6 4' : null })
  .bindTooltip(() => `<b>${esc(lineName(r))}</b>${r.typ ? ` (${esc(roadType(r.typ))})` : ''}<br>${tip()}`).addTo(S.roads));
/** Silnice, železnice, mosty a tunely kolem nádrže; jiná hladina ve stejném území už nestahuje. */
async function linesAround(bbox, signal) {
  if (!covers(S.impLines?.bbox, bbox)) {
    const get = (layer, where) => queryLayer(layer, bbox, { signal, where });
    const [silnice, zeleznice, most, tunel] = await Promise.all([get('silnice'), get('zeleznice'), get('most', 'silnice IS NOT NULL OR kod_zelez IS NOT NULL'), get('tunel')]);
    S.impLines = { bbox, fc: { silnice, zeleznice, most, tunel } };
  }
  return S.impLines.fc;
}
async function impactsFor(grid, depth, bbox, key, arrival = null) {
  const ok = current();
  S.impAbort?.abort();
  const ac = S.impAbort = new AbortController();
  // dlaždice se zaplavenými buňkami
  const tiles = new Map();
  const W = grid.width;
  for (let i = 0; i < depth.length; i++) {
    if (!(depth[i] > 0)) continue;
    const c = i % W, r = (i - c) / W;
    const tx = Math.floor((grid.xmin + (c + 0.5) * grid.res) / IMP_TILE), ty = Math.floor((grid.ymax - (r + 0.5) * grid.res) / IMP_TILE);
    const k = `${tx},${ty}`;
    if (!tiles.has(k)) tiles.set(k, [tx, ty]);
  }
  const total = tiles.size;
  let done = 0, failed = 0, lastSet = 0;
  const feats = new Map(); // kód stavebního objektu → prvek (budovy na hranici dlaždic jen jednou)
  const progress = (force) => {
    const now = performance.now();
    if (!force && now - lastSet < 300) return;
    lastSet = now;
    if (ok()) set({ [key]: { loading: true, progress: { done, total, n: feats.size } } });
  };
  progress(true);
  try {
    const level = key === 'impacts' ? S.level : null; // trvalá zátopa; vlna má komunikace v seznamu objektů
    const linesP = level == null ? null : linesAround(bbox, ac.signal).catch(() => null);
    const obceP = queryLayer('obec', bbox, { signal: ac.signal });
    const queue = [...tiles.entries()];
    const worker = async () => {
      while (queue.length && !ac.signal.aborted) {
        const [k, [tx, ty]] = queue.shift();
        let fs = impTiles.get(k);
        if (!fs) {
          try {
            fs = (await queryLayer('stavebniObjekt', [tx * IMP_TILE, ty * IMP_TILE, (tx + 1) * IMP_TILE, (ty + 1) * IMP_TILE], { maxFeatures: 20000, signal: ac.signal })).features;
            impTiles.set(k, fs);
          } catch (e) { if (ac.signal.aborted) return; failed++; fs = []; }
        }
        for (const f of fs) {
          const id = f.properties?.kod ?? f.id ?? `${f.geometry?.coordinates?.[0]?.[0]}`;
          if (!feats.has(id)) feats.set(id, f);
        }
        done++;
        progress(false);
      }
    };
    await Promise.all(Array.from({ length: Math.min(IMP_PARALLEL, total) }, worker));
    if (!ok() || ac.signal.aborted) return;
    if (total && failed === total) throw fail(() => tr('ČÚZK (RÚIAN) neodpovídá – budovy se nepodařilo stáhnout. Zkuste to za chvíli znovu.', 'ČÚZK (RÚIAN) is not responding – buildings could not be downloaded. Try again in a moment.'));
    const obce = await obceP.catch(() => ({ features: [] })), ways = await linesP;
    if (!ok() || ac.signal.aborted) return;
    const cut = ways && floodedLines(ways, grid, depth, level);
    if (level != null) {
      if (S.roads) map.removeLayer(S.roads);
      S.roads = L.layerGroup().addTo(map);
      for (const r of cut?.lines ?? []) drawRoad(r, r.segs, () => `${tr('pod vodou', 'under water')} ${fmt(r.length)} m · max. ${fmt(r.maxD, 1)} m`);
    }
    const fl = floodedBuildings({ features: [...feats.values()] }, grid, depth, arrival);
    const ppl = estimatePeople(fl);
    const sum = summarizeBuildings(fl);
    const areas = areaByMunicipality(obce, grid, depth, arrival);
    if (S.buildings) map.removeLayer(S.buildings);
    const renderer = buildingRenderer();
    S.buildings = L.layerGroup(fl.map((b) => {
      const geom = b.feature.geometry;
      const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
      // popisek až při najetí (funkce) – tisíce předem sestavených řetězců zbytečně zdržují
      return L.polygon(polys.map((rings) => rings.map((ring) => ring.map((p) => toWgs(...p).reverse()))), { renderer, color: '#c4312b', weight: 1, fillOpacity: 0.7 })
        .bindTooltip(() => `${esc(buildingUse(b.feature.properties.zpusobvyuzitikod))} · ${tr('č.', 'no.')} ${esc(b.feature.properties.cisladomovni ?? '–')} · ${tr('hloubka', 'depth')} ${fmt(b.maxDepth, 1)} m${b.arrival != null ? ` · ${tr('zaplavena za', 'flooded after')} ${fmtDur(b.arrival)}` : ''}`);
    })).addTo(map);
    const uses = Object.entries(sum.byUse).sort((a, b) => b[1] - a[1]).slice(0, 8);
    // čas prvního zaplavení (vlna): nejdřív zasažená budova a počet budov zaplavených do 15 / 30 / 60 min
    let first = null;
    if (arrival) {
      const ts = fl.map((b) => b.arrival).filter((t) => t != null).sort((a, b) => a - b);
      first = { t: ts[0] ?? null, within: [15, 30, 60].map((m) => [m, ts.filter((t) => t <= m * 60).length]) };
    }
    set({ [key]: { data: { level, roads: level == null ? undefined : cut?.roads ?? null, buildings: fl.length, dwellings: ppl.dwellings, people: ppl.people, byDepth: sum.byDepth.slice(1), uses, first, areas: areas.map((o) => [o.nazev, o.area, o.arrival]), failedTiles: failed, tiles: total } } });
  } catch (e) { if (ok() && !ac.signal.aborted) set({ [key]: { error: () => e.message } }); }
}
function impacts() { const { depth, bbox } = depthArray(); impactsFor(S.res.grid, depth, bbox, 'impacts'); }
/**
 * Buňky nádrže ve 2D síti: počáteční voda a k ní napojené buňky s terénem pod hladinou.
 * Hrubá síť 2D modelu okraj nádrže nezachytí přesně – břehové buňky pod hladinou se zaplaví
 * v prvních sekundách a jinak by vypadaly jako „první zaplavené“ budovy a obce u nádrže.
 */
function reservoirCells(D) {
  if (D.inRes) return D.inRes;
  const g = D.grid, W = g.width, H = g.height, lvl = S.breakOpt.level;
  const h0 = D.initialWet ?? (D.rec?.t.length ? denseFrame(D, 0) : null);
  if (!h0) return new Uint8Array(W * H);
  const m = Uint8Array.from(h0, (v) => (v > 0 ? 1 : 0));
  if (D.z) {
    const z = modelBed(D, 0), q = [];
    for (let i = 0; i < m.length; i++) if (m[i]) q.push(i);
    while (q.length) {
      const i = q.pop(), c = i % W, r = (i - c) / W;
      for (const j of [c > 0 ? i - 1 : -1, c < W - 1 ? i + 1 : -1, r > 0 ? i - W : -1, r < H - 1 ? i + W : -1]) {
        if (j >= 0 && !m[j] && z[j] < lvl) { m[j] = 1; q.push(j); }
      }
    }
  }
  return (D.inRes = m);
}

// ---- sledování zasažených objektů během protržení
// Budovy se nestahují pro celou oblast modelu najednou: po snímcích se značí dlaždice
// (TILE × TILE m), kam voda nově dotekla, a zhruba jednou za sekundu se stáhnou budovy jen
// pro tyto dlaždice. Každá dlaždice se stahuje jen jednou; stav budov se počítá z polí
// po buňkách (max. hloubka, čas prvního zaplavení), takže pozdější stažení nic neztratí.
const TILE = 1000, OBJ_TICK = 1000, OBJ_PARALLEL = 3;
function initBreakObjects(D) {
  const g = D.grid, N = g.width * g.height;
  D.hmaxRun = new Float32Array(N);
  D.firstRun = new Float32Array(N).fill(NaN);
  D.firstCut = new Float32Array(N).fill(NaN); // čas, kdy hloubka poprvé překročí 0,3 m (doprava)
  D.tracker = createTracker(g, null);
  D.lines = createLineTracker(g);
  D.tiles = { done: new Set(), pending: [], queued: new Set(), busy: 0, failed: 0 };
  set({ breakObjects: { summary: { hit: 0, wet: 0, vyznamne: 0, t: 0 }, list: [], tiles: { done: 0, pending: 0 } } });
  clearInterval(D.tileTimer);
  D.tileTimer = setInterval(() => fetchTiles(D), OBJ_TICK);
}
/** Snímek hloubek: průběžné maximum, čas prvního zaplavení a nově zaplavené dlaždice. */
function absorbFrame(D, t, h) {
  if (!D.hmaxRun) return;
  if (!D.tracker.exclude) D.tracker.exclude = reservoirCells(D); // první snímek = výchozí nádrž
  const g = D.grid, W = g.width, ex = D.tracker.exclude, hm = D.hmaxRun, fr = D.firstRun, T = D.tiles;
  for (let i = 0; i < h.length; i++) {
    const v = h[i];
    if (v <= 0.05 || ex[i]) continue;
    if (v > hm[i]) hm[i] = v;
    if (fr[i] !== fr[i]) { fr[i] = t; queueTile(D, i); }
    if (v > CUT_DEPTH && D.firstCut[i] !== D.firstCut[i]) D.firstCut[i] = t;
  }
}
function queueTile(D, i) {
  const g = D.grid, T = D.tiles, c = i % g.width, r = (i - c) / g.width;
  const tx = Math.floor((g.xmin + (c + 0.5) * g.res) / TILE), ty = Math.floor((g.ymax - (r + 0.5) * g.res) / TILE);
  const k = `${tx},${ty}`;
  if (!T.done.has(k) && !T.queued.has(k)) { T.queued.add(k); T.pending.push([tx, ty, k]); }
}
/**
 * Obce v dlaždici – geometrie každé obce jen jednou (polygon Prahy má ~250 kB a dlaždic
 * v zaplaveném městě jsou desítky): nejdřív kódy bez geometrie, pak jen nové obce.
 */
async function obceOnce(D, bb) {
  const known = (D.obceReq ??= new Map()); // kód → Promise prvku
  const ids = await queryLayer('obec', bb, { returnGeometry: false });
  const out = [];
  for (const f of ids.features) {
    const k = f.properties?.kod;
    if (k == null) continue;
    if (!known.has(k)) {
      const p = queryLayer('obec', bb, { where: `kod=${Number(k)}` }).then((fc) => fc.features[0] ?? null);
      p.catch(() => known.delete(k)); // při chybě zkusit znovu s další dlaždicí
      known.set(k, p);
    }
    out.push(known.get(k));
  }
  return { type: 'FeatureCollection', features: (await Promise.all(out)).filter(Boolean) };
}
/** Stáhne budovy pro čekající dlaždice (nejvýš OBJ_PARALLEL najednou, každou jen jednou). */
function fetchTiles(D) {
  if (S.dambreak !== D) { clearInterval(D.tileTimer); return; }
  const T = D.tiles;
  while (T.busy < OBJ_PARALLEL && T.pending.length) {
    const [tx, ty, k] = T.pending.shift();
    T.busy++;
    const bb = [tx * TILE, ty * TILE, (tx + 1) * TILE, (ty + 1) * TILE];
    Promise.all([
      queryLayer('stavebniObjekt', bb, { maxFeatures: 20000 }),
      obceOnce(D, bb),
      queryLayer('budova', bb, { maxFeatures: 5000, where: "druhbud <> 'budova blíže neurčená'" }).catch(() => ({ features: [] })),
      queryLayer('silnice', bb).catch(() => ({ features: [] })),
      queryLayer('zeleznice', bb).catch(() => ({ features: [] })),
    ]).then(([bud, obce, zab, sil, zel]) => {
      if (S.dambreak !== D) return;
      T.done.add(k);
      addFeatures(D.tracker, { bud, obce, zab });
      addLines(D.lines, sil, 'silnice', D.tracker.exclude);
      addLines(D.lines, zel, 'zeleznice', D.tracker.exclude);
    }).catch(() => { T.failed++; T.done.add(k); }) // neopakovat; chyba se ukáže v souhrnu
      .finally(() => {
        T.busy--;
        if (S.dambreak !== D) return;
        publishObjects();
        // po konci simulace a stažení všech dlaždic souhrn dopadů
        if (!T.busy && !T.pending.length && D.hmax) { breakImpacts(); if (D.ens) publishEnsemble(); }
      });
  }
}
const OBJ_STYLE = {
  wet: { color: '#7a1010', weight: 1, fillColor: '#d7301f', fillOpacity: 0.85 },
  was: { color: '#7a4a10', weight: 1, fillColor: '#fd8d3c', fillOpacity: 0.6 },
  dry: { opacity: 0, fillOpacity: 0 },
};
/** Překreslí objekty v mapě a pošle souhrn a seznam do panelu; `tShown` = čas přehrávání. */
function publishObjects(tShown = null) {
  const D = S.dambreak, T = D?.tracker;
  if (!T || !D.hmaxRun) return;
  let now;
  if (tShown == null) { refreshTracker(T, D.hmaxRun, D.firstRun, D.h, D.t ?? 0); now = T.now; }
  else { refreshTracker(T, D.hmaxRun, D.firstRun, null, T.tNow); const { A, B, f } = waveAt(D, tShown); now = depthsAt(T, B && f > 0.5 ? B : A); }
  const t = tShown ?? T.tNow;
  if (!S.buildings) S.buildings = L.layerGroup().addTo(map);
  T.layers ??= new Map();
  T.items.forEach((it, j) => {
    const hit = T.maxD[j] > 0.05 && T.first[j] <= t + 1e-6;
    let lyr = T.layers.get(j);
    if (!hit) { if (lyr && lyr._st !== 'dry') { lyr.setStyle(OBJ_STYLE.dry); lyr._st = 'dry'; } return; }
    if (!lyr) {
      lyr = L.polygon(it.polys.map((rings) => rings.map((ring) => ring.map((p) => toWgs(...p).reverse()))), { ...OBJ_STYLE.was, renderer: buildingRenderer() })
        .bindTooltip(() => objTooltip(T, j)).addTo(S.buildings);
      T.layers.set(j, lyr);
    }
    // styl jen při změně (překreslení tisíců budov při každém snímku zdržovalo)
    const sk = now[j] > 0.05 ? 'wet' : 'was';
    if (lyr._st === sk) return;
    lyr._st = sk;
    const st = { ...OBJ_STYLE[sk], opacity: 1 };
    if (it.vyznamna) Object.assign(st, { weight: 2.5, color: '#5b2a86' });
    lyr.setStyle(st);
  });
  // doprava: přerušené úseky do zobrazeného času
  const roads = lineStates(D.lines, D.hmaxRun, D.firstCut, tShown == null ? D.h : (() => { const { A, B, f } = waveAt(D, tShown); return B && f > 0.5 ? B : A; })(), tShown);
  if (!S.roads) S.roads = L.layerGroup().addTo(map);
  S.roads.clearLayers();
  for (const r of roads) {
    drawRoad(r, cutSegments(r.item, D.hmaxRun, D.firstCut, tShown), () => `${tr('přerušeno za', 'cut after')} ${fmtDur(r.t)} · ${tr('zaplaveno', 'flooded')} ${fmt(r.length)} m · max. ${fmt(r.maxD, 1)} m`);
  }
  const tl = D.tiles;
  set({ breakObjects: {
    roads: byRoad(roads, (item) => cutSegments(item, D.hmaxRun, D.firstCut, tShown)[0]?.[0]),
    summary: { ...trackerSummary(T, now, tShown), t },
    list: affectedList(T, now, tShown),
    tiles: { done: tl.done.size, pending: tl.pending.length + tl.busy, failed: tl.failed },
  } });
}
function objTooltip(T, j) {
  const it = T.items[j];
  const tt = T.first[j];
  return `<b>${esc(objectType(it))}</b>${it.name ? ` – ${esc(it.name)}` : ''}${it.cp ? ` · ${tr('č. p.', 'no.')} ${esc(it.cp)}` : ''}${it.obec ? `<br>${esc(it.obec)}` : ''}`
    + `<br>${tr('zaplavena za', 'flooded after')} ${fmtDur(tt)} · ${tr('max. hloubka', 'max. depth')} ${fmt(T.maxD[j], 2)} m${it.byty ? ` · ${tr('bytů', 'dwellings')} ${it.byty}` : ''}`;
}
let lastPlayK = -1;
function trackPlayback() {
  const D = S.dambreak;
  if (!D?.tracker || !D.rec || V3.playT == null) return;
  const k = Math.round(V3.playT); // nejvýš jednou za simulovanou sekundu
  if (k === lastPlayK) return;
  lastPlayK = k;
  publishObjects(V3.playT);
}
function focusObject(o) {
  map.flyTo(toWgs(o.x, o.y).reverse(), Math.max(map.getZoom(), 17), { duration: 0.6 });
  const lyr = o.j != null ? S.dambreak?.tracker?.layers.get(o.j) : null;
  if (lyr) setTimeout(() => lyr.openTooltip(), 700);
}
function exportObjects() {
  const L2 = store.get().breakObjects?.list ?? [];
  const q = (v) => (v == null ? '' : `"${String(v).replace(/"/g, '""')}"`);
  download(tr('zasazene_objekty.csv', 'affected_objects.csv'), `\ufeff${tr('cas_prvniho_zaplaveni_min;typ;nazev;cislo_domovni;obec;max_hloubka_m;byty;vyznamny;zdroj;x_jtsk;y_jtsk', 'first_flooding_min;type;name;house_no;municipality;max_depth_m;dwellings;important;source;x_jtsk;y_jtsk')}\n`
    + L2.map((o) => [o.t == null ? '' : (o.t / 60).toFixed(1), q(o.typ), q(o.name), q(o.cp), q(o.obec), o.maxD.toFixed(2), o.byty ?? '', o.vyznamna ? 1 : 0, o.src, o.x.toFixed(1), o.y.toFixed(1)].join(';')).join('\n'), 'text/csv');
}

function breakImpacts() {
  const D = S.dambreak, g = D.grid, inRes = reservoirCells(D), T = D.tracker;
  const depth = Float32Array.from(D.hmax, (v, i) => (v > 0.05 && !inRes[i] ? v : NaN));
  if (!T) { impactsFor(g, depth, g.bbox, 'breakImpacts', D.arrival); return; }
  refreshTracker(T, D.hmaxRun, D.firstRun, D.h, D.t ?? 0);
  // souhrn ze sledovaných budov (bez nového stahování)
  const fl = [];
  T.items.forEach((it, j) => { if (it.src === 'RÚIAN' && T.maxD[j] > 0.05) fl.push({ feature: it.feature, maxDepth: T.maxD[j], arrival: T.first[j] === T.first[j] ? T.first[j] : null }); });
  const ppl = estimatePeople(fl), sum = summarizeBuildings(fl);
  const areas = areaByMunicipality(T.obce, g, depth, D.arrival);
  const ts = fl.map((b) => b.arrival).filter((t) => t != null).sort((a, b) => a - b);
  const uses = Object.entries(sum.byUse).sort((a, b) => b[1] - a[1]).slice(0, 8);
  set({ breakImpacts: { data: {
    buildings: fl.length, dwellings: ppl.dwellings, people: ppl.people, byDepth: sum.byDepth.slice(1), uses,
    first: { t: ts[0] ?? null, within: [15, 30, 60].map((m) => [m, ts.filter((t) => t <= m * 60).length]) },
    areas: areas.map((o) => [o.nazev, o.area, o.arrival]),
  } } });
}

// ================================================================ plnění
async function setupFilling() {
  const r = S.res, ok = current();
  const [fx, fy] = r.footXY;
  const [lon, lat] = toWgs(fx, fy);
  setupClimate({ lon, lat, alt: S.level }).catch((e) => console.error(e));
  try {
    const ws = await watershedAt(fx, fy);
    if (!ok()) return;
    const A = siteArea(ws);
    S.ws = ws;
    set((s) => ({ ws: ws ? { chp: ws.chp, tok: ws.tok, area: A } : { none: true }, params: { ...s.params, area: A ? A.est.toFixed(1) : s.params.area } }));
  } catch (e) { if (ok()) set({ wsError: () => tr('Hydrologická data nejsou k dispozici: ', 'Hydrological data are not available: ') + e.message }); }
  if (!ok()) return;
  analyzeTributaries().catch((e) => { if (ok()) set({ trib: { error: () => tr('Říční síť není k dispozici: ', 'The river network is not available: ') + e.message } }); });
}
/** Průměrný déšť a výpar v místě do polí; co uživatel přepsal, zůstane, dokud se hráz neposune jinam. */
async function setupClimate(site) {
  const ok = current();
  let c;
  try { c = { ...climateAt(await loadClimate(), site), site }; } catch { c = { rain: TYPICAL.rain, evap: TYPICAL.evap, rainMm: 700, evapMm: 540, near: null, site }; }
  if (!ok()) return;
  const old = S.clim, moved = !old || distKm(old.site.lon, old.site.lat, site.lon, site.lat) > 2;
  c.rainMm = Math.round(c.rainMm / 10) * 10; c.evapMm = Math.round(c.evapMm / 10) * 10;
  const p = P(), keep = (k) => !moved && p[k] !== '' && +p[k] !== old[`${k}Mm`];
  S.clim = c;
  set((s) => ({ clim: { rain: c.rainMm, evap: c.evapMm, near: c.near }, params: { ...s.params, rain: keep('rain') ? p.rain : c.rainMm, evap: keep('evap') ? p.evap : c.evapMm } }));
  updateFillEstimate();
}
/** Roční úhrn 'rain' | 'evap' [mm]; prázdné pole = hodnota pro místo. */
const climateMm = (k) => { const v = P()[k]; return String(v ?? '').trim() !== '' && isFinite(+v) ? +v : S.clim?.[`${k}Mm`] ?? 0; };
function resetClimate() {
  if (!S.clim) return;
  set((s) => ({ params: { ...s.params, rain: S.clim.rainMm, evap: S.clim.evapMm } }));
  updateFillEstimate();
}
/** Vybraná stanice na toku nádrže, nebo null = průtok ze součtu toků. */
const flowStation = () => S.analogs?.[+P().station] ?? null;
/** Qa a M-denní průtoky v profilu hráze: průměr z říční sítě, rozdělení v čase ze stanice na toku. */
function siteFlow() {
  const area = +P().area, s = flowStation();
  if (!(area > 0) || !S.inflow) return null;
  const qa = inflowAt(S.inflow.net, S.inflow.seg, area);
  return qa > 0 ? flowCharacteristics(qa, s) : null;
}
/** Po změně stanice nebo plochy: MZP (Q355) a orientační doba plnění z průměru. */
function updateMzpFromStation() {
  const ch = siteFlow();
  if (!ch) return;
  const q = mzp(ch.mdenni);
  set((st) => ({ params: { ...st.params, mzp: q.toFixed(q < 0.01 ? 5 : 3) } }));
  if (S.trib) publishTrib();
  updateFillEstimate();
}
/** Vodní bilance z průměrů; výsledek simulace zůstane jen pro stejné vstupy. */
function updateFillEstimate() {
  const s = flowStation(), p = P(), ch = siteFlow();
  if (!ch || !S.res) return;
  const key = [s?.id ?? 'toky', S.level, +p.area, +p.mzp, climateMm('rain'), climateMm('evap')].join();
  const balance = waterBalance({ curve: S.res.curve, level: S.level, qa: ch.qa, release: +p.mzp, basin: +p.area * 1e6, rainMm: climateMm('rain'), evapMm: climateMm('evap') });
  set((st) => ({ fill: { ...(st.fill?.key === key ? st.fill : {}), key, qaStation: s?.qa ?? null, qaSite: ch.qa, q355: ch.mdenni['355'], balance, level: S.level } }));
}
async function simulateFill() {
  const s = flowStation();
  if (!s) return;
  status(() => tr(`Načítám denní průtoky stanice ${s.nazev}…`, `Loading daily flows of station ${s.nazev}…`), 'busy');
  set({ fillBusy: true });
  const ok = current();
  try {
    const series = await loadDaily(s.id);
    if (!ok()) return;
    if (flowStation() !== s) return set({ fillBusy: false }); // mezitím se vybrala jiná stanice
    const r = S.res, V = atLevel(r.curve, S.level).volume;
    const areaOf = (v) => { let q = 0; while (q < r.curve.volume.length - 1 && r.curve.volume[q] < v) q++; return r.curve.area[q]; };
    updateFillEstimate();
    const p = P(), c = S.clim ?? TYPICAL;
    const fs = fillingStatistics({ series, scale: siteFlow().scale, target: V, areaOf, release: +p.mzp, rain: monthly(climateMm('rain'), c.rain), evap: monthly(climateMm('evap'), c.evap), basin: +p.area * 1e6 });
    set((st) => ({
      fillBusy: false,
      fill: {
        ...st.fill,
        stats: { start: series.start.slice(0, 4), runs: fs.runs, median: fs.median, p90: fs.p90, min: fs.min, max: fs.max, unfilled: fs.runs - fs.filled },
        hist: fs.byStart.filter((b) => b.days != null).map((b) => b.days),
      },
    }));
    status(() => tr('Simulace plnění hotova.', 'Filling simulation finished.'), 'ok');
  } catch (e) { set({ fillBusy: false }); status(() => tr('Denní řada nedostupná: ', 'Daily series unavailable: ') + e.message, 'error'); }
}

// ---------------------------------------------------------------- přítoky (DIBAVOD A02)
const MAX_DRAW = 40000;
async function analyzeTributaries() {
  const r = S.res, ok = current();
  set({ trib: { loading: () => tr('Načítám říční síť DIBAVOD…', 'Loading the DIBAVOD river network…') } });
  const net = await loadNet();
  if (!ok()) return;
  const xs = S.damLine.map((p) => p[0]), ys = S.damLine.map((p) => p[1]);
  const near = await geomsInBBox([Math.min(...xs) - 500, Math.min(...ys) - 500, Math.max(...xs) + 500, Math.max(...ys) + 500]);
  if (!ok()) return;
  const ds = findDamSegment(net, near, S.damLine, r.footXY);
  const seg = ds?.seg ?? nearestSegment(net, r.footXY);
  S.inflow = seg >= 0 ? { net, seg } : null;
  if (!ds) { updateMzpFromStation(); set({ trib: { error: () => tr('Pod hrází není v síti DIBAVOD žádný vodní tok (do 300 m od paty).', 'There is no DIBAVOD stream below the dam (within 300 m of the toe).') } }); return; }
  const sum = tributarySummary(net, ds.seg);
  const local = isLocalStream(S.ws, sum.total, net.tokName[sum.main]);
  if (local || !(+P().area > 0)) set((s) => ({ params: { ...s.params, area: sum.total.toFixed(sum.total < 10 ? 2 : 1) }, ws: local ? { ...s.ws, stream: sum.total } : s.ws }));
  let minOrder = 1;
  const cnt = new Int32Array(16);
  for (const i of sum.upstream) cnt[net.strahler[i]]++;
  for (let n = sum.upstream.length; n > MAX_DRAW && minOrder < 15; minOrder++) n -= cnt[minOrder];
  const draw = sum.upstream.filter((i) => net.strahler[i] >= minOrder);
  const geoms = await geomsOf(net, draw, (d, n) => { if (ok()) set({ trib: { loading: () => `${tr('Načítám geometrii toků', 'Loading stream geometry')} ${d}/${n}…` } }); });
  if (!ok()) return;
  S.trib = { net, sum, ds, geoms, minOrder };
  drawTributaries();
  await findBasinStations();
  if (!ok()) return;
  updateMzpFromStation();
  publishTrib();
  if (store.get().v3.open) set3DOverlays();
}
function drawTributaries() {
  const { net, sum, geoms, ds } = S.trib;
  if (S.tribLayer) { map.removeLayer(S.tribLayer); layerCtl.removeLayer(S.tribLayer); }
  S.tribLayer = L.layerGroup();
  S.tribByTok = new Map();
  for (const g of groupByStrength(net, geoms)) {
    const e = sum.toks.get(g.tok), [, color, weight] = STRENGTH[g.k];
    const lyr = L.polyline(g.lines.map((p, i) => reachLine(g.segs[i], p)), { color, weight, opacity: 1, renderer: tribRenderer }).addTo(S.tribLayer);
    lyr._baseStyle = { color, weight };
    lyr.bindTooltip(() => `${streamTip(e.name, g.k)}<br>${e.tok === sum.main ? tr('v profilu hráze', 'at the dam') : tr('v ústí', 'at the mouth')} ${fmt(e.qa, e.qa < 1 ? 3 : 2)} m³/s · ${fmt(e.area, 1)} km² · ${fmt(e.length / 1000, 1)} km`, { sticky: true });
    lyr.on('click', () => selectTok(g.tok, false));
    if (!S.tribByTok.has(g.tok)) S.tribByTok.set(g.tok, []);
    S.tribByTok.get(g.tok).push(lyr);
  }
  L.circleMarker(toWgs(net.mx[ds.seg], net.my[ds.seg]).reverse(), { radius: 5, color: '#c4312b', weight: 2, fillColor: '#fff', fillOpacity: 1, renderer: tribRenderer, pane: 'trib' })
    .bindTooltip(() => tr('profil hráze na síti DIBAVOD', 'dam profile on the DIBAVOD network')).addTo(S.tribLayer);
  S.tribLayer.addTo(map);
  buildLayerControl();
}
const SELECTED = '#ff7f00';
function selectTok(t, zoom = true) {
  for (const l of S.tribByTok?.get(S.tribSel) ?? []) l.setStyle(l._baseStyle);
  S.tribSel = S.tribSel === t ? null : t;
  set({ tribSel: S.tribSel });
  const own = S.tribByTok?.get(S.tribSel) ?? [];
  for (const l of own) l.setStyle({ color: SELECTED, weight: l._baseStyle.weight + 2 }).bringToFront();
  if (own.length && zoom) map.fitBounds(L.featureGroup(own).getBounds().pad(0.2), { maxZoom: 14 });
  if (store.get().v3.open) draw3DLines();
}
async function findBasinStations() {
  const { net, sum, geoms, ds } = S.trib, ok = current();
  const site = +P().area || sum.total;
  const down = downstreamOf(net, ds.seg, sum.total * MAX_AREA_RATIO);
  const [raw, idx, downGeoms] = await Promise.all([loadStations(), dailyAvailable(), geomsOf(net, down)]);
  if (!ok()) return;
  const st = raw.map((s) => { const [x, y] = toJtsk(s.lon, s.lat); return { ...s, x, y }; });
  const out = stationsOn(net, st, sum.upstream, geoms), ids = new Set(out.map((s) => s.id));
  const below = stationsOn(net, st, down, downGeoms).filter((s) => !ids.has(s.id));
  out.sort((a, b) => b.plocha - a.plocha);
  S.trib.stations = out;
  for (const s of out) {
    L.circleMarker([s.lat, s.lon], { radius: 5, color: '#1b7837', weight: 2, fillColor: '#a6dba0', fillOpacity: 1, renderer: tribRenderer })
      .bindTooltip(() => `<b>${esc(s.nazev)}</b> (${esc(s.tok)})<br>${tr('vodoměrná stanice ČHMÚ', 'ČHMÚ gauging station')} · ${fmt(s.plocha, 1)} km²${s.qa ? ` · Qa ${fmt(s.qa, 3)} m³/s` : ''}`)
      .addTo(S.tribLayer);
  }
  const [lon, lat] = toWgs(...S.res.footXY);
  const daily = (id) => !idx || idx.has(id);
  S.analogs = usableStations([...out, ...below], site, daily);
  set((s) => ({
    params: { ...s.params, station: S.analogs.length ? 0 : -1 },
    analogs: S.analogs.map((a) => ({ id: a.id, nazev: a.nazev, tok: a.tok, plocha: a.plocha, distKm: distKm(lon, lat, a.lon, a.lat), below: !ids.has(a.id), daily: daily(a.id) })),
  }));
}
/** Souhrn přítoků pro rozhraní (strom toků s Qa a vodoměrné stanice). */
function publishTrib() {
  const { sum, ds, stations = [], minOrder } = S.trib;
  sum.toks.get(sum.main).qa = siteFlow()?.qa ?? sum.qa; // tok hráze má ve stromu týž průtok, s jakým počítá plnění
  const toks = [...sum.toks.values()];
  set({
    trib: {
      sum, main: sum.toks.get(sum.main).name, crossing: ds.crossing, dist: ds.dist, total: sum.total,
      wsArea: S.ws && !store.get().ws?.stream ? siteArea(S.ws).est : null, count: sum.toks.size, named: toks.filter((e) => e.name).length,
      totalLen: toks.reduce((a, e) => a + e.length, 0), minOrder,
      stations: stations.map((st) => ({ id: st.id, nazev: st.nazev, tok: st.tok, plocha: st.plocha, qa: st.qa })),
    },
  });
}

// ================================================================ protržení hráze
/** Zahodí výsledky vlny i to, co z nich je v mapě. */
function clearWave() {
  stopPlayback(); V3.playT = null;
  clearTimeout(sharpTimer); sharpSeq++;
  for (const k of ['shoreLayer', 'buildings', 'arrows', 'roads', 'limitLayer']) if (S[k]) { map.removeLayer(S[k]); S[k] = null; }
  set({ breakInfo: null, breakT: null, outflow: null, breakImpacts: null, breakObjects: null, ensemble: null, probeSeries: null });
}
const publishBreak = (p) => set((s) => ({ breakInfo: { ...s.breakInfo, ...p } }));
function startBreak() {
  clearWave();
  S.dambreak = {};
  setBreakState('running');
  const p = P(), hours = validParam('hours', p.hours);
  S.breakOpt = { level: S.level, damLine: S.damLine, res: +p.res2d, downstreamKm: validParam('km', p.km), mode: p.mode, hours, frameEvery: Math.max(30, Math.round(hours * 3600 / 240)) };
  worker.postMessage({ type: 'dambreak', run: S.runId, opt: S.breakOpt });
  update3DWater(); // než přijde první snímek, stojí ve 3D celá hráz a plná nádrž
  updateUrl();
  status(() => tr('Připravuji 2D model…', 'Preparing the 2D model…'), 'busy');
}
function pauseBreak() {
  worker.postMessage({ type: 'stop' });
  status(() => tr('Pozastavuji…', 'Pausing…'), 'busy');
}
/** Pokračuje v pozastavené simulaci, nebo prodlouží dokončenou – do délky zadané ve formuláři. */
function resumeBreak() {
  const hours = S.breakOpt.hours = validParam('hours', P().hours);
  S.dambreak.ens = null; // pásmo nejistoty platí pro původní délku
  set({ ensemble: null });
  publishBreak({ opt: { ...S.breakOpt } });
  setBreakState('running');
  worker.postMessage({ type: 'resume', hours });
  updateUrl();
  status(() => tr('Simulace pokračuje…', 'The simulation continues…'), 'busy');
}
function resetBreak() { worker.postMessage({ type: 'reset' }); }
/** Rozlišení, se kterým se model pro zvolený dosah spočítá (velká oblast dostane hrubší síť). */
const modelRes = (km, res) => (S.res && S.resCells ? modelArea(S.res.footXY, floodBox(), km, +res).res : +res);
/** Spočítá vlnu znovu od začátku s jiným dosahem. */
function followFurther(km) { setParam('km', km); startBreak(); }
function setBreakState(st) {
  S.breakState = st;
  if (st === 'running') { stopPlayback(); V3.playT = null; }
  set({ breakState: st });
  if (!S.existing) redrawDam(); // za běhu simulace osu posouvat nejde
  setupPlayer();
}
/** Konec / pozastavení: zpřesnění z polí celého běhu (worker sleduje každý krok, ne jen snímky). */
function finishObjects(D) {
  if (!D?.hmaxRun) return;
  const ex = D.tracker.exclude ?? reservoirCells(D);
  for (let i = 0; i < D.hmax.length; i++) {
    if (ex[i]) continue;
    if (D.hmax[i] > D.hmaxRun[i]) D.hmaxRun[i] = D.hmax[i];
    const a = D.arrival?.[i];
    if (a === a && a != null && !(D.firstRun[i] <= a)) D.firstRun[i] = a;
    // přerušení dopravy: první překročení 0,3 m mezi snímky neznáme přesně → nejdřív příchod vody
    if (D.hmaxRun[i] > CUT_DEPTH && D.firstCut[i] !== D.firstCut[i]) D.firstCut[i] = D.firstRun[i];
    if (D.hmaxRun[i] > 0.05) queueTile(D, i);
  }
  publishObjects();
  if (!D.tiles.busy && !D.tiles.pending.length) breakImpacts();
}
function onBreakReset() {
  clearWave();
  S.dambreak = null;
  setBreakState('idle');
  if (S.res) drawReservoir();
  refreshProbes();
  status(() => tr('Vlna smazána, mapa ukazuje nádrž před protržením.', 'The wave is cleared, the map shows the reservoir before the failure.'));
}
function onBreakPaused(m) {
  Object.assign(S.dambreak, m);
  publishBreak({ left: m.left, t: m.t });
  finishObjects(S.dambreak);
  setTimeout(setupPlayer, 0);
  refreshProbes();
  setBreakState(m.t < S.breakOpt.hours * 3600 - 1 ? 'paused' : 'done');
  if (P().view === 'play') set((s) => ({ params: { ...s.params, view: 'hmax' } }));
  showBreakRaster(P().view);
  status(() => tr(`Simulace pozastavena v čase ${fmtDur(m.t)} – v kroku 5 může pokračovat, nebo vlnu smažte.`, `Simulation paused at ${fmtDur(m.t)} – continue it in step 5, or clear the wave.`));
}
function onBreakInit(m) {
  S.dambreak.grid = new Grid({ ...m.grid, data: new Float32Array(m.grid.width * m.grid.height) });
  S.dambreak.z = m.z; S.dambreak.opening = m.opening; S.dambreak.breach = m.breach;
  initBreakObjects(S.dambreak);
  set({ breakInfo: { Vw: m.Vw, hb: m.hb, breach: m.breach, peaks: m.peakEstimates, opt: { ...S.breakOpt }, grid: { res: m.grid.res, cells: m.grid.width * m.grid.height }, left: null, t: 0 } });
  drawLimit();
  status(() => tr('Simulace protržení běží – průběh v kroku 5, lze ji pozastavit.', 'Dam-break simulation running – progress in step 5, it can be paused.'), 'busy');
}
export const fmtKm = (km) => `${fmt(km, km % 1 ? 1 : 0)} km`;
/** Obrys zobrazené oblasti: konec výpočtu není hráz, voda přes něj odtéká dál údolím. */
function drawLimit() {
  const [x0, y0, x1, y1] = S.dambreak.grid.bbox, km = S.breakOpt.downstreamKm;
  S.limitLayer = L.polygon([[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map((p) => toWgs(...p).reverse()), { color: '#444', weight: 1.5, dashArray: '6 6', opacity: 0.8, fill: false, bubblingMouseEvents: true })
    .bindTooltip(() => tr(`Mez zobrazené oblasti (${fmtKm(km)} od hráze) – voda přes ni odtéká dál údolím`, `Limit of the displayed area (${fmtKm(km)} from the dam) – water flows across it on down the valley`), { sticky: true }).addTo(map);
}
/** Přiblíží mapu na všechno, kam vlna dosud dotekla (i s nádrží). */
function showWave() {
  const D = S.dambreak, a = D?.hmax ?? D?.h;
  if (!a) return;
  const g = D.grid;
  let c0 = Infinity, r0 = Infinity, c1 = -1, r1 = -1;
  for (let i = 0; i < a.length; i++) {
    if (!(a[i] > 0.05)) continue;
    const c = i % g.width, r = (i - c) / g.width;
    c0 = Math.min(c0, c); c1 = Math.max(c1, c); r0 = Math.min(r0, r); r1 = Math.max(r1, r);
  }
  if (c1 >= 0) map.fitBounds([[c0, r0], [c1 + 1, r1 + 1]].map(([c, r]) => toWgs(g.xmin + c * g.res, g.ymax - r * g.res).reverse()), { padding: [30, 30] });
}
const BREAK_LEGENDS = () => ({
  hmax: tr('Max. hloubka vlny', 'Max. wave depth'), h: tr('Hloubka v čase', 'Depth over time'), arrival: tr('Čas prvního zaplavení (> 10 cm)', 'Time of first flooding (> 10 cm)'),
  vmax: tr('Max. rychlost proudění', 'Max. flow velocity'), hazard: tr('Ohrožení (AIDR 7-3, z obálek h, v, h·v)', 'Hazard (AIDR 7-3, from h, v, h·v envelopes)'),
  tpeak: tr('Čas kulminace (max. hladiny)', 'Time of peak (max. level)'), duration: tr('Doba zaplavení (> 10 cm)', 'Flood duration (> 10 cm)'),
  unc: tr('Nejistota rozlivu (scénáře průlomu a drsnosti)', 'Extent uncertainty (breach and roughness scenarios)'), arrmin: tr('Nejdřívější zaplavení ze všech scénářů', 'Earliest flooding over all scenarios'),
});
async function showBreakRaster(kind) {
  const D = S.dambreak;
  if (!D?.grid || (kind === 'h' && !D.h) || (kind !== 'h' && !D.hmax)) return;
  const g = D.grid, T = S.breakOpt.hours * 3600;
  const inRes = kind !== 'h' && kind !== 'hmax' ? reservoirCells(D) : null;
  const ok = (i) => D.hmax[i] > 0.05 && !D.initialWet[i] && !(inRes && inRes[i]);
  let color, stops;
  const depthStops = () => [0.5, 2, 5, 10].map((d) => [depthColor(d, 10), () => `${fmt(d, 1)} m`]);
  const timeStops = (tmax) => [0, 0.25, 0.5, 0.75, 1].map((f) => [timeColor(f * tmax, tmax), fmtDur(f * tmax)]);
  if (kind === 'h') { color = (i) => (D.h[i] > 0.05 ? depthColor(D.h[i], 10) : null); stops = depthStops(); }
  else if (kind === 'hmax') { color = (i) => (ok(i) ? depthColor(D.hmax[i], 10) : null); stops = depthStops(); }
  else if (kind === 'arrival') { color = (i) => (D.arrival[i] === D.arrival[i] && !inRes[i] ? timeColor(D.arrival[i], T) : null); stops = timeStops(T); }
  else if (kind === 'tpeak') { color = (i) => (ok(i) && D.tPeak?.[i] === D.tPeak[i] ? timeColor(D.tPeak[i], T) : null); stops = timeStops(T); }
  else if (kind === 'duration') { color = (i) => (ok(i) && D.wetTime?.[i] > 0 ? timeColor(D.wetTime[i], T) : null); stops = timeStops(T); }
  else if (kind === 'vmax') {
    const lut = Array.from({ length: 121 }, (_, k) => [...speedColor(k / 20).match(/\d+/g).map(Number), 215]);
    color = (i) => (ok(i) && D.vmax?.[i] > 0.05 ? lut[Math.min(120, Math.round(D.vmax[i] * 20))] : null);
    stops = [0.5, 1, 2, 4, 6].map((v) => [speedColor(v), () => `${fmt(v, 1)} m/s`]);
  } else if (kind === 'unc') {
    const E = D.ens ?? {}, lo = E.slow?.hmax, hi = E.fast?.hmax;
    const C = { all: [33, 102, 172, 200], base: [103, 169, 207, 200], hi: [253, 174, 97, 200] };
    color = (i) => {
      if (inRes[i] || D.initialWet[i]) return null;
      const b = D.hmax[i] > 0.05, l = lo ? lo[i] > 0.05 : b, h = hi ? hi[i] > 0.05 : b;
      return b && l ? C.all : b ? C.base : h ? C.hi : null;
    };
    stops = [[C.all, () => tr('zaplaveno ve všech scénářích', 'flooded in all scenarios')], [C.base, () => tr('v základním, ne v příznivém', 'in the base, not the favourable one')], [C.hi, () => tr('jen v nepříznivém scénáři', 'only in the unfavourable scenario')]];
  } else if (kind === 'arrmin') {
    const E = D.ens ?? {};
    color = (i) => {
      if (inRes[i]) return null;
      const t = Math.min(...[D.arrival[i], E.fast?.arrival[i], E.slow?.arrival[i]].filter((x) => x === x && x != null));
      return isFinite(t) ? timeColor(t, T) : null;
    };
    stops = timeStops(T);
  } else if (kind === 'hazard') {
    const rgb = HAZARD_CLASSES.map((c) => [...[1, 3, 5].map((o) => parseInt(c.color.slice(o, o + 2), 16)), 215]);
    color = (i) => { if (!ok(i)) return null; const k = hazardClass(D.hmax[i], D.vmax?.[i] ?? 0, D.hvmax?.[i] ?? 0); return k ? rgb[k - 1] : null; };
    stops = HAZARD_CLASSES.map((c) => [c.color, () => `${c.k} – ${c.text()}`]);
  }
  const { canvas, bounds } = renderGrid(g, color, null, 1400);
  const url = await canvasUrl(canvas);
  if (S.dambreak !== D) { URL.revokeObjectURL(url); return; }
  if (S.overlay) { if (typeof S.overlay._url === 'string') URL.revokeObjectURL(S.overlay._url); map.removeLayer(S.overlay); }
  S.overlay = L.imageOverlay(url, bounds, { opacity: 0.85 }).addTo(map);
  S.overlay._url = url;
  set({ shown: 'wave', legend: { title: () => BREAK_LEGENDS()[kind], stops } });
  redrawArrows();
}
// ---- pásmo nejistoty: scénáře průlomu a drsnosti (Wahl 2004; Manning dle krytu údolí)
// Rozptyl regresí průlomu: šířka ±1/3 řádu, doba vzniku ±2/3 řádu (Froehlich), kulminace
// ±1/2 až 1 řád. Dva mezní scénáře spolu se základním dávají pásmo, nikoli pravděpodobnost.
const MANNING = 0.045;
const ENS_SCENARIOS = (mode) => (mode === 'instant'
  ? [
    { key: 'fast', label: tr('nepříznivý', 'unfavourable'), manning: 0.035, note: tr('menší drsnost údolí (n = 0,035)', 'lower valley roughness (n = 0.035)') },
    { key: 'slow', label: tr('příznivý', 'favourable'), manning: 0.065, note: tr('větší drsnost údolí (n = 0,065)', 'higher valley roughness (n = 0.065)') },
  ]
  : [
    { key: 'fast', label: tr('nepříznivý', 'unfavourable'), widthFactor: 10 ** (1 / 3), timeFactor: 10 ** (-2 / 3), manning: 0.035, note: tr('širší a rychlejší průlom, menší drsnost', 'wider and faster breach, lower roughness') },
    { key: 'slow', label: tr('příznivý', 'favourable'), widthFactor: 10 ** (-1 / 3), timeFactor: 10 ** (2 / 3), manning: 0.065, note: tr('užší a pomalejší průlom, větší drsnost', 'narrower and slower breach, higher roughness') },
  ]);
function startEnsemble() {
  const D = S.dambreak;
  if (!D?.hmax || !S.breakOpt) return;
  D.ens = {};
  const sc = ENS_SCENARIOS(S.breakOpt.mode);
  set({ ensemble: { running: true, k: 0, n: sc.length, t: 0, tEnd: S.breakOpt.hours * 3600, results: [] } });
  worker.postMessage({ type: 'ensemble', run: S.runId, opt: S.breakOpt, scenarios: sc }); // stejný krok výtoku, ať jdou kulminace porovnat
  status(() => tr('Počítám pásmo nejistoty (2 další simulace)…', 'Computing the uncertainty band (2 more simulations)…'), 'busy');
}
function onEnsembleResult(m) {
  const D = S.dambreak;
  if (!D?.ens) return;
  D.ens[m.key] = m;
  // dotáhnout budovy i pro území zaplavené jen v tomto scénáři
  if (D.tiles) { const ex = D.tracker.exclude; for (let i = 0; i < m.hmax.length; i++) if (m.hmax[i] > 0.05 && !(ex && ex[i]) && !D.initialWet[i]) queueTile(D, i); }
  publishEnsemble();
  if (m.k === m.n - 1) { set((s) => ({ ensemble: { ...s.ensemble, running: false } })); status(() => tr('Pásmo nejistoty spočteno.', 'Uncertainty band computed.'), 'ok'); }
}
/** Souhrn scénářů: kulminace, plocha, zasažené budovy a první zasažení. */
function publishEnsemble() {
  const D = S.dambreak, E = D?.ens;
  if (!E) return;
  const ex = reservoirCells(D), g = D.grid, cell = g.res * g.res;
  const info = store.get().breakInfo, outflow = store.get().outflow ?? [];
  const summarize = (key, label, note, a, series, breach, manning) => {
    let area = 0;
    for (let i = 0; i < a.hmax.length; i++) if (a.hmax[i] > 0.05 && !ex[i]) area += cell;
    let qmax = 0, tq = null;
    for (const [t, q] of series) if (q > qmax) { qmax = q; tq = t; }
    let n = 0, first = Infinity;
    if (D.tracker) for (const it of D.tracker.items) {
      if (it.src !== 'RÚIAN') continue;
      let d = 0, t = Infinity;
      for (const i of it.cells) { if (a.hmax[i] > d) d = a.hmax[i]; if (a.arrival[i] < t) t = a.arrival[i]; }
      if (d > 0.05) { n++; if (t < first) first = t; }
    }
    return { key, label, note, area, qmax, tq, buildings: n, first: isFinite(first) ? first : null, width: breach?.avgWidth, tf: breach?.failureTime, manning, series };
  };
  const rows = [];
  const sc = ENS_SCENARIOS(S.breakOpt.mode);
  const fast = E.fast, slow = E.slow;
  if (fast) rows.push(summarize('fast', sc[0].label, sc[0].note, fast, fast.series, fast.breach, sc[0].manning));
  rows.push(summarize('base', tr('základní', 'base'), tr('Froehlich 2008, n = 0,045', 'Froehlich 2008, n = 0.045'), D, outflow, info?.breach, MANNING));
  if (slow) rows.push(summarize('slow', sc[1].label, sc[1].note, slow, slow.series, slow.breach, sc[1].manning));
  set((s) => ({ ensemble: { ...s.ensemble, results: rows } }));
  if (P().view === 'unc') showBreakRaster('unc');
  updateProbeSeries();
}

// ---- šipky rychlosti proudění (přepínač ve vizualizaci)
/** Pole rychlostí k zobrazení: přehrávání → snímek v čase, okamžitá → poslední snímek, obálky → směr při max. rychlosti. */
function arrowField() {
  const D = S.dambreak;
  if (!D?.grid) return null;
  const view = P().view;
  if (view === 'play' && D.rec?.t.length && V3.playT != null) { const f = denseVel(D, frameIndex(D, V3.playT)); return { grid: D.grid, u: f.u, v: f.v }; }
  if ((view === 'h' || !D.vxAtMax) && D.u) return { grid: D.grid, u: D.u, v: D.v };
  if (D.vxAtMax) return { grid: D.grid, u: D.vxAtMax, v: D.vyAtMax };
  return null;
}
function redrawArrows() {
  const on = !!P().showVel && !!S.dambreak?.grid;
  if (on && !S.arrows) S.arrows = new ArrowLayer(arrowField).addTo(map);
  else if (!on && S.arrows) { map.removeLayer(S.arrows); S.arrows = null; }
  S.arrows?.redraw();
}
function setShowVel() { redrawArrows(); }

let drawingFrame = false;
async function onFrame(m) {
  const D = S.dambreak;
  if (!D?.grid) return;
  D.h = m.h; D.u = m.u; D.v = m.v; D.t = m.t;
  recordFrame(D, m.t, m.h, m.u, m.v);
  refreshProbes();
  publishBreak({ left: m.left ?? null, t: m.t });
  if (m.outflow.length > 1) set({ outflow: m.outflow.slice() });
  absorbFrame(D, m.t, m.h);
  if (D.tracker) publishObjects();
  if (!drawingFrame) { drawingFrame = true; await showBreakRaster('h'); drawingFrame = false; }
}
function onBreakDone(m) {
  Object.assign(S.dambreak, m);
  publishBreak({ left: m.left, t: m.t });
  setTimeout(setupPlayer, 0);
  refreshProbes();
  setBreakState('done');
  finishObjects(S.dambreak);
  set((s) => ({ params: { ...s.params, view: 'hmax' } }));
  showBreakRaster('hmax');
  const { limit, border } = m.left, km = S.breakOpt.downstreamKm, mil = (o) => fmt(o.volume / 1e6, 2);
  status(() => [
    tr('Simulace protržení dokončena.', 'Dam-break simulation finished.'),
    limit ? tr(`Za mez ${fmtKm(km)} odteklo ${mil(limit)} mil. m³.`, `${mil(limit)} M m³ flowed on past the ${fmtKm(km)} limit.`) : null,
    border ? tr(`Přes státní hranici odteklo ${mil(border)} mil. m³.`, `${mil(border)} M m³ flowed across the state border.`) : null,
    !limit && !border ? tr(`Vlna k mezi ${fmtKm(km)} nedošla.`, `The wave did not reach the ${fmtKm(km)} limit.`) : null,
  ].filter(Boolean).join(' '), 'ok');
}

// ================================================================ scénář: export, import, odkaz
// Scénář = hráz (existující nádrž podle id A05, nebo body osy ve WGS84), parametry, hladina,
// připnuté body a příznak, zda spustit simulaci protržení. V URL je v části za # jako
// čitelné parametry (n= nebo d=, h=, fb=, …), takže odkaz jde poslat a ručně upravit.
const SCENARIO_PARAMS = { damType: 'dt', height: 'h', freeboard: 'fb', res: 'r', side: 'sd', mode: 'm', res2d: 'r2', km: 'km', hours: 'hrs' };
const r6 = (v) => Math.round(v * 1e6) / 1e6;
function scenarioState() {
  const p = P();
  const sc = { v: 1, app: 'prehrady' };
  if (S.existing?.nazev || store.get().res?.existing) {
    const n = (store.get().nadrze ?? []).find((q) => q.nazev === (S.existing?.nazev ?? store.get().res?.existing?.nazev));
    if (n) sc.nadrz = { id: n.id, nazev: n.nazev };
  }
  if (!sc.nadrz && S.pts.length >= 2) sc.dam = S.pts.map((q) => [r6(q.lat), r6(q.lng)]);
  sc.params = Object.fromEntries(Object.keys(SCENARIO_PARAMS).map((k) => [k, p[k]]));
  if (S.level != null) sc.level = Math.round(S.level * 100) / 100;
  if (S.probes.length) sc.probes = S.probes.map((q) => [r6(q.ll.lat), r6(q.ll.lng)]);
  if (S.dambreak?.grid) sc.simulate = true;
  const c = map.getCenter();
  sc.view = [r6(c.lat), r6(c.lng), map.getZoom()];
  return sc;
}
function scenarioToHash(sc) {
  const q = new URLSearchParams();
  if (sc.nadrz) q.set('n', sc.nadrz.id);
  else if (sc.dam) q.set('d', sc.dam.map(([a, b]) => `${a},${b}`).join(';'));
  const usual = { ...DEFAULT_PARAMS, mode: usualFailure(S.existing?.typ_hraze ?? sc.params.damType) };
  for (const [k, short] of Object.entries(SCENARIO_PARAMS)) if (sc.params[k] != null && String(sc.params[k]) !== String(usual[k])) q.set(short, sc.params[k]);
  if (sc.level != null) q.set('lvl', sc.level);
  if (sc.probes?.length) q.set('p', sc.probes.map(([a, b]) => `${a},${b}`).join(';'));
  if (sc.simulate) q.set('sim', '1');
  if (sc.view) q.set('v', sc.view.join(','));
  return q.toString();
}
function hashToScenario(hash) {
  const q = new URLSearchParams(hash.replace(/^#/, ''));
  if (!q.has('n') && !q.has('d')) return null;
  const pts = (v) => v.split(';').map((t) => t.split(',').map(Number)).filter((a) => a.length === 2 && a.every(isFinite));
  const sc = { v: 1, params: {} };
  if (q.has('n')) sc.nadrz = { id: +q.get('n') };
  else sc.dam = pts(q.get('d'));
  for (const [k, short] of Object.entries(SCENARIO_PARAMS)) if (q.has(short)) sc.params[k] = q.get(short);
  if (q.has('lvl')) sc.level = +q.get('lvl');
  if (q.has('p')) sc.probes = pts(q.get('p'));
  if (q.get('sim') === '1') sc.simulate = true;
  if (q.has('v')) sc.view = q.get('v').split(',').map(Number);
  return sc;
}
let applyingScenario = false;
/** Zapíše scénář do adresy (bez nového záznamu v historii). */
function updateUrl() {
  if (applyingScenario) return;
  const h = S.res || S.pts.length >= 2 ? scenarioToHash(scenarioState()) : '';
  history.replaceState(null, '', h ? `#${h}` : location.pathname + location.search);
}
const waitFor = (pred, ms = 600000) => new Promise((res, rej) => {
  const t0 = Date.now();
  const tick = () => { if (pred()) res(); else if (Date.now() - t0 > ms) rej(fail(() => tr('časový limit', 'timeout'))); else setTimeout(tick, 300); };
  tick();
});
/** Obnoví scénář: hráz → zátopa → hladina → body → případně simulace protržení. */
async function applyScenario(sc) {
  if (!sc || (!sc.nadrz && !(sc.dam?.length >= 2))) throw fail(() => tr('Scénář neobsahuje hráz.', 'The scenario contains no dam.'));
  applyingScenario = true;
  if (store.get().v3.open) close3D(); // jiná hráz, předchozí pohled se nevrací
  try {
    // co scénář neuvádí, má výchozí hodnotu; porušení podle typu hráze
    const given = sc.params ?? {}, usual = { ...DEFAULT_PARAMS, mode: usualFailure(validParam('damType', given.damType)) };
    set((s) => ({ params: { ...s.params, ...Object.fromEntries(Object.keys(SCENARIO_PARAMS).map((k) => [k, validParam(k, given[k] ?? usual[k])])) } }));
    if (sc.nadrz) {
      await waitFor(() => store.get().nadrze, 30000);
      const n = store.get().nadrze.find((q) => q.id === sc.nadrz.id) ?? store.get().nadrze.find((q) => q.nazev === sc.nadrz.nazev);
      if (!n) throw fail(() => tr(`Nádrž ${sc.nadrz.nazev ?? sc.nadrz.id} v seznamu není.`, `Reservoir ${sc.nadrz.nazev ?? sc.nadrz.id} is not in the list.`));
      loadExisting(n);
    } else {
      if (S.drawing) finishDrawing(true);
      S.pts = sc.dam.map(([a, b]) => L.latLng(a, b));
      redrawDam();
      set({ tab: 'new' });
      map.fitBounds(L.latLngBounds(S.pts).pad(3));
      await compute();
    }
    const run = S.runId;
    await waitFor(() => S.res || store.get().status.kind === 'error' || S.runId !== run);
    if (!S.res || S.runId !== run) return;
    if (given.mode) setParam('mode', given.mode); // načtení existující nádrže nastavilo obvyklé porušení
    if (sc.level > 0) setLevel(sc.level); // 0 = starší odkaz na rybník bez kóty zásobního prostoru
    if (sc.view?.length === 3) map.setView([sc.view[0], sc.view[1]], sc.view[2]);
    for (const [a, b] of sc.probes ?? []) addProbe(L.latLng(a, b));
    if (sc.simulate) { await new Promise((r) => setTimeout(r, 300)); startBreak(); }
  } finally {
    applyingScenario = false;
    updateUrl();
  }
}
function exportScenario() {
  const sc = scenarioState();
  sc.saved = new Date().toISOString();
  sc.url = `${location.origin}${location.pathname}#${scenarioToHash(sc)}`;
  const name = (sc.nadrz?.nazev ?? tr('hraz', 'dam')).replace(/[^\p{L}\p{N}]+/gu, '_');
  download(`${tr('scenar', 'scenario')}_${name}.json`, JSON.stringify(sc, null, 2), 'application/json');
}
async function importScenario(file) {
  try {
    const sc = JSON.parse(await file.text());
    if (sc.app && sc.app !== 'prehrady') throw fail(() => tr('Soubor není scénář této aplikace.', 'The file is not a scenario of this application.'));
    await applyScenario(sc);
  } catch (e) { status(() => tr('Scénář nelze načíst: ', 'Cannot load the scenario: ') + e.message, 'error'); }
}
async function copyLink() {
  updateUrl();
  try { await navigator.clipboard.writeText(location.href); status(() => tr('Odkaz na scénář zkopírován do schránky.', 'Scenario link copied to the clipboard.'), 'ok'); }
  catch { status(() => tr('Odkaz je v adresním řádku prohlížeče.', 'The link is in the browser address bar.'), 'info'); }
}
function scenarioFromUrl() {
  const sc = hashToScenario(location.hash);
  if (sc) applyScenario(sc).catch((e) => status(() => tr('Scénář z odkazu nelze načíst: ', 'Cannot load the scenario from the link: ') + e.message, 'error'));
}

// ================================================================ mezipaměť DMR
async function refreshCache() { set({ cache: await cacheStats().catch(() => null) }); }
async function clearCache() { await clearTileCache(); refreshCache(); }

// ================================================================ jazyk
/**
 * Přepne jazyk. Rozhraní se překreslí samo (texty skládá až při vykreslení, viz say());
 * tady se obnoví jen to, co je hotové v mapě a v seznamech.
 */
function setLang(l) {
  applyLang(l);
  if (!map) return;
  buildLayerControl();
  redrawDam(); // popisky lomů a upozornění u profilu
  const D = S.dambreak;
  if (D?.tracker) publishObjects(P().view === 'play' ? V3.playT : null);
  if (D?.ens) publishEnsemble();
  refreshProbes(); // i text sondy pod kurzorem
}

// ================================================================ veřejné rozhraní
export const engine = {
  init(mapEl) {
    if (map) return;
    initMap(mapEl);
    initWorker();
    loadNadrze();
    refreshCache();
    scenarioFromUrl();
    window.addEventListener('hashchange', scenarioFromUrl); // vložený jiný odkaz bez načtení stránky
    setInterval(refreshCache, 60000);
    window.__app = { S, get map() { return map; }, V3, store, setDam: (pts) => { S.pts = pts.map((p) => L.latLng(p)); redrawDam(); map.fitBounds(L.latLngBounds(S.pts).pad(3)); } };
  },
  invalidateSize: () => map?.invalidateSize(),
  // hráz
  startDrawing, finishDrawing, cancelDrawing: () => finishDrawing(true), undoPoint, clearDam, compute, restoreDesign, loadExisting,
  compareHeights, applyHeight, canCompareHigher: (d) => d.why === 'range' && heightRange() > d.top + 0.5, heightOption: (d, h, fb) => heightOption(heightBase(d), h, fb), heightOptions: (d, fb) => heightOptions(heightBase(d), d.top, fb),
  paramsChanged: () => scheduleProfile(), hoverProfile,
  damTypeChanged: () => { setParam('mode', usualFailure(P().damType)); scheduleProfile(); },
  // nádrž
  setLevel, setSharp: () => { if (S.res) { drawReservoir(); schedule3D(); } }, exportCsv, exportGeojson, impacts,
  // plnění a přítoky
  stationChanged: updateMzpFromStation, areaChanged: updateMzpFromStation, mzpChanged: updateFillEstimate, resetClimate, simulateFill, selectTok,
  // protržení
  startBreak, pauseBreak, resumeBreak, resetBreak, followFurther, modelRes, showWave, setView, breakImpacts, focusObject, exportObjects, setShowVel, selectProbeSeries, startEnsemble,
  // scénář
  exportScenario, importScenario, copyLink,
  // sonda, 3D, přehrávač
  toggleRivers, setProbeMode, clearProbes, attach3D, open3D: () => open3D(), close3D, viewDam, set3DTexture, draw3DLines, update3DWater, setExaggeration,
  togglePlayback, seek,
  clearCache, setLang,
};

// Engine drží mapu, worker a stav mimo React – při změně modulu za vývoje celou stránku načíst znovu.
if (import.meta.hot) import.meta.hot.decline();
