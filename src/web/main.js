import L from 'leaflet';
import { toJtsk, toWgs } from '../core/crs.js';
import { Grid } from '../core/grid.js';
import { atLevel } from '../core/reservoir.js';
import { queryLayer } from '../data/cuzkVector.js';
import { floodedBuildings, estimatePeople, areaByMunicipality, summarizeBuildings, ZPUSOB_VYUZITI } from '../core/impacts.js';
import { loadStations, watershedAt, siteArea, loadDaily, dailyAvailable } from '../data/hydro.js';
import { cacheStats, clearTileCache } from '../data/tileCache.js';
import { pickAnalogStations, transferCharacteristics, mzp, fillDaysFromMean, fillingStatistics } from '../core/inflow.js';
import { renderGrid, canvasUrl, depthColor, timeColor, gridPixelMap, CanvasOverlay } from './overlay.js';
import { lineChart, histogram, profileChart } from './charts.js';
import { DemProvider } from '../data/demProvider.js';
import { profilePoints, analyzeDamProfile } from '../core/damProfile.js';
import { findDamSegment, tributarySummary, flowAcross } from '../core/riverNet.js';
import { loadNet, geomsInBBox, geomsOf } from '../data/riverData.js';
import { distKm } from '../core/inflow.js';
import { refineFlood, shorelines } from '../core/shoreline.js';

const $ = (id) => document.getElementById(id);
const fmt = (v, d = 0) => (v == null || !isFinite(v) ? '–' : v.toLocaleString('cs-CZ', { minimumFractionDigits: d, maximumFractionDigits: d }));
const status = (m) => { $('status').textContent = m; };

// ---------------------------------------------------------------- mapa
const map = L.map('map', { zoomControl: true }).setView([49.8, 15.5], 8);
const cuzk = (svc) => `https://ags.cuzk.gov.cz/arcgis1/rest/services/${svc}/MapServer/tile/{z}/{y}/{x}`;
const base = {
  'OpenStreetMap': L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }),
  'ČÚZK – Základní topografická mapa': L.tileLayer(cuzk('ZTM_WM'), { maxZoom: 19, attribution: '© ČÚZK' }),
  'ČÚZK – Ortofoto': L.tileLayer(cuzk('ORTOFOTO_WM'), { maxZoom: 20, attribution: '© ČÚZK' }),
};
base['ČÚZK – Základní topografická mapa'].addTo(map);
const hillshade = L.tileLayer.wms('https://ags.cuzk.gov.cz/arcgis2/services/dmr5g/ImageServer/WMSServer', {
  layers: 'dmr5g:GrayscaleHillshade', format: 'image/png', transparent: true, opacity: 0.35, attribution: '© ČÚZK DMR 5G',
});
// Veřejná vodní síť ČÚZK (ZABAGED – vodní tok, vodní plocha); služba kreslí až od ~1 : 190 000
const waterWms = L.tileLayer.wms('https://ags.cuzk.gov.cz/arcgis/services/ZABAGED_POLOHOPIS/MapServer/WMSServer', {
  layers: '12,50', format: 'image/png', transparent: true, version: '1.3.0', attribution: '© ČÚZK ZABAGED', minZoom: 11,
});
// Vrstevnice ZABAGED (interval 1 m, odvozené z DMR 5G) – jen pro vizuální srovnání s břehovou čarou
const contourWms = L.tileLayer.wms('https://ags.cuzk.gov.cz/arcgis/services/ZABAGED_VRSTEVNICE/MapServer/WMSServer', {
  layers: '0', format: 'image/png', transparent: true, version: '1.3.0', attribution: '© ČÚZK ZABAGED', minZoom: 16, maxZoom: 20,
});
// vodní toky DIBAVOD z místních dat – kreslení viz drawRivers níže
const riversLayer = L.layerGroup();
const overlays = { 'Stínovaný reliéf DMR 5G': hillshade, 'Vodní toky DIBAVOD (místní data, od zoomu 10)': riversLayer, 'Vodní síť ZABAGED (ČÚZK, od zoomu 11)': waterWms, 'Vrstevnice ZABAGED 1 m (ČÚZK, od zoomu 16)': contourWms };
const layerCtl = L.control.layers(base, overlays).addTo(map);
// síť přítoků pod zátopou a vlnou (overlayPane má z-index 400)
map.createPane('trib').style.zIndex = 380;
map.createPane('rivers').style.zIndex = 370;
L.control.scale({ imperial: false }).addTo(map);

// ---------------------------------------------------------------- vodní toky DIBAVOD z místních dat
// Náhrada WMS ZABAGED pro statický web: kreslí se ze stejných dat jako analýza přítoků
// (public/data/toky), jen dlaždice ve výřezu; drobné toky až při větším přiblížení.
const riverRenderer = L.canvas({ padding: 0.3, tolerance: 4, pane: 'rivers' });
const RV = { seq: 0, ll: new Map() };
const riverMinOrder = (z) => (z >= 13 ? 1 : z >= 12 ? 2 : z >= 11 ? 3 : 4);
async function drawRivers() {
  if (!map.hasLayer(riversLayer)) return;
  const seq = ++RV.seq, z = map.getZoom();
  if (z < 10) { riversLayer.clearLayers(); return; }
  const b = map.getBounds();
  const c = [b.getSouthWest(), b.getNorthWest(), b.getNorthEast(), b.getSouthEast()].map((p) => toJtsk(p.lng, p.lat));
  const bbox = [Math.min(...c.map((p) => p[0])), Math.min(...c.map((p) => p[1])), Math.max(...c.map((p) => p[0])), Math.max(...c.map((p) => p[1]))];
  let net, geoms;
  try { [net, geoms] = await Promise.all([loadNet(), geomsInBBox(bbox)]); } catch (e) { status('Vodní toky DIBAVOD nejsou k dispozici: ' + e.message); return; }
  if (seq !== RV.seq) return;
  if (RV.ll.size > 150000) RV.ll.clear(); // převedené souřadnice: strop paměti
  const mo = riverMinOrder(z), byTok = new Map();
  for (const [sg, coords] of geoms) {
    const so = net.strahler[sg];
    if (so < mo) continue;
    let ll = RV.ll.get(sg);
    if (!ll) { ll = coords.map(([x, y]) => { const [lon, lat] = toWgs(x, y); return [lat, lon]; }); RV.ll.set(sg, ll); }
    const t = net.tok[sg];
    let g = byTok.get(t);
    if (!g) byTok.set(t, (g = { parts: [], so: 0 }));
    g.parts.push(ll); g.so = Math.max(g.so, so);
  }
  riversLayer.clearLayers();
  for (const [t, g] of byTok) {
    L.polyline(g.parts, { renderer: riverRenderer, color: '#1565c0', weight: 0.5 + g.so * 0.45, opacity: 0.8 })
      .bindTooltip(`${net.tokName[t] || 'bezejmenný tok'} · Strahlerův řád ${g.so}`, { sticky: true })
      .addTo(riversLayer);
  }
}
map.on('moveend', drawRivers);
map.on('overlayadd', (e) => { if (e.layer === riversLayer) drawRivers(); });

const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
const S = { pts: [], drawing: false, line: null, res: null, level: null, overlay: null, buildings: null, spillMarker: null, dambreak: null };

// ---------------------------------------------------------------- kreslení hráze
// Pozn.: vrstvy hráze jsou neinteraktivní – dříve se při každém pohybu myši znovu
// vytvářela čára pod kurzorem, takže druhé kliknutí trefilo jiný DOM prvek než první
// a prohlížeč dvojklik vůbec nevyvolal. Dvojklik proto navíc detekujeme sami.
const damLayer = L.layerGroup().addTo(map);
const NOINT = { interactive: false, bubblingMouseEvents: false };
function redrawDam(tmp) {
  damLayer.clearLayers();
  const pts = tmp ? [...S.pts, tmp] : S.pts;
  if (pts.length > 1) L.polyline(pts, { color: '#c4312b', weight: 4, ...NOINT }).addTo(damLayer);
  if (tmp && S.pts.length) L.polyline([S.pts[S.pts.length - 1], tmp], { color: '#c4312b', weight: 2, dashArray: '4 4', ...NOINT }).addTo(damLayer);
  S.pts.forEach((p, i) => {
    const mk = L.circleMarker(p, { radius: 4, color: '#c4312b', fillOpacity: 1, ...NOINT }).addTo(damLayer);
    if (!S.existing && i > 0 && i < S.pts.length - 1) mk.bindTooltip(`lom ${i}`, { permanent: true, direction: 'right', className: 'vertex-tip', offset: [6, 0] });
  });
  $('btn-compute').disabled = S.pts.length < 2 || S.drawing;
  scheduleProfile(tmp);
}
function startDrawing() {
  S.drawing = true; S.pts = []; S.lastClick = null; S.existing = null;
  resetAll();
  $('btn-draw').classList.add('active');
  $('btn-draw').textContent = 'Dokončit hráz (dvojklik / Enter)';
  map.doubleClickZoom.disable();
  map.getContainer().style.cursor = 'crosshair';
  redrawDam();
}
function finishDrawing(cancel = false) {
  if (!S.drawing) return;
  S.drawing = false;
  // dvojklik přidal stejný bod dvakrát – duplicitu odstraníme
  while (S.pts.length > 1 && map.latLngToContainerPoint(S.pts.at(-1)).distanceTo(map.latLngToContainerPoint(S.pts.at(-2))) < 6) S.pts.pop();
  if (cancel || S.pts.length < 2) S.pts = [];
  $('btn-draw').classList.remove('active');
  $('btn-draw').textContent = 'Nakreslit hráz';
  map.getContainer().style.cursor = '';
  setTimeout(() => map.doubleClickZoom.enable(), 300); // ať dvojklik ukončení nezazoomuje
  redrawDam();
}
$('btn-draw').onclick = () => (S.drawing ? finishDrawing() : startDrawing());
map.on('click', (e) => {
  if (!S.drawing) return;
  const t = performance.now(), p = e.containerPoint;
  if (S.lastClick && t - S.lastClick.t < 450 && p.distanceTo(S.lastClick.p) < 8) { S.lastClick = null; finishDrawing(); return; }
  S.lastClick = { t, p };
  S.pts.push(e.latlng);
  redrawDam();
});
map.on('dblclick', () => finishDrawing());
map.on('mousemove', (e) => { if (S.drawing && S.pts.length) redrawDam(e.latlng); });
document.addEventListener('keydown', (e) => {
  if (!S.drawing || e.target.closest('input,select,textarea')) return;
  if (e.key === 'Enter') finishDrawing();
  else if (e.key === 'Escape') finishDrawing(true);
  else if (e.key === 'Backspace') { S.pts.pop(); redrawDam(); e.preventDefault(); }
});
$('btn-clear').onclick = () => { finishDrawing(true); S.pts = []; redrawDam(); resetAll(); };

// ---------------------------------------------------------------- profil terénu pod osou
const dem = new DemProvider({ maxTilesInMemory: 40 });
let profSeq = 0, profPending = null, profBusy = false;
const hoverMk = L.circleMarker([0, 0], { radius: 6, color: '#111', weight: 2, fillColor: '#fff', fillOpacity: 1, interactive: false });
function scheduleProfile(tmp) {
  profPending = { tmp };
  if (!profBusy) runProfile();
}
async function runProfile() {
  profBusy = true;
  while (profPending) {
    const { tmp } = profPending; profPending = null;
    const ll = tmp ? [...S.pts, tmp] : S.pts;
    if (ll.length < 2) { $('profile-wrap').hidden = true; continue; }
    const seq = ++profSeq;
    const line = ll.map((p) => toJtsk(p.lng, p.lat));
    const res = Math.max(2, +$('in-res').value);
    const prof = profilePoints(line, res, 800);
    try {
      const z = await dem.sampleAt(prof, res);
      if (seq !== profSeq) continue;
      prof.forEach((p, i) => { p.z = z[i]; });
      drawProfile(line, prof, tmp ? S.pts.length - 1 : null);
    } catch (err) {
      $('prof-sum').textContent = 'Profil se nepodařilo načíst: ' + err.message;
    }
  }
  profBusy = false;
}
function drawProfile(line, prof, fixedVertex) {
  if (S.existing) { $('profile-wrap').hidden = true; return; } // osa existující hráze vede po koruně
  const an = analyzeDamProfile(line, prof, { damHeight: +$('in-height').value, freeboard: +$('in-freeboard').value });
  $('profile-wrap').hidden = false;
  if (!an.segments.length) { $('prof-sum').textContent = ''; $('chart-profile').innerHTML = ''; }
  else {
    $('prof-sum').innerHTML = `Pata <b>${fmt(an.zFoot, 1)}</b> · koruna <b>${fmt(an.crestLevel, 1)}</b> m n. m. · délka osy ${fmt(prof.at(-1).s)} m, v koruně ${fmt(an.crestLength)} m · ${an.segments.length} ${an.segments.length === 1 ? 'segment' : an.segments.length < 5 ? 'segmenty' : 'segmentů'}`
      + (an.segments.length > 1 ? `<br>${an.segments.map((s, k) => `S${k + 1}: ${fmt(s.len)} m, max ${fmt(s.hmax, 1)} m`).join(' · ')}` : '');
    const sFixed = fixedVertex != null ? an.vertices[fixedVertex].s : null;
    profileChart($('chart-profile'), prof, an, {
      sFixed, freeboard: +$('in-freeboard').value,
      onHover: (i) => {
        if (i == null) { hoverMk.remove(); return; }
        hoverMk.setLatLng(toWgs(prof[i].x, prof[i].y).reverse()).addTo(map);
      },
    });
  }
  $('prof-warn').innerHTML = an.warnings.map((w) => `<div class="warn ${w.level}">${w.text}</div>`).join('');
}
for (const id of ['in-height', 'in-freeboard', 'in-res']) $(id).addEventListener('input', () => scheduleProfile());

/**
 * Úplný reset při nové hrázi (nakreslení, výběr existující nádrže, nový výpočet, Smazat):
 * zahodí výsledky, vrstvy, obsah panelů, simulaci i její záznam, 3D, sondy a ve workeru
 * nádrž, simulaci a syntetické dno. Nové číslo běhu (S.runId) zneplatní všechny ještě
 * běžící asynchronní úlohy a pozdní zprávy workeru předchozí hráze.
 */
S.runId = 0;
function resetAll() {
  S.runId++;
  worker.postMessage({ type: 'clear', run: S.runId });
  // časovače a rozpracované kreslení
  clearTimeout(sharpTimer); sharpSeq++; clearTimeout(V3.timer); renderPending = false;
  // mapové vrstvy
  if (S.tribLayer) layerCtl.removeLayer(S.tribLayer);
  for (const k of ['overlay', 'buildings', 'spillMarker', 'tribLayer', 'shoreLayer']) if (S[k]) {
    if (typeof S[k]._url === 'string') URL.revokeObjectURL(S[k]._url);
    map.removeLayer(S[k]); S[k] = null;
  }
  hoverMk.remove();
  for (const p of S.probes ?? []) map.removeLayer(p.mk);
  S.probes = [];
  legend.update('', []);
  // stav výpočtů
  Object.assign(S, {
    res: null, level: null, resCells: null, sharp: null, fine: null, existing: null, flow: null,
    ws: null, analogs: null, trib: null, tribSel: null, tribByTok: null, dambreak: null,
  });
  // přehrávač, 3D a jejich mezipaměti
  stopPlayback(); V3.playT = null; V3.dcache = []; V3.maps = new Map(); V3.surf = null; V3.hover = null;
  V2.D = null;
  $('v3-player').hidden = true;
  if (!$('view3d').hidden) { $('view3d').hidden = true; V3.seq++; }
  if (V3.view) { V3.view.dispose(); V3.view = null; }
  $('v3-labels').innerHTML = '';
  // panely: skrýt a vyprázdnit, ať se nikde neukáže výsledek předchozí hráze
  for (const id of ['p-res', 'p-imp', 'p-fill', 'p-break', 'profile-wrap', 'view-wrap', 'btn-break-imp']) $(id).hidden = true;
  for (const id of ['warnings', 'tbl-res', 'chart-hav', 'impacts', 'ws-info', 'trib-sum', 'trib-list', 'trib-st', 'in-station', 'fill-res', 'chart-fill', 'break-info', 'chart-break', 'break-imp']) $(id).innerHTML = '';
  $('in-area').value = ''; $('in-mzp').value = '';
  $('in-view').value = 'hmax';
  setBreakState('idle');
  $('btn-compute').disabled = false; $('btn-exist').disabled = false;
  status('Nová hráz – výsledky předchozí byly zahozeny.');
}
/** Vrátí funkci, která řekne, zda úloha spuštěná teď ještě patří k aktuální hrázi. */
const current = () => { const r = S.runId; return () => r === S.runId; };

// ---------------------------------------------------------------- existující nádrže (DIBAVOD A05)
fetch(`${import.meta.env.BASE_URL}data/nadrze.json`).then((r) => r.json()).then((list) => {
  const ok = list.filter((n) => n.kota_zas && n.obj_stal != null && n.obj_zas != null || n.obj_celk)
    .sort((a, b) => a.nazev.replace(/^(VD|ČEZ VE - VD)\s+/i, '').localeCompare(b.nazev.replace(/^(VD|ČEZ VE - VD)\s+/i, ''), 'cs'));
  S.nadrze = ok;
  $('in-exist').innerHTML = '<option value="">– vyberte nádrž –</option>' + ok.map((n, i) => `<option value="${i}">${n.nazev.replace(/^(VD|ČEZ VE - VD)\s+/i, '')} (${n.tok}) – ${fmt((n.obj_stal ?? 0) + (n.obj_zas ?? 0) || n.obj_celk, 1)} mil. m³</option>`).join('');
}).catch(() => { $('in-exist').innerHTML = '<option value="">seznam nádrží není k dispozici</option>'; });
$('btn-exist').onclick = () => {
  const n = S.nadrze?.[+$('in-exist').value];
  if (!n || $('in-exist').value === '') return;
  if (S.drawing) finishDrawing(true);
  resetAll();
  S.pts = []; S.damLine = null; redrawDam(); // osa předchozí hráze pryč, nová přijde ze ZABAGED
  S.existing = { pending: true };
  map.setView(toWgs(n.x, n.y).reverse(), 14);
  // absolutní adresa dat: worker leží v assets/, relativní cesta by se odvodila od něj
  worker.postMessage({ type: 'existing', nadrz: n, run: S.runId, dataBase: new URL(`${import.meta.env.BASE_URL}data/`, location.href).href });
  status(`Připravuji nádrž ${n.nazev}…`);
  S.t0 = performance.now();
  // tlačítka zůstávají aktivní: nová volba výpočet předchozí hráze přeruší (resetAll)
};

// ---------------------------------------------------------------- výpočet zátopy
$('btn-compute').onclick = async () => {
  resetAll();
  const damLine = S.pts.map((p) => toJtsk(p.lng, p.lat));
  const side = $('in-side').value;
  S.existing = null;
  S.damLine = damLine;
  S.t0 = performance.now();
  // automatická strana: směr toku přes osu hráze ze sítě DIBAVOD (když tok osu kříží)
  S.flow = null;
  const ok = current();
  if (side === 'auto') {
    status('Zjišťuji směr toku (DIBAVOD)…');
    try { S.flow = await damFlow(damLine); } catch (e) { console.warn('směr toku', e); }
  }
  if (!ok()) return; // mezitím jiná hráz
  worker.postMessage({
    type: 'reservoir', damLine, run: S.runId,
    opt: { damHeight: +$('in-height').value, res: +$('in-res').value, side: side === 'auto' ? 'auto' : +side, flow: S.flow ? { up: S.flow.up, down: S.flow.down } : undefined },
  });
  status('Počítám…');
};

/** Směr toku přes osu hráze podle DIBAVOD: tok, který osa kříží (s největším povodím). */
async function damFlow(damLine) {
  const net = await loadNet();
  const xs = damLine.map((p) => p[0]), ys = damLine.map((p) => p[1]);
  const near = await geomsInBBox([Math.min(...xs) - 300, Math.min(...ys) - 300, Math.max(...xs) + 300, Math.max(...ys) + 300]);
  const mid = damLine[Math.floor(damLine.length / 2)];
  const ds = findDamSegment(net, near, damLine, mid, 0); // jen skutečné křížení
  if (!ds?.crossing) return null;
  return flowAcross(net, near, ds.seg, damLine);
}

worker.onmessage = async (e) => {
  const m = e.data;
  if (m.run != null && m.run !== S.runId) return; // zpráva k předchozí hrázi
  if (m.type === 'status') status(m.msg);
  else if (m.type === 'error') { status('Chyba: ' + m.msg); $('btn-exist').disabled = false; setBreakState(S.dambreak?.grid ? 'paused' : 'idle'); $('btn-compute').disabled = false; }
  else if (m.type === 'reservoir') onReservoir(m);
  else if (m.type === 'dambreak-init') onBreakInit(m);
  else if (m.type === 'frame') onFrame(m);
  else if (m.type === 'dambreak-done') onBreakDone(m);
  else if (m.type === 'dambreak-paused') onBreakPaused(m);
  else if (m.type === 'dambreak-reset') onBreakReset();
  else if (m.type === 'progress') onProgress(m);
};

function onReservoir(m) {
  $('btn-compute').disabled = false; $('btn-exist').disabled = false;
  S.res = { grid: new Grid(m.grid), levels: m.levels, order: m.order, ...m.result };
  const r = S.res;
  if (m.existing) {
    S.existing = m.existing;
    S.damLine = m.damLine;
    S.pts = m.damLine.map(([x, y]) => L.latLng(toWgs(x, y).reverse()));
    redrawDam();
  }
  setTimeout(showCacheInfo, 3000);
  status(`Zátopa spočtena za ${fmt((performance.now() - S.t0) / 1000, 1)} s (DMR ${r.grid.res} m, ${fmt(r.grid.width * r.grid.height / 1e6, 1)} mil. buněk).`);
  $('p-res').hidden = false; $('p-imp').hidden = false; $('p-fill').hidden = false; $('p-break').hidden = false;
  const lvl = $('in-level');
  lvl.min = r.curve.h[0]; lvl.max = r.maxLevel;
  S.level = Math.min(r.crestLevel - +$('in-freeboard').value, r.maxLevel);
  const w = [];
  if (S.existing) {
    const e = S.existing, o = e.official;
    S.level = Math.min(o.kota_zas ?? e.ref.level, r.maxLevel);
    // tížné (betonové, zděné) hráze se porušují náhle, sypané postupně
    $('in-mode').value = /beton|zdiv/i.test(e.typ_hraze ?? '') ? 'instant' : 'overtopping';
    const pct = (a, b) => (b ? `${a >= b ? '+' : ''}${fmt((a - b) / b * 100, 1)} %` : '');
    w.push(`<div class="exist-info"><b>${e.nazev}</b> (${e.tok}) – ${e.typ_hraze ?? ''}, hráz ${fmt(e.vyska_hraze, 1)} m.<table class="stats">
      <tr><td>Hladina v DMR (sken)</td><td>${fmt(e.zs, 2)} m n. m.</td></tr>
      <tr><td>Kóty stálé / zásobní / ovl. retence</td><td>${fmt(o.kota_stal, 1)} / ${fmt(o.kota_zas, 1)} / ${fmt(o.kota_ovl, 1)}</td></tr>
      <tr><td>Syntetické dno u hráze</td><td>${fmt(e.bed, 1)} m n. m. (hloubka ${fmt(e.fit.Dd, 1)} m, tvar b = ${fmt(e.fit.b, 2)})</td></tr>
      <tr><td>Objem při ${fmt(e.ref.level, 1)} – model / DIBAVOD</td><td>${fmt(e.modelVolumeRef / 1e6, 3)} / ${fmt(e.ref.volume / 1e6, 3)} mil. m³ ${pct(e.modelVolumeRef, e.ref.volume)}</td></tr>
      ${e.modelAreaZas ? `<tr><td>Plocha při kótě zás. prostoru</td><td>${fmt(e.modelAreaZas / 1e4, 1)} / ${fmt(e.officialAreaZas / 1e4, 1)} ha ${pct(e.modelAreaZas, e.officialAreaZas)}</td></tr>` : ''}
    </table><span class="hint">Dno je odhad: kalibrováno na objem ${e.ref.what}, tvar podle vzdálenosti od hráze a od břehu.</span></div>`);
    for (const t of e.warnings) w.push(t);
  }
  lvl.value = S.level;
  if (r.spill) {
    w.push(`Voda při hladině <b>${fmt(r.spill.level, 2)} m n. m.</b> přetéká mimo nádrž (obtékání hráze nebo sedlo do jiného údolí) – viz červený bod. Prodlužte hráz nebo snižte korunu.`);
    S.spillMarker = L.circleMarker(toWgs(...r.spill.xy).reverse(), { radius: 8, color: '#c4312b', weight: 3, fill: false }).addTo(map).bindTooltip('přeliv');
  }
  if (!r.dam.leftTied || !r.dam.rightTied) w.push(`Konec hráze (${!r.dam.leftTied ? 'začátek' : ''}${!r.dam.leftTied && !r.dam.rightTied ? ' i ' : ''}${!r.dam.rightTied ? 'konec' : ''}) leží pod korunou – hráz není zavázaná do svahu.`);
  if (!r.complete) w.push('Zátopa dosáhla okraje dostupných dat (hranice ČR nebo paměťový limit) – výsledek je neúplný.');
  $('warnings').innerHTML = w.map((t) => `<div class="warn">${t}</div>`).join('');
  updateLevel();
  setupFilling();
  if (m.existing) setTimeout(() => { if (S.overlay) map.fitBounds(S.overlay.getBounds(), { maxZoom: 15 }); }, 800);
}

$('in-level').oninput = () => { S.level = +$('in-level').value; updateLevel(); };

let renderPending = false;
function updateLevel() {
  const r = S.res, h = S.level;
  const at = atLevel(r.curve, h);
  $('lbl-level').textContent = fmt(h, 2);
  $('tbl-res').innerHTML = [
    [S.existing ? 'Dno u hráze (syntetické)' : 'Pata hráze (koryto)', `${fmt(r.zFoot, 2)} m n. m.`],
    ['Koruna hráze', `${fmt(r.crestLevel, 2)} m n. m.`],
    ['Max. hladina bez přelivu', `${fmt(r.maxLevel, 2)} m n. m.`],
    ['Hloubka u hráze', `${fmt(h - r.zFoot, 1)} m`],
    ['Zatopená plocha', `${fmt(at.area / 1e4, 1)} ha`],
    ['Objem nádrže', `${fmt(at.volume / 1e6, 3)} mil. m³`],
    ['Délka hráze v koruně', `${fmt(r.dam.crestLength)} m`],
    ...(S.existing ? [] : [['Objem sypané hráze (orient.)', `${fmt(r.dam.fillVolume / 1e6, 2)} mil. m³`]]),
    ...(S.existing ? [] : [['Strana nádrže', {
      flow: `proti proudu${S.flow?.name ? ` (${S.flow.name})` : ''} – směr toku DIBAVOD`,
      spill: 'z terénu (kam voda neodteče)', 'terrain-tie': 'z terénu (výše položená strana) – ověřte',
    }[r.sideMethod] ?? 'zadaná ručně']]),
  ].map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join('');
  lineChart($('chart-hav'), {
    x: r.curve.h, xLabel: 'hladina [m n. m.]', marker: h, xFmt: (v) => fmt(v),
    series: [
      { y: r.curve.area.map((a) => a / 1e4), color: '#2a9d8f', label: 'plocha [ha]' },
      { y: r.curve.volume.map((v) => v / 1e6), color: '#1f63c6', label: 'objem [mil. m³]', axis: 'right' },
    ],
  });
  if (!renderPending) { renderPending = true; requestAnimationFrame(() => { renderPending = false; drawReservoir(); }); }
  refreshProbes();
}

async function drawReservoir() {
  const r = S.res, h = S.level, z = r.grid.data, lev = r.levels;
  // obálka zatopených buněk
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
  if (S.level !== h) { URL.revokeObjectURL(url); return; }
  clearTimeout(sharpTimer);
  if ($('in-sharp').checked) sharpTimer = setTimeout(drawSharp, 250); // ostrý okraj až po dotažení posuvníku
  if (S.overlay) { URL.revokeObjectURL(S.overlay._url); map.removeLayer(S.overlay); }
  S.overlay = L.imageOverlay(url, bounds, { opacity: 0.85 }).addTo(map);
  S.overlay._url = url;
  S.overlay.bringToFront();
  legend.update('Hloubka nádrže', [0.1, 0.33, 0.66, 1].map((f) => [depthColor(f * dmax, dmax), `${fmt(f * dmax, 1)} m`]));
}

// ---------------------------------------------------------------- ostrý okraj zátopy (DMR 5G 2 m)
let sharpTimer = null, sharpSeq = 0;
const shoreRenderer = L.canvas({ padding: 0.3 });
const FINE_RES = 2, FINE_MAX_CELLS = 9e6;
async function drawSharp() {
  const r = S.res, h = S.level;
  if (!r || !S.resCells || S.dambreak?.grid) return;
  const seq = ++sharpSeq;
  const [c0, r0, c1, r1] = S.resCells, g = r.grid;
  const pad = 2 * g.res;
  const bb = [g.xmin + c0 * g.res - pad, g.ymax - (r1 + 1) * g.res - pad, g.xmin + (c1 + 1) * g.res + pad, g.ymax - r0 * g.res + pad];
  const cells = ((bb[2] - bb[0]) / FINE_RES) * ((bb[3] - bb[1]) / FINE_RES);
  let fine;
  if (cells > FINE_MAX_CELLS) {
    fine = g; // velká nádrž: jen subpixelová břehová čára z hrubé mřížky
  } else {
    const have = S.fine && S.fine.bbox[0] <= bb[0] && S.fine.bbox[1] <= bb[1] && S.fine.bbox[2] >= bb[2] && S.fine.bbox[3] >= bb[3];
    if (!have) {
      // s rezervou 300 m, ať se při zvedání hladiny nestahuje znovu
      const big = [bb[0] - 300, bb[1] - 300, bb[2] + 300, bb[3] + 300];
      const use = ((big[2] - big[0]) * (big[3] - big[1])) / FINE_RES ** 2 <= FINE_MAX_CELLS ? big : bb;
      status('Načítám DMR 5G (2 m) pro okraj zátopy…');
      try {
        S.fine = { grid: await dem.getGrid(use, FINE_RES, (d, t) => status(`DMR 5G pro okraj ${d}/${t}`)), bbox: use };
      } catch (e) { status('DMR 5G se nepodařilo načíst: ' + e.message); return; }
      status('Okraj zátopy zpřesněn podle DMR 5G (2 m).');
    }
    fine = S.fine.grid;
  }
  if (seq !== sharpSeq || S.level !== h || S.res !== r) return;
  const rf = refineFlood(fine, g, r.levels, h, { carvedBelow: S.existing?.zs });
  const lines = shorelines(fine, rf.depth, rf.z, h);
  const dmax = h - r.zFoot;
  const { canvas, bounds } = renderGrid(fine, (i) => (rf.depth[i] > 0 ? depthColor(rf.depth[i], dmax) : null), null, 2600);
  const url = await canvasUrl(canvas);
  if (seq !== sharpSeq || S.level !== h || S.dambreak?.grid) { URL.revokeObjectURL(url); return; }
  if (S.overlay) { URL.revokeObjectURL(S.overlay._url); map.removeLayer(S.overlay); }
  S.overlay = L.imageOverlay(url, bounds, { opacity: 0.85 }).addTo(map);
  S.overlay._url = url;
  if (S.shoreLayer) map.removeLayer(S.shoreLayer);
  S.shoreLayer = L.polyline(lines.filter((l) => l.length > 2).map((l) => l.map(([x, y]) => toWgs(x, y).reverse())),
    { color: '#08306b', weight: 1.3, opacity: 0.9, renderer: shoreRenderer, interactive: false }).addTo(map);
  S.sharp = { grid: fine, depth: rf.depth, z: rf.z, h, area: rf.area };
  const at = atLevel(r.curve, h);
  $('tbl-res').insertAdjacentHTML('beforeend', `<tr><td>Plocha s okrajem z ${fine === g ? 'subpixelové čáry' : 'DMR 5G 2 m'}</td><td>${fmt(rf.area / 1e4, 1)} ha (${rf.area >= at.area ? '+' : ''}${fmt((rf.area / at.area - 1) * 100, 1)} %)</td></tr>`);
  refreshProbes();
}
$('in-sharp').onchange = () => { if (S.res) drawReservoir(); };

// ---------------------------------------------------------------- sonda hloubky pod kurzorem
const probeCtl = L.control({ position: 'topright' });
probeCtl.onAdd = () => {
  const d = L.DomUtil.create('div', 'probe-ctl');
  d.innerHTML = `<div class="probe-head"><b>Sonda</b>
    <button id="btn-probe" title="Kliknutím do mapy připnete bod s hloubkou">Připínat body</button>
    <button id="btn-probe-clear" title="Smazat připnuté body">✕</button></div><div id="probe-out" class="probe-out">Najeďte kurzorem na nádrž nebo údolí.</div>`;
  L.DomEvent.disableClickPropagation(d);
  return d;
};
probeCtl.addTo(map);
S.probes = [];
function setProbeMode(on) {
  S.probeMode = on;
  $('btn-probe').classList.toggle('active', on);
  $('v3-pin').classList.toggle('active', on);
  map.getContainer().style.cursor = on ? 'help' : '';
}
$('btn-probe').onclick = () => setProbeMode(!S.probeMode);
$('v3-pin').onclick = () => setProbeMode(!S.probeMode);
$('btn-probe-clear').onclick = () => { for (const p of S.probes) map.removeLayer(p.mk); S.probes = []; V3.view?.render(); };

/** Hodnoty v bodě: zátopa (při aktuální hladině) a výsledky 2D modelu protržení. */
function probeAt(ll) {
  const [x, y] = toJtsk(ll.lng, ll.lat);
  const lines = [], short = [];
  const r = S.res;
  const pre = S.dambreak?.grid ? 'Nádrž před průlomem' : 'Nádrž';
  if (r) {
    const h = S.level;
    let z = NaN, d = NaN, src = '5 m';
    const sh = S.sharp?.h === h ? S.sharp : null;
    const fi = sh ? sh.grid.indexOf(x, y) : -1;
    if (fi >= 0) { z = sh.z[fi]; d = sh.depth[fi]; src = sh.grid.res + ' m'; }
    else {
      const i = r.grid.indexOf(x, y);
      if (i >= 0) { z = r.grid.sample(x, y); if (!isFinite(z)) z = r.grid.data[i]; d = r.levels[i] <= h ? h - z : NaN; }
    }
    if (isFinite(z)) {
      if (d > 0) {
        lines.push(`${pre}: hloubka <b>${fmt(d, 2)} m</b> (hladina ${fmt(h, 2)}, dno ${fmt(z, 2)} m n. m.)`);
        short.push(S.dambreak?.grid ? `před ${fmt(d, 1)} m` : `${fmt(d, 1)} m`);
      } else lines.push(`${pre}: sucho – terén ${fmt(z, 2)} m n. m. (${z >= h ? `${fmt(z - h, 2)} m nad hladinou` : 'pod hladinou, ale mimo nádrž'})`);
      lines[lines.length - 1] += ` <span class="probe-src">DMR ${src}</span>`;
    }
  }
  const D = S.dambreak;
  if (D?.grid && (D.h || D.hmax)) {
    const j = D.grid.indexOf(x, y);
    if (j >= 0) {
      const zt = D.z?.[j];
      // při přehrávání hloubka v čase přehrávače, jinak poslední spočtený snímek
      const play = V3.playT != null && D.rec?.t.length && $('in-view').value === 'play';
      let hn = D.h?.[j] ?? 0, tNow = D.t ?? 0;
      if (play) { const w = waveAt(D, V3.playT); hn = w.B ? w.A[j] + (w.B[j] - w.A[j]) * w.f : w.A[j]; tNow = V3.playT; }
      const hm = D.hmax?.[j], ar = D.arrival?.[j];
      const parts = [`${play ? 'v čase' : 'teď'} <b>${fmt(hn, 2)} m</b>${hn > 0.01 && zt != null ? ` (hladina ${fmt(zt + hn, 2)})` : ''}`];
      if (hm != null) parts.push(`max ${fmt(hm, 2)} m`);
      if (ar != null) parts.push(ar === ar ? `příchod vlny ${fmt(ar / 60)} min` : 'vlna nedorazila');
      lines.push(`Vlna (t = ${fmt(tNow / 60)} min): ${parts.join(', ')}${zt != null ? `; terén ${fmt(zt, 2)} m n. m.` : ''}`);
      short.push(play ? `vlna ${fmt(hn, 1)} m (max ${fmt(hm ?? hn, 1)})` : `vlna ${fmt(hm ?? hn, 1)} m${ar === ar && ar != null ? `, ${fmt(ar / 60)} min` : ''}`);
    }
  }
  return { html: lines.join('<br>') || 'Mimo spočtenou oblast.', short: short.join(' · ') || 'sucho' };
}
let probePending = null;
map.on('mousemove', (e) => {
  if (S.drawing) return;
  if (!probePending) requestAnimationFrame(() => { const ll = probePending; probePending = null; $('probe-out').innerHTML = probeAt(ll).html; });
  probePending = e.latlng;
});
map.on('click', (e) => { if (S.probeMode && !S.drawing) addProbe(e.latlng); });
/** Připnutý bod sondy – společný pro 2D mapu i 3D (popisek tam kreslí renderPinLabels). */
function addProbe(ll) {
  const mk = L.circleMarker(ll, { radius: 4, color: '#111', weight: 1.5, fillColor: '#ffd400', fillOpacity: 1, bubblingMouseEvents: false })
    .bindTooltip('', { permanent: true, direction: 'top', offset: [0, -4], className: 'probe-tip' }).addTo(map);
  const p = { ll, mk, xy: toJtsk(ll.lng, ll.lat), text: '' };
  mk.on('click', () => { map.removeLayer(mk); S.probes = S.probes.filter((q) => q !== p); V3.view?.render(); });
  S.probes.push(p);
  refreshProbes();
}
function refreshProbeTips() {
  for (const p of S.probes) { p.text = probeAt(p.ll).short; p.mk.setTooltipContent(p.text); }
  if (V3.view && !$('view3d').hidden) V3.view.render(); // popisky ve 3D
}
function refreshProbes() {
  refreshProbeTips();
  schedule3D(); // stejné okamžiky (hladina, snímek vlny, zostření) obnovují i vodu ve 3D
}

// ---------------------------------------------------------------- 3D pohled
const V3 = { view: null, mod: null, timer: null, seq: 0 };
const ctl3d = L.control({ position: 'topleft' });
ctl3d.onAdd = () => {
  const d = L.DomUtil.create('div', 'leaflet-bar');
  d.innerHTML = '<a class="btn-3d" href="#" title="3D pohled na aktuální výřez s převýšením" role="button">3D</a>';
  L.DomEvent.disableClickPropagation(d);
  d.firstChild.onclick = (e) => { e.preventDefault(); open3D(); };
  return d;
};
ctl3d.addTo(map);

/** Obálka výřezu (5514) z aktuálního pohledu mapy, nejvýš 30 km. */
function viewBBox5514() {
  const b = map.getBounds();
  const pts = [b.getSouthWest(), b.getNorthEast(), b.getNorthWest(), b.getSouthEast()].map((p) => toJtsk(p.lng, p.lat));
  let x0 = Math.min(...pts.map((p) => p[0])), x1 = Math.max(...pts.map((p) => p[0]));
  let y0 = Math.min(...pts.map((p) => p[1])), y1 = Math.max(...pts.map((p) => p[1]));
  const MAX = 30000, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  if (x1 - x0 > MAX) { x0 = cx - MAX / 2; x1 = cx + MAX / 2; }
  if (y1 - y0 > MAX) { y0 = cy - MAX / 2; y1 = cy + MAX / 2; }
  return [x0, y0, x1, y1];
}

async function open3D() {
  $('view3d').hidden = false;
  const seq = ++V3.seq;
  if (!V3.mod) { status('Načítám 3D knihovnu…'); V3.mod = await import('./view3d.js'); }
  if (!V3.view) { V3.view = new V3.mod.View3D($('v3-canvas')); init3DProbe(V3.view); }
  const bb = viewBBox5514();
  const span = Math.max(bb[2] - bb[0], bb[3] - bb[1]);
  const res = [2, 5, 10, 20, 40].find((r) => span / r <= 700) ?? 40;
  $('v3-info').textContent = 'Načítám DMR…';
  let grid;
  try {
    grid = await dem.getGrid(bb, res, (d, t) => { $('v3-info').textContent = `DMR ${d}/${t}`; });
  } catch (e) { $('v3-info').textContent = 'DMR se nepodařilo načíst: ' + e.message; return; }
  if (seq !== V3.seq) return;
  // existující nádrž: syntetické dno z výpočtu (hlavní DMR ho nemá)
  if (S.existing && S.res) {
    const rg = S.res.grid;
    for (let i = 0; i < grid.data.length; i++) {
      const [x, y] = grid.center(i);
      if (rg.indexOf(x, y) < 0) continue;
      const z = rg.sample(x, y);
      if (z < grid.data[i]) grid.data[i] = z;
    }
  }
  V3.bbox = [grid.xmin, grid.ymax - grid.height * grid.res, grid.xmin + grid.width * grid.res, grid.ymax];
  V3.view.setTerrain(grid);
  V3.maps = new Map(); V3.surf = null;
  V3.view.setExaggeration(+$('v3-exag').value);
  V3.view.home();
  V3.info = `výřez ${fmt((V3.bbox[2] - V3.bbox[0]) / 1000, 1)} × ${fmt((V3.bbox[3] - V3.bbox[1]) / 1000, 1)} km, DMR ${res} m · levé tlačítko posun, pravé otáčení, kolečko přiblížení`;
  $('v3-info').textContent = V3.info;
  set3DTexture();
  set3DOverlays();
  setupPlayer();
  status('3D pohled připraven.');
}

function set3DTexture() {
  const v = V3.view, svc = $('v3-base').value;
  if (!v?.terrain) return;
  if (!svc) { v.terrain.material.map = null; v.terrain.material.color.set(0xd8d2c4); v.terrain.material.needsUpdate = true; v.render(); return; }
  const [x0, y0, x1, y1] = V3.bbox;
  const k = Math.min(4096, Math.max(1024, Math.round(Math.max(x1 - x0, y1 - y0) / 2))) / Math.max(x1 - x0, y1 - y0);
  const w = Math.round((x1 - x0) * k), h = Math.round((y1 - y0) * k);
  // export podkladu ČÚZK přímo v S-JTSK – sedí na mřížku DMR bez přepočtu
  const url = `https://ags.cuzk.gov.cz/arcgis1/rest/services/${svc}/MapServer/export?bbox=${x0},${y0},${x1},${y1}&bboxSR=5514&imageSR=5514&size=${w},${h}&format=jpg&f=image`;
  $('v3-info').textContent = 'Načítám podkladovou mapu…';
  v.setTexture(url).then(() => { $('v3-info').textContent = V3.info; }, () => { $('v3-info').textContent = 'Podkladovou mapu se nepodařilo načíst. ' + V3.info; });
}

function set3DOverlays() {
  const v = V3.view;
  if (!v?.terrain) return;
  // přítoky a hráz
  const lines = [];
  if ($('v3-rivers').checked && S.trib?.geoms) {
    const { net, sum, geoms } = S.trib;
    for (const [i, pts] of geoms) {
      const e = sum.toks.get(net.tok[i]);
      if (e) lines.push({ pts, color: tribColor(e, sum), lift: 2 });
    }
  }
  v.setLines(lines);
  v.setDam(S.damLine, S.res ? S.res.crestLevel ?? S.res.dam?.crest : NaN);
  update3DWater();
}

// ---- záznam snímků vlny pro přehrávání: řídce (jen mokré buňky, hloubka v cm)
function recordFrame(D, t, h) {
  const rec = (D.rec ??= { t: [], idx: [], val: [], bytes: 0 });
  if (rec.t.length && t <= rec.t[rec.t.length - 1] + 1e-6) return;
  let n = 0;
  for (let i = 0; i < h.length; i++) if (h[i] > 0.01) n++;
  const idx = new Uint32Array(n), val = new Uint16Array(n);
  for (let i = 0, k = 0; i < h.length; i++) if (h[i] > 0.01) { idx[k] = i; val[k++] = Math.min(65535, Math.round(h[i] * 100)); }
  rec.t.push(t); rec.idx.push(idx); rec.val.push(val); rec.bytes += n * 6;
  if (rec.bytes > 400e6) { // paměťový strop: každý druhý snímek pryč (poslední zůstává)
    for (const k of ['t', 'idx', 'val']) rec[k] = rec[k].filter((_, i) => i % 2 === 0 || i === rec.t.length - 1);
    rec.bytes = rec.idx.reduce((a, x) => a + x.length * 6, 0);
  }
}
V3.dcache = [];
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
/** Stav vlny v čase t ze záznamu: snímky A, B a váha f (h = A + (B − A)·f). */
function waveAt(D, t) {
  const T = D.rec.t;
  let k = 0;
  while (k < T.length - 2 && T[k + 1] <= t) k++;
  const A = denseFrame(D, k);
  if (k + 1 < T.length && t > T[k]) return { A, B: denseFrame(D, k + 1), f: Math.min(1, (t - T[k]) / (T[k + 1] - T[k])) };
  return { A, B: null, f: 0 };
}

// ---- 2D přehrávání: převzorkování mřížky do pixelů jednou, pak jen přebarvení canvasu
const V2 = { D: null };
function draw2DPlay() {
  const D = S.dambreak;
  if (!D?.grid || !D.rec?.t.length || V3.playT == null || $('in-view').value !== 'play') return;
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
    legend.update('Hloubka v čase', [0.5, 2, 5, 10].map((d) => [depthColor(d, 10), `${fmt(d, 1)} m`]));
  }
  const { A, B, f } = waveAt(D, V3.playT);
  const { idx } = V2.pm, px = V2.img.data, lut = V2.lut;
  px.fill(0);
  for (let p = 0; p < idx.length; p++) {
    const i = idx[p];
    if (i < 0) continue;
    const h = B ? A[i] + (B[i] - A[i]) * f : A[i];
    if (h <= 0.05) continue;
    const k = 3 * Math.min(255, (h * 25.5) | 0), o = 4 * p; // 0–10 m
    px[o] = lut[k]; px[o + 1] = lut[k + 1]; px[o + 2] = lut[k + 2]; px[o + 3] = 200;
  }
  V2.ctx.putImageData(V2.img, 0, 0);
}

/** Index buňky dané mřížky pro každý vrchol 3D terénu (počítá se jednou). */
function vertexMap(grid) {
  V3.maps ??= new Map();
  let m = V3.maps.get(grid);
  if (m) return m;
  const tg = V3.view.grid, N = tg.width * tg.height;
  m = new Int32Array(N);
  for (let i = 0; i < N; i++) { const [x, y] = tg.center(i); m[i] = grid.indexOf(x, y); }
  V3.maps.set(grid, m);
  return m;
}
function depthLut(dmax) {
  const lut = new Uint8Array(768);
  for (let k = 0; k < 256; k++) { const c = depthColor((k / 255) * dmax, dmax); lut[3 * k] = c[0]; lut[3 * k + 1] = c[1]; lut[3 * k + 2] = c[2]; }
  return lut;
}
/** Hloubky na vrcholech 3D terénu: vlna (živě nebo přehrávaný čas), jinak nádrž. */
function update3DWater() {
  const v = V3.view;
  if (!v?.terrain) return;
  const mode = $('v3-water').value;
  if (mode === 'none') { v.hideWater(); return; }
  const tg = v.grid, Nv = tg.width * tg.height;
  if (!V3.surf || V3.surf.length !== Nv) { V3.surf = new Float32Array(Nv); V3.depth = new Float32Array(Nv); }
  const surf = V3.surf, dep = V3.depth;
  surf.fill(NaN);
  const D = S.dambreak;
  if (mode === 'auto' && D?.grid && D.z && (D.h || D.hmax)) {
    const map = vertexMap(D.grid);
    let A = D.h ?? D.hmax, B = null, f = 0;
    const rec = D.rec;
    if (V3.playT != null && rec?.t.length) ({ A, B, f } = waveAt(D, V3.playT));
    const z = D.z;
    for (let i = 0; i < Nv; i++) {
      const j = map[i];
      if (j < 0) continue;
      const h = B ? A[j] + (B[j] - A[j]) * f : A[j];
      if (h > 0.05) { surf[i] = z[j] + h; dep[i] = h; }
    }
    V3.lut10 ??= depthLut(10);
    v.updateWater(surf, dep, V3.lut10, 10);
    return;
  }
  const r = S.res;
  if (!r) { v.hideWater(); return; }
  const lv = S.level, sh = S.sharp?.h === lv ? S.sharp : null;
  const mapR = vertexMap(r.grid), mapS = sh ? vertexMap(sh.grid) : null;
  for (let i = 0; i < Nv; i++) {
    if (mapS) {
      const k = mapS[i];
      if (k >= 0) { if (sh.depth[k] > 0) { surf[i] = lv; dep[i] = sh.depth[k]; } continue; }
    }
    const j = mapR[i];
    if (j >= 0 && r.levels[j] <= lv) { surf[i] = lv; dep[i] = lv - r.grid.data[j]; }
  }
  const dmax = Math.max(1, lv - r.zFoot);
  if (V3.lutMax !== dmax) { V3.lutMax = dmax; V3.lutR = depthLut(dmax); }
  v.updateWater(surf, dep, V3.lutR, dmax);
}

// ---- přehrávač vlny (po dokončení nebo pozastavení výpočtu)
function setupPlayer() {
  const D = S.dambreak, rec = D?.rec;
  const ok = !!(rec && rec.t.length > 1 && S.breakState !== 'running');
  $('v3-player').hidden = !ok;
  if (!ok) return;
  const t0 = rec.t[0], t1 = rec.t[rec.t.length - 1];
  $('v3-time').min = t0; $('v3-time').max = t1;
  if (V3.playT == null || V3.playT > t1) V3.playT = t1;
  showPlayT();
}
function showPlayT() {
  const t = V3.playT ?? 0, t1 = S.dambreak?.rec?.t.at(-1) ?? 0;
  $('v3-time').value = t;
  $('v3-tlabel').textContent = `${fmt(t / 60)} / ${fmt(t1 / 60)} min`;
}
function stopPlayback() { V3.playing = false; $('v3-play').textContent = '▶'; }
function togglePlayback() {
  const rec = S.dambreak?.rec;
  if (!rec || rec.t.length < 2) return;
  if (V3.playing) { stopPlayback(); return; }
  if (V3.playT == null || V3.playT >= rec.t.at(-1) - 1e-6) V3.playT = rec.t[0];
  V3.playing = true; V3.lastTs = null;
  if ($('in-view').value !== 'play') $('in-view').value = 'play';
  $('v3-play').textContent = '⏸';
  requestAnimationFrame(playStep);
}
function playStep(ts) {
  if (!V3.playing) return;
  const rec = S.dambreak?.rec;
  if (!rec) { stopPlayback(); return; }
  const dt = V3.lastTs == null ? 0 : Math.min(0.1, (ts - V3.lastTs) / 1000);
  V3.lastTs = ts;
  let t = V3.playT + dt * +$('v3-speed').value;
  const t1 = rec.t.at(-1);
  if (t >= t1) { if ($('v3-loop').checked) t = rec.t[0]; else { t = t1; stopPlayback(); } }
  V3.playT = t;
  showPlayT();
  drawPlay();
  if (V3.playing) requestAnimationFrame(playStep);
}
$('v3-play').onclick = togglePlayback;
$('v3-time').oninput = () => { V3.playT = +$('v3-time').value; if ($('in-view').value !== 'play') $('in-view').value = 'play'; showPlayT(); drawPlay(); };
// ---- sonda ve 3D: bod pod kurzorem (paprsek po výškovém poli), značka, připnuté body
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
  v.setMarker(h);
  $('v3-probe').innerHTML = h
    ? `<b>Sonda</b> · povrch ve 3D ${fmt(h.z, 1)} m n. m. (DMR ${v.grid.res} m)<br>${probeAt(L.latLng(toWgs(h.x, h.y).reverse())).html}`
    : '<b>Sonda</b> – najeďte kurzorem na terén nebo vodu.';
}
/** Popisky připnutých bodů ve 3D – HTML nad plátnem, pozice z projekce po každém vykreslení. */
function renderPinLabels() {
  const v = V3.view, host = $('v3-labels');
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

/** Snímek přehrávání do 2D mapy i do 3D (je-li otevřené). */
function drawPlay() {
  draw2DPlay();
  if (V3.view && !$('view3d').hidden) {
    update3DWater();
    if (V3.hover) probe3D(V3.hover.cx, V3.hover.cy); // hodnota pod stojícím kurzorem se mění s časem
  }
  refreshProbeTips();
}
document.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && !$('v3-player').hidden && !/INPUT|SELECT|TEXTAREA|BUTTON/.test(document.activeElement?.tagName)) { e.preventDefault(); togglePlayback(); }
});
function schedule3D() {
  if (!V3.view || $('view3d').hidden || V3.playing) return;
  clearTimeout(V3.timer);
  V3.timer = setTimeout(update3DWater, 120);
}
$('v3-exag').oninput = () => { $('v3-exag-v').textContent = `${fmt(+$('v3-exag').value, 1)}×`; V3.view?.setExaggeration(+$('v3-exag').value); };
$('v3-exag-v').textContent = '2×';
$('v3-base').onchange = set3DTexture;
$('v3-water').onchange = update3DWater;
$('v3-rivers').onchange = set3DOverlays;
$('v3-reload').onclick = () => { $('view3d').hidden = true; status('Nastavte výřez v mapě a stiskněte znovu 3D.'); };
$('v3-close').onclick = () => { $('view3d').hidden = true; V3.seq++; stopPlayback(); };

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

// ---------------------------------------------------------------- exporty
const download = (name, text, type = 'text/plain') => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click();
};
$('btn-csv').onclick = () => {
  const c = S.res.curve;
  download('cara_HAV.csv', 'hladina_m_nm;plocha_m2;objem_m3\n' + c.h.map((h, i) => `${h.toFixed(2)};${c.area[i].toFixed(0)};${c.volume[i].toFixed(0)}`).join('\n'), 'text/csv');
};
$('btn-geojson').onclick = () => {
  // obrys zátopy jako sjednocení buněk po řádcích (jednoduché, bez závislostí)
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
  download('zatopa.geojson', JSON.stringify({ type: 'Feature', properties: { hladina: h }, geometry: { type: 'MultiPolygon', coordinates: polys } }), 'application/geo+json');
};

// ---------------------------------------------------------------- dopady
async function impactsFor(grid, depth, bbox, host) {
  const ok = current();
  host.innerHTML = '<p class="hint">Načítám budovy a obce z RÚIAN…</p>';
  const [bud, obce] = await Promise.all([queryLayer('stavebniObjekt', bbox, { maxFeatures: 60000 }), queryLayer('obec', bbox)]);
  if (!ok()) return;
  const fl = floodedBuildings(bud, grid, depth);
  const ppl = estimatePeople(fl);
  const sum = summarizeBuildings(fl);
  const areas = areaByMunicipality(obce, grid, depth);
  if (S.buildings) map.removeLayer(S.buildings);
  S.buildings = L.layerGroup(fl.map((b) => {
    const geom = b.feature.geometry;
    const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
    return L.polygon(polys.map((rings) => rings.map((ring) => ring.map((p) => toWgs(...p).reverse()))), { color: '#c4312b', weight: 1, fillOpacity: 0.7 })
      .bindTooltip(`${ZPUSOB_VYUZITI[b.feature.properties.zpusobvyuzitikod] ?? 'budova'} · č. ${b.feature.properties.cisladomovni ?? '–'} · hloubka ${fmt(b.maxDepth, 1)} m`);
  })).addTo(map);
  const uses = Object.entries(sum.byUse).sort((a, b) => b[1] - a[1]).slice(0, 8);
  host.innerHTML = `
    <table class="stats">
      <tr><td>Zasažené budovy (RÚIAN)</td><td>${fmt(fl.length)}</td></tr>
      <tr><td>Byty v obytných budovách</td><td>${fmt(ppl.dwellings)}</td></tr>
      <tr><td>Odhad obyvatel (2,3 os./byt)</td><td>${fmt(ppl.people)}</td></tr>
      <tr><td>Hloubka &lt;0,5 / 0,5–1,5 / 1,5–3 / &gt;3 m</td><td>${sum.byDepth.slice(1).join(' / ')}</td></tr>
    </table>
    <b>Podle využití</b><ul class="list">${uses.map(([k, n]) => `<li>${n} × ${ZPUSOB_VYUZITI[k] ?? k}</li>`).join('')}</ul>
    <b>Zatopená plocha v obcích</b><ul class="list">${areas.map((o) => `<li>${o.nazev}: ${fmt(o.area / 1e4, 1)} ha</li>`).join('')}</ul>`;
}
$('btn-impacts').onclick = async () => {
  const { depth, bbox } = depthArray();
  try { await impactsFor(S.res.grid, depth, bbox, $('impacts')); } catch (e) { $('impacts').innerHTML = `<div class="warn">${e.message}</div>`; }
};

// ---------------------------------------------------------------- plnění
async function setupFilling() {
  const r = S.res, ok = current();
  const [fx, fy] = r.footXY;
  const [lon, lat] = toWgs(fx, fy);
  try {
    const ws = await watershedAt(fx, fy);
    if (!ok()) return;
    const A = siteArea(ws);
    S.ws = ws;
    $('ws-info').innerHTML = ws
      ? `Povodí ČHMÚ <b>${ws.chp}</b> (${ws.tok ?? '–'}): plocha k profilu ≈ <b>${fmt(A.est, 1)} km²</b> (${fmt(A.min, 1)}–${fmt(A.max, 1)}).`
      : 'Profil leží mimo připravená povodí – zadejte plochu ručně.';
    if (A) $('in-area').value = A.est.toFixed(1);
    const st = await loadStations();
    if (!ok()) return;
    const an = pickAnalogStations(st, { lon, lat, area: +$('in-area').value || 50, stream: ws?.tok });
    S.analogs = an;
    $('in-station').innerHTML = an.map((s, i) => `<option value="${i}">${s.nazev} (${s.tok}), ${fmt(s.plocha, 0)} km², ${fmt(s.distKm, 0)} km</option>`).join('');
    markDaily();
    updateMzp();
  } catch (e) { if (ok()) $('ws-info').textContent = 'Hydrologická data nejsou k dispozici: ' + e.message; }
  if (!ok()) return;
  analyzeTributaries().catch((e) => { if (ok()) $('trib-sum').textContent = 'Říční síť není k dispozici: ' + e.message; });
}
/** Stanice bez předpřipravené denní řady označí – simulace plnění s nimi nejde. */
async function markDaily() {
  const idx = await dailyAvailable();
  if (!idx) return;
  for (const o of $('in-station').options) {
    const st = S.analogs?.[+o.value];
    if (st && !idx.has(st.id) && !o.text.endsWith('(bez denní řady)')) o.text += ' (bez denní řady)';
  }
}
function updateMzp() {
  const s = S.analogs?.[+$('in-station').value];
  if (!s) return;
  if (S.trib) renderTributaries();
  const ch = transferCharacteristics(s, +$('in-area').value);
  $('in-mzp').value = mzp(ch.mdenni).toFixed(3);
  const V = atLevel(S.res.curve, S.level).volume;
  $('fill-res').innerHTML = `<table class="stats">
    <tr><td>Qa stanice / v profilu</td><td>${fmt(s.qa, 3)} / ${fmt(ch.qa, 3)} m³/s</td></tr>
    <tr><td>Q355 v profilu</td><td>${fmt(ch.mdenni['355'], 3)} m³/s</td></tr>
    <tr><td>Doba plnění z průměru (Qa − MZP)</td><td>${fmt(fillDaysFromMean(V, ch.qa, +$('in-mzp').value))} dní</td></tr></table>`;
}
// ---------------------------------------------------------------- přítoky (DIBAVOD A02)
const tribRenderer = L.canvas({ padding: 0.3, tolerance: 4, pane: 'trib' });
const MAX_DRAW = 40000; // nejvýš tolik úseků do mapy (velká povodí: jen vyšší řády)
async function analyzeTributaries() {
  const r = S.res, ok = current();
  $('trib-sum').textContent = 'Načítám říční síť DIBAVOD…'; $('trib-list').innerHTML = ''; $('trib-st').innerHTML = '';
  const net = await loadNet();
  if (!ok()) return;
  const xs = S.damLine.map((p) => p[0]), ys = S.damLine.map((p) => p[1]);
  const near = await geomsInBBox([Math.min(...xs) - 500, Math.min(...ys) - 500, Math.max(...xs) + 500, Math.max(...ys) + 500]);
  if (!ok()) return;
  const ds = findDamSegment(net, near, S.damLine, r.footXY);
  if (!ds) { $('trib-sum').textContent = 'Pod hrází není v síti DIBAVOD žádný vodní tok (do 300 m od paty).'; return; }
  const sum = tributarySummary(net, ds.seg);
  // do mapy: všechny úseky, u velkých povodí jen od určitého Strahlerova řádu
  let minOrder = 1;
  const cnt = new Int32Array(16);
  for (const i of sum.upstream) cnt[net.strahler[i]]++;
  for (let n = sum.upstream.length; n > MAX_DRAW && minOrder < 15; minOrder++) n -= cnt[minOrder];
  const draw = sum.upstream.filter((i) => net.strahler[i] >= minOrder);
  const geoms = await geomsOf(net, draw, (d, t) => { if (ok()) $('trib-sum').textContent = `Načítám geometrii toků ${d}/${t}…`; });
  if (!ok()) return;
  S.trib = { net, sum, ds, geoms, minOrder };
  drawTributaries();
  await findBasinStations();
  if (!ok()) return;
  renderTributaries();
}

// Tyrkysová (ne modrá jako hloubky vody), aby se síť toků nepletla se zátopou.
function tribColor(e, sum) {
  if (e.tok === sum.main) return '#00796b';
  const f = Math.min(1, Math.log10(1 + 100 * e.area / sum.total) / 2); // 0 → malé, 1 → ≥ 99 % plochy
  return `hsl(176, 75%, ${Math.round(55 - 25 * f)}%)`;
}
function drawTributaries() {
  const { net, sum, geoms } = S.trib;
  if (S.tribLayer) { map.removeLayer(S.tribLayer); layerCtl.removeLayer(S.tribLayer); }
  S.tribLayer = L.layerGroup().addTo(map);
  layerCtl.addOverlay(S.tribLayer, 'Přítoky v povodí nádrže (DIBAVOD)');
  S.tribByTok = new Map();
  const byTok = new Map();
  for (const [i, pts] of geoms) {
    const t = net.tok[i];
    if (!byTok.has(t)) byTok.set(t, []);
    byTok.get(t).push({ i, ll: pts.map((p) => toWgs(p[0], p[1]).reverse()) });
  }
  // nejdřív malé toky, hlavní tok navrch
  const order = [...byTok.keys()].sort((a, b) => sum.toks.get(a).area - sum.toks.get(b).area);
  for (const t of order) {
    const e = sum.toks.get(t);
    const w = Math.max(0.8, Math.min(3.5, 0.6 * (e.maxOrder - S.trib.minOrder + 1))) * (t === sum.main ? 1.2 : 1);
    const style = { color: tribColor(e, sum), weight: w, opacity: 0.85, renderer: tribRenderer };
    const lyr = L.polyline(byTok.get(t).map((s) => s.ll), style).addTo(S.tribLayer);
    lyr._baseStyle = style;
    lyr.bindTooltip(() => `<b>${e.name}</b><br>v povodí ${fmt(e.length / 1000, 1)} km · plocha v ústí ${fmt(e.area, 1)} km² (${fmt(100 * e.area / sum.total, 1)} %)`, { sticky: true });
    lyr.on('click', () => selectTok(t, false));
    S.tribByTok.set(t, lyr);
  }
  const ds = S.trib.ds;
  const damPt = toWgs(net.mx[ds.seg], net.my[ds.seg]).reverse();
  L.circleMarker(damPt, { radius: 5, color: '#c4312b', weight: 2, fillColor: '#fff', fillOpacity: 1, renderer: tribRenderer, pane: 'trib' })
    .bindTooltip('profil hráze na síti DIBAVOD').addTo(S.tribLayer);
}

function selectTok(t, zoom = true) {
  const prev = S.tribSel;
  if (prev != null && S.tribByTok.has(prev)) S.tribByTok.get(prev).setStyle(S.tribByTok.get(prev)._baseStyle);
  document.querySelectorAll('.trib .t-row.sel').forEach((e) => e.classList.remove('sel'));
  if (prev === t) { S.tribSel = null; return; }
  S.tribSel = t;
  const lyr = S.tribByTok.get(t);
  if (lyr) {
    lyr.setStyle({ color: '#ff7f00', weight: lyr._baseStyle.weight + 2 }).bringToFront();
    if (zoom) map.fitBounds(lyr.getBounds().pad(0.2), { maxZoom: 14 });
  }
  const row = document.querySelector(`.trib .t-row[data-tok="${t}"]`);
  if (row) {
    row.classList.add('sel');
    for (let d = row.closest('details')?.parentElement?.closest('details'); d; d = d.parentElement?.closest('details')) d.open = true;
    if (!zoom) row.scrollIntoView({ block: 'nearest' });
  }
}

/** Vodoměrné stanice ČHMÚ ležící na tocích v povodí (do 250 m od úseku, při shodě jména toku do 600 m). */
async function findBasinStations() {
  const { net, sum, geoms } = S.trib, ok = current();
  const st = await loadStations();
  if (!ok()) return;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const i of sum.upstream) { x0 = Math.min(x0, net.mx[i]); x1 = Math.max(x1, net.mx[i]); y0 = Math.min(y0, net.my[i]); y1 = Math.max(y1, net.my[i]); }
  const norm = (s) => (s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
  const out = [];
  for (const s of st) {
    const [x, y] = toJtsk(s.lon, s.lat);
    if (x < x0 - 600 || x > x1 + 600 || y < y0 - 600 || y > y1 + 600) continue;
    let best = null, bd = Infinity;
    for (const i of sum.upstream) {
      if (Math.abs(net.mx[i] - x) > 3000 || Math.abs(net.my[i] - y) > 3000) continue;
      const pts = geoms.get(i);
      let d = Math.hypot(net.mx[i] - x, net.my[i] - y);
      if (pts) for (const p of pts) d = Math.min(d, Math.hypot(p[0] - x, p[1] - y));
      const same = norm(net.tokName[net.tok[i]]).startsWith(norm(s.tok).split(' ')[0]);
      const score = d - (same ? 400 : 0);
      if (score < bd) { bd = score; best = { i, d, same }; }
    }
    if (best && (best.d < 250 || (best.same && best.d < 600))) out.push({ ...s, seg: best.i, upArea: net.upArea[best.i] });
  }
  out.sort((a, b) => b.plocha - a.plocha);
  S.trib.stations = out;
  for (const s of out) {
    L.circleMarker([s.lat, s.lon], { radius: 5, color: '#1b7837', weight: 2, fillColor: '#a6dba0', fillOpacity: 1, renderer: tribRenderer })
      .bindTooltip(`<b>${s.nazev}</b> (${s.tok})<br>vodoměrná stanice ČHMÚ · ${fmt(s.plocha, 1)} km²${s.qa ? ` · Qa ${fmt(s.qa, 3)} m³/s` : ''}`)
      .addTo(S.tribLayer);
  }
  // stanice v povodí nabídnout jako analog (jsou nejlepší – měří přímo přítok do nádrže)
  const [lon, lat] = toWgs(...S.res.footXY);
  const site = +$('in-area').value || sum.total;
  const inBasin = out.filter((s) => s.qa).slice(0, 4)
    .map((s) => ({ ...s, distKm: distKm(lon, lat, s.lon, s.lat), ratio: site / s.plocha }));
  if (S.analogs && inBasin.length) {
    S.analogs = [...inBasin, ...S.analogs.filter((a) => !inBasin.some((s) => s.id === a.id))];
    $('in-station').value = '0';
    $('in-station').innerHTML = S.analogs.map((s, i) => `<option value="${i}">${out.some((o) => o.id === s.id) ? '★ ' : ''}${s.nazev} (${s.tok}), ${fmt(s.plocha, 0)} km², ${fmt(s.distKm, 0)} km</option>`).join('');
    markDaily();
    updateMzp();
  }
}

function renderTributaries() {
  const { sum, ds, stations = [], minOrder } = S.trib;
  const s = S.analogs?.[+$('in-station').value];
  const qs = s?.qa && s.plocha ? s.qa / s.plocha : null; // specifický odtok [m³/s/km²]
  const named = [...sum.toks.values()].filter((e) => e.named).length;
  const totalLen = [...sum.toks.values()].reduce((a, e) => a + e.length, 0);
  $('trib-sum').innerHTML = `Hráz přehrazuje tok <b>${sum.toks.get(sum.main).name}</b>${ds.crossing ? '' : ` (osa síť nekříží, nejbližší úsek ${fmt(ds.dist)} m)`}.
    Povodí podle sítě DIBAVOD <b>${fmt(sum.total, 1)} km²</b>${S.ws ? ` (ČHMÚ ${fmt(siteArea(S.ws).est, 1)} km²)` : ''}, ${sum.toks.size} toků (${named} pojmenovaných), ${fmt(totalLen / 1000, 0)} km koryt.
    ${qs ? `Průtoky přítoků odhadnuty ze specifického odtoku stanice ${s.nazev} (${fmt(qs * 1000, 1)} l/s/km²).` : ''}
    ${minOrder > 1 ? `V mapě jen toky od ${minOrder}. řádu (Strahler).` : ''} Plocha jen z území ČR (DIBAVOD A07).`;
  const minA = Math.max(0.5, sum.total * 0.003);
  const row = (e, main) => `<div class="t-row${main ? ' t-main' : ''}" data-tok="${e.tok}"><span>${e.children.length ? '<i class="tw"></i>' : '<i class="tw"></i>'}${e.name}</span><span>${fmt(e.length / 1000, 1)}</span><span>${fmt(e.area, 1)}</span><span>${fmt(100 * e.area / sum.total, e.area / sum.total < 0.1 ? 1 : 0)}</span><span>${qs ? fmt(qs * e.area, e.area * qs < 1 ? 3 : 2) : '–'}</span></div>`;
  const node = (e, depth) => {
    const kids = e.children.filter((c) => c.area >= minA);
    const rest = e.children.length - kids.length;
    const restA = e.children.filter((c) => c.area < minA).reduce((a, c) => a + c.area, 0);
    if (!kids.length && !rest) return `<li>${row(e, e.tok === sum.main)}</li>`;
    return `<li><details${depth < 1 ? ' open' : ''}><summary>${row(e, e.tok === sum.main)}</summary><ul>${kids.map((c) => node(c, depth + 1)).join('')}${rest ? `<li class="t-more">+ ${rest} ${rest === 1 ? 'menší přítok' : rest < 5 ? 'menší přítoky' : 'menších přítoků'} (${fmt(restA, 1)} km²)</li>` : ''}</ul></details></li>`;
  };
  $('trib-list').innerHTML = `<div class="t-row t-head"><span>tok (kliknutím zobrazí v mapě)</span><span>km</span><span>km²</span><span>%</span><span>Qa m³/s</span></div><ul>${sum.roots.map((e) => node(e, 0)).join('')}</ul>`;
  $('trib-list').querySelectorAll('.t-row[data-tok]').forEach((el) => el.addEventListener('click', (ev) => {
    if (ev.target.closest('.tw')) return; // šipka jen rozbalí
    ev.preventDefault();
    selectTok(+el.dataset.tok);
  }));
  $('trib-st').innerHTML = stations.length
    ? `<h3>Vodoměrné stanice v povodí (${stations.length})</h3><table class="stats">${stations.map((st) => `<tr><td>${st.nazev} (${st.tok})</td><td>${fmt(st.plocha, 1)} km²${st.qa ? ` · Qa ${fmt(st.qa, 3)} m³/s` : ''}</td></tr>`).join('')}</table><p class="hint">★ v nabídce analogových stanic = stanice přímo v povodí nádrže.</p>`
    : '<p class="hint">V povodí není žádná vodoměrná stanice ČHMÚ – průtoky se přenášejí z analogového povodí.</p>';
}

$('in-station').onchange = updateMzp;
$('in-area').onchange = updateMzp;
$('btn-fill').onclick = async () => {
  const s = S.analogs?.[+$('in-station').value];
  if (!s) return;
  status(`Načítám denní průtoky stanice ${s.nazev}…`);
  const ok = current();
  try {
    const series = await loadDaily(s.id);
    if (!ok()) return;
    const r = S.res, V = atLevel(r.curve, S.level).volume;
    const areaOf = (v) => { let q = 0; while (q < r.curve.volume.length - 1 && r.curve.volume[q] < v) q++; return r.curve.area[q]; };
    const fs = fillingStatistics({ series, scale: +$('in-area').value / s.plocha, target: V, areaOf, release: +$('in-mzp').value, evapMm: +$('in-evap').value });
    updateMzp();
    $('fill-res').innerHTML += `<table class="stats">
      <tr><td>Simulací (start každý měsíc od ${series.start.slice(0, 4)})</td><td>${fs.runs}</td></tr>
      <tr><td>Medián doby plnění</td><td>${fmt(fs.median)} dní</td></tr>
      <tr><td>90 % případů do</td><td>${fmt(fs.p90)} dní</td></tr>
      <tr><td>Nejkratší / nejdelší</td><td>${fmt(fs.min)} / ${fmt(fs.max)} dní</td></tr>
      <tr><td>Nenaplněno do konce řady</td><td>${fs.runs - fs.filled}</td></tr></table>`;
    histogram($('chart-fill'), fs.byStart.filter((b) => b.days != null).map((b) => b.days), { xLabel: 'doba plnění [dny]' });
    status('Simulace plnění hotova.');
  } catch (e) { status('Denní řada nedostupná: ' + e.message); }
};

// ---------------------------------------------------------------- protržení hráze
$('btn-break').onclick = () => {
  S.dambreak = { frames: 0 };
  stopPlayback(); V3.playT = null; setupPlayer();
  clearTimeout(sharpTimer); sharpSeq++;
  if (S.shoreLayer) { map.removeLayer(S.shoreLayer); S.shoreLayer = null; }
  setBreakState('running');
  $('break-info').innerHTML = ''; $('view-wrap').hidden = true; $('btn-break-imp').hidden = true; $('break-imp').innerHTML = '';
  worker.postMessage({
    type: 'dambreak', run: S.runId,
    opt: { level: S.level, damLine: S.damLine, res: +$('in-res2d').value, downstreamKm: +$('in-km').value, mode: $('in-mode').value, hours: +$('in-hours').value, frameEvery: Math.max(30, Math.round(+$('in-hours').value * 3600 / 240)) },
  });
  status('Připravuji 2D model…');
};
// Zastavit = pozastavit (stav zůstává ve workeru), Pokračovat, Reset = zahodit vodu v toku
$('btn-stop').onclick = () => {
  if (S.breakState === 'running') { $('btn-stop').disabled = true; worker.postMessage({ type: 'stop' }); }
  else if (S.breakState === 'paused') { setBreakState('running'); worker.postMessage({ type: 'resume', hours: +$('in-hours').value }); status('Simulace pokračuje…'); }
};
$('btn-reset').onclick = () => { $('btn-reset').disabled = true; worker.postMessage({ type: 'reset' }); };

function setBreakState(st) {
  S.breakState = st;
  if (st === 'running') { stopPlayback(); V3.playT = null; } // živý výpočet, přehrávač skrýt
  setupPlayer();
  $('btn-break').disabled = st === 'running';
  $('btn-stop').disabled = st === 'idle' || st === 'done';
  $('btn-stop').textContent = st === 'paused' ? 'Pokračovat' : 'Zastavit';
  $('btn-reset').disabled = st === 'idle';
  $('btn-compute').disabled = st === 'running' || S.pts.length < 2;
}

function onBreakReset() {
  S.dambreak = null;
  setBreakState('idle');
  $('break-info').innerHTML = ''; $('chart-break').innerHTML = ''; $('view-wrap').hidden = true;
  $('btn-break-imp').hidden = true; $('break-imp').innerHTML = '';
  stopPlayback(); V3.playT = null; setupPlayer();
  if (S.res) drawReservoir();
  refreshProbes();
  status('Simulace zrušena, voda z toku odstraněna.');
}

function onProgress(m) {
  const el = $('break-t');
  if (el) el.textContent = `${fmt(m.t / 60)} / ${fmt(m.tEnd / 60)} min (výpočet ${fmt(m.wallMs / 1000, 1)} s)`;
}

function onBreakPaused(m) {
  Object.assign(S.dambreak, m);
  setTimeout(setupPlayer, 0);
  refreshProbes();
  setBreakState(m.t < +$('in-hours').value * 3600 - 1 ? 'paused' : 'done');
  $('view-wrap').hidden = false; $('btn-break-imp').hidden = false;
  showBreakRaster($('in-view').value);
  status(`Simulace pozastavena v čase ${fmt(m.t / 60)} min – Pokračovat, nebo Reset pro smazání vody.`);
}

function onBreakInit(m) {
  S.dambreak.grid = new Grid({ ...m.grid, data: new Float32Array(m.grid.width * m.grid.height) });
  S.dambreak.z = m.z;
  const b = m.breach;
  $('break-info').innerHTML = `<table class="stats">
    <tr><td>Objem vody Vw / výška hb</td><td>${fmt(m.Vw / 1e6, 2)} mil. m³ / ${fmt(m.hb, 1)} m</td></tr>
    <tr><td>Šířka průlomu (Froehlich 2008)</td><td>${isFinite(b.avgWidth) ? fmt(b.avgWidth) + ' m' : 'celá hráz'}</td></tr>
    <tr><td>Doba vzniku průlomu</td><td>${fmt(b.failureTime / 60)} min</td></tr>
    ${Object.entries(m.peakEstimates).map(([k, v]) => `<tr><td>Qmax – ${k}</td><td>${fmt(v)} m³/s</td></tr>`).join('')}
    <tr><td>Čas simulace</td><td id="break-t">0 min</td></tr></table>`;
}

async function showBreakRaster(kind) {
  const D = S.dambreak;
  if (!D?.grid || (kind === 'h' && !D.h)) return;
  const g = D.grid;
  let color;
  if (kind === 'h') color = (i) => (D.h[i] > 0.05 ? depthColor(D.h[i], 10) : null);
  else if (kind === 'hmax') color = (i) => (D.hmax[i] > 0.05 && !D.initialWet[i] ? depthColor(D.hmax[i], 10) : null);
  else color = (i) => (D.arrival[i] === D.arrival[i] ? timeColor(D.arrival[i], +$('in-hours').value * 3600) : null);
  const { canvas, bounds } = renderGrid(g, color, null, 1400);
  const url = await canvasUrl(canvas);
  if (S.dambreak !== D) { URL.revokeObjectURL(url); return; } // mezitím reset
  if (S.overlay) { URL.revokeObjectURL(S.overlay._url); map.removeLayer(S.overlay); }
  S.overlay = L.imageOverlay(url, bounds, { opacity: 0.85 }).addTo(map);
  S.overlay._url = url;
  const hrs = +$('in-hours').value;
  const stops = kind === 'arrival' ? [0, 0.25, 0.5, 0.75, 1].map((f) => [timeColor(f * hrs * 3600, hrs * 3600), `${fmt(f * hrs * 60)} min`])
    : [0.5, 2, 5, 10].map((d) => [depthColor(d, 10), `${fmt(d, 1)} m`]);
  legend.update(kind === 'arrival' ? 'Čas příchodu vlny' : kind === 'hmax' ? 'Max. hloubka' : `Hloubka v čase`, stops);
}

const legend = L.control({ position: 'bottomleft' });
legend.onAdd = () => { const d = L.DomUtil.create('div', 'map-legend'); legend._div = d; return d; };
legend.update = (title, stops) => {
  legend._div.style.display = title ? '' : 'none'; // prázdná legenda = skrytá
  legend._div.innerHTML = `<b>${title}</b>` + stops.map(([c, t]) => `<div><i style="background:rgba(${c[0]},${c[1]},${c[2]},${c[3] / 255})"></i>${t}</div>`).join('');
};
legend.addTo(map);

let drawing = false;
async function onFrame(m) {
  const D = S.dambreak;
  if (!D?.grid) return; // snímek doběhl až po resetu
  D.h = m.h; D.t = m.t;
  recordFrame(D, m.t, m.h);
  refreshProbes();
  const ser = m.outflow;
  if (ser.length > 1) lineChart($('chart-break'), { x: ser.map((p) => p[0] / 3600), xLabel: 'čas [h]', series: [{ y: ser.map((p) => p[1]), color: '#c4312b', label: 'výtok z nádrže [m³/s]' }] });
  if (!drawing) { drawing = true; await showBreakRaster('h'); drawing = false; }
}

function onBreakDone(m) {
  Object.assign(S.dambreak, m);
  setTimeout(setupPlayer, 0);
  if (S.shoreLayer) { map.removeLayer(S.shoreLayer); S.shoreLayer = null; }
  refreshProbes();
  setBreakState('done');
  $('view-wrap').hidden = false; $('btn-break-imp').hidden = false;
  $('in-view').value = 'hmax';
  showBreakRaster('hmax');
  status(`Simulace protržení dokončena; z oblasti odteklo ${fmt(m.outflowVolume / 1e6, 2)} mil. m³.`);
}
$('in-view').onchange = () => {
  const v = $('in-view').value;
  if (v === 'play') { if (V3.playT == null) setupPlayer(); draw2DPlay(); } else showBreakRaster(v);
};
$('btn-break-imp').onclick = async () => {
  const D = S.dambreak, g = D.grid;
  const depth = Float32Array.from(D.hmax, (v, i) => (v > 0.05 && !D.initialWet[i] ? v : NaN));
  try { await impactsFor(g, depth, g.bbox, $('break-imp')); } catch (e) { $('break-imp').innerHTML = `<div class="warn">${e.message}</div>`; }
};

// ladicí přístup z konzole: __app.setDam([[lat,lon],...])
window.__app = { S, map, V3, setDam: (pts) => { S.pts = pts.map((p) => L.latLng(p)); redrawDam(); map.fitBounds(L.latLngBounds(S.pts).pad(3)); } };

// ---------------------------------------------------------------- mezipaměť DMR (disk prohlížeče)
async function showCacheInfo() {
  const st = await cacheStats().catch(() => null);
  const el = $('cache-info');
  if (!st) { el.textContent = ''; return; }
  el.innerHTML = `Mezipaměť výškových dat: ${fmt(st.count)} dlaždic, ${fmt(st.bytes / 1e6)} / ${fmt(st.limit / 1e6)} MB · <a href="#" id="cache-clear">vymazat</a>`;
  $('cache-clear').onclick = async (e) => {
    e.preventDefault();
    await clearTileCache();
    showCacheInfo();
  };
}
showCacheInfo();
setInterval(showCacheInfo, 60000);
