// Příprava existující nádrže pro výpočet zátopy a 2D model protržení:
//  1. osa hráze z ZABAGED (vrstva Přehradní hráz, jez) u souřadnic nádrže z DIBAVOD A05,
//  2. hladina v DMR (kóta v době leteckého skenování) a vodní plocha jako plochá oblast,
//  3. syntetické dno kalibrované na oficiální objem (bathymetry.js),
//  4. zátopa nad vyhloubeným terénem → stejné rozhraní jako u navržené hráze.

import { queryLayer } from '../data/cuzkVector.js';
import { computeReservoirAuto } from './autoReservoir.js';
import { atLevel } from './reservoir.js';
import { samplePolyline, fillPolygon, rasterizePolyline } from './rasterize.js';
import { Grid } from './grid.js';
import { flattenWater } from './waterLevel.js';
import { a05Reference } from './a05.js';
import { shapeFields, fitBathymetry, fitBathymetry2, fitBathymetry3, riverShape, drainShape } from './bathymetry.js';
import { pickWaterBody, damFromWaterBody, sameName, ringArea } from './damFromWater.js';
import { t as tr, locale } from './i18n.js';

const f2 = (v, d = 2) => v.toLocaleString(locale(), { minimumFractionDigits: d, maximumFractionDigits: d });

/** Linie hráze: blízká a dlouhá (hráz, ne jez pod ní). */
export function pickDamLine(fc, x, y, name) {
  let best = null, bestS = Infinity;
  for (const f of fc.features) {
    const parts = f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [f.geometry.coordinates];
    // přehradní hráz se jménem nádrže má přednost před vším ostatním (jezy, jiné hráze)
    const named = name && /hr[aá]z/i.test(f.properties?.typvod_p ?? '') && sameName(f.properties?.jmeno, name);
    for (const p of parts) {
      let d = Infinity, L = 0;
      for (let i = 0; i < p.length; i++) {
        d = Math.min(d, Math.hypot(p[i][0] - x, p[i][1] - y));
        if (i) L += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
      }
      const score = d - 2 * L - (named ? 1e9 : 0);
      if (L > 40 && score < bestS) { bestS = score; best = { line: p, L, d, named: !!named }; }
    }
  }
  return best;
}

/** Hráz pojmenovaná po nádrži do NAMED_DAM_RADIUS od bodu A05 (bod A05 bývá i kilometry od hráze). */
export const NAMED_DAM_RADIUS = 5000;
export function pickNamedDam(fc, x, y, name) {
  const d = pickDamLine(fc, x, y, name);
  return d?.named && d.d <= NAMED_DAM_RADIUS ? d : null;
}

/** Semínko zátopy rybníka: buňka uvnitř polygonu s DMR do 0,5 m od hladiny, co nejblíž 100 m od osy. */
function pondSeed(g, rings, est) {
  const ax = samplePolyline(est.line, 10);
  let best = null, bd = Infinity;
  fillPolygon(g, rings, (i) => {
    if (!(Math.abs(g.data[i] - est.zs) < 0.5)) return;
    const [x, y] = g.center(i);
    let d = Infinity;
    for (const p of ax) { d = Math.min(d, Math.hypot(p.x - x, p.y - y)); if (d < 50) return; }
    if (Math.abs(d - 100) < bd) { bd = Math.abs(d - 100); best = [x, y]; }
  });
  return best;
}

/** Pás 2 buněk (5 m) vně polygonu jako záplata DMR, která terén zvedne na kótu `top`. */
function ringDike(rings, top, res = 5) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of rings[0]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const pad = 4 * res;
  const W = Math.ceil((x1 - x0 + 2 * pad) / res), H = Math.ceil((y1 - y0 + 2 * pad) / res);
  const g = new Grid({ width: W, height: H, xmin: x0 - pad, ymax: y1 + pad, res, data: new Float32Array(W * H) });
  const inside = new Uint8Array(W * H);
  fillPolygon(g, rings, (i) => { inside[i] = 1; });
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
    const i = r * W + c;
    if (inside[i]) continue;
    let near = false;
    for (let dr = -2; dr <= 2 && !near; dr++) for (let dc = -2; dc <= 2; dc++) {
      const rr = r + dr, cc = c + dc;
      if (rr >= 0 && cc >= 0 && rr < H && cc < W && inside[rr * W + cc]) { near = true; break; }
    }
    if (near) g.data[i] = top;
  }
  return { grid: g, zs: 0, raise: true };
}

/** Kruhová „zátka“ (terén zvednutý na kótu top) – uzavření hrazeného přelivu. */
function discDike([x, y], rad, top, res = 5) {
  const W = Math.ceil(2 * rad / res) + 1;
  const g = new Grid({ width: W, height: W, xmin: x - rad - res / 2, ymax: y + rad + res / 2, res, data: new Float32Array(W * W) });
  for (let r = 0; r < W; r++) for (let c = 0; c < W; c++) {
    const [cx, cy] = g.center(r * W + c);
    if (Math.hypot(cx - x, cy - y) <= rad) g.data[r * W + c] = top;
  }
  return { grid: g, zs: 0, raise: true };
}

/** Prodlouží linii o ext metrů na obou koncích (zavázání do svahů). */
export function extendLine(p, ext = 30) {
  const e = (u, v) => { const L = Math.hypot(u[0] - v[0], u[1] - v[1]) || 1; return [u[0] + (u[0] - v[0]) / L * ext, u[1] + (u[1] - v[1]) / L * ext]; };
  return [e(p[0], p[1]), ...p, e(p[p.length - 1], p[p.length - 2])];
}

/** Referenční hladina a objem z údajů A05 (mil. m³ → m³). */
export function referenceVolume(n) {
  return a05Reference(n).ref;
}

/**
 * @param {import('../data/demProvider.js').DemProvider} dem
 * @param {object} n záznam z public/data/nadrze.json
 * @param {object} [o]
 * @param {number[][]} [o.damLine] vlastní osa hráze (jinak ZABAGED)
 * @param {(m:string)=>void} [o.onStatus]
 * @param {Function} [o.fetchFn] pro queryLayer (Node)
 * @param {Function} [o.vector] (layer, bbox, opt) → FeatureCollection – předpřipravená data
 *   (staticVector.js); bez něj živý dotaz na ZABAGED
 */
/** Pás kolem osy hráze (koruna a líce), který se při zarovnání hladiny nemění. */
function damBand(g, line, rad = Math.max(15, 2 * g.res)) {
  const band = new Uint8Array(g.width * g.height);
  for (const p of samplePolyline(line, g.res / 2)) {
    for (let dy = -rad; dy <= rad; dy += g.res) for (let dx = -rad; dx <= rad; dx += g.res) {
      if (dx * dx + dy * dy > rad * rad) continue;
      const j = g.indexOf(p.x + dx, p.y + dy);
      if (j >= 0) band[j] = 1;
    }
  }
  return band;
}

export async function prepareExistingDam(dem, n, o = {}) {
  const st = o.onStatus ?? (() => {});
  const warnings = [];
  dem.patches = [];
  const vq = o.vector ?? queryLayer;
  let A05 = a05Reference(n);
  let ref = A05.ref;
  if (!ref) throw new Error(tr('U nádrže chybí kóty nebo objemy v DIBAVOD A05.', 'The reservoir has no levels or volumes in DIBAVOD A05.'));

  // 1. osa hráze
  let line = o.damLine, axis = line, derived = false;
  if (!line) {
    st(tr('hledám hráz v ZABAGED…', 'looking for the dam in ZABAGED…'));
    const fc = await vq('hraz', [n.x - 1500, n.y - 1500, n.x + 1500, n.y + 1500], { fetchFn: o.fetchFn });
    let dam = pickDamLine(fc, n.x, n.y, n.nazev);
    if (!dam) {
      // bod A05 leží daleko od hráze (velké nádrže): hráz se jménem nádrže v širším okolí
      const R = NAMED_DAM_RADIUS;
      dam = pickNamedDam(await vq('hraz', [n.x - R, n.y - R, n.x + R, n.y + R], { fetchFn: o.fetchFn }), n.x, n.y, n.nazev);
    }
    if (dam) axis = dam.line;
    else {
      // rybníky: hráz ve vrstvě ZABAGED chybí → odvodit z vodní plochy a DMR (damFromWater.js)
      st(tr('hráz v ZABAGED chybí – odvozuji ji z vodní plochy a DMR…', 'dam missing in ZABAGED – deriving it from the water body and DEM…'));
      const wp = await vq('vodniPlocha', [n.x - 1500, n.y - 1500, n.x + 1500, n.y + 1500], { fetchFn: o.fetchFn });
      const rings = pickWaterBody(wp, n);
      let est = null, g0 = null;
      if (rings) {
        let b = [Infinity, Infinity, -Infinity, -Infinity];
        for (const [x, y] of rings[0]) b = [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)];
        if (b[2] - b[0] < 15000 && b[3] - b[1] < 15000) {
          g0 = await dem.getGrid([b[0] - 120, b[1] - 120, b[2] + 120, b[3] + 120], 5);
          est = damFromWaterBody(g0, rings);
        }
      }
      if (!est) throw new Error(tr('Hráz nebyla v ZABAGED nalezena ani odvozena z vodní plochy – nakreslete osu ručně.', 'The dam was neither found in ZABAGED nor derived from the water body – draw the axis manually.'));
      axis = est.line; derived = { rings, zs: est.zs, seed: pondSeed(g0, rings, est) };
      warnings.push(tr(`Hráz v ZABAGED chybí – osa odvozena z břehu vodní plochy a DMR (${Math.round(est.length)} m, terén za hrází o ${f2(est.drop, 1)} m níž než hladina). Zkontrolujte ji v mapě.`, `Dam missing in ZABAGED – axis derived from the water body shore and DEM (${Math.round(est.length)} m, terrain behind the dam ${f2(est.drop, 1)} m below the water level). Check it on the map.`));
    }
    line = extendLine(axis, 30);
  }

  // 2. hladina v DMR: na které straně osy je plochá voda
  st(tr('hledám hladinu nádrže v DMR…', 'looking for the water level in the DEM…'));
  const m = axis[Math.floor(axis.length / 2)], m2 = axis[Math.max(0, Math.floor(axis.length / 2) - 1)] === m ? axis[Math.floor(axis.length / 2) + 1] : axis[Math.floor(axis.length / 2) - 1];
  const L = Math.hypot(m[0] - m2[0], m[1] - m2[1]) || 1;
  const nrm = [-(m[1] - m2[1]) / L, (m[0] - m2[0]) / L];
  const probe = await dem.getGrid([m[0] - 260, m[1] - 260, m[0] + 260, m[1] + 260], 5);
  let seedXY = null, best = Infinity, zs = NaN, resPoly = null;
  // a) přednostně polygon vodní plochy ZABAGED: největší plocha do 250 m od osy hráze,
  //    semínko v ní ~100 m od osy, hladina = medián DMR v polygonu u hráze
  try {
    const wp = await vq('vodniPlocha', [m[0] - 800, m[1] - 800, m[0] + 800, m[1] + 800], { fetchFn: o.fetchFn });
    const distAxis = (x, y) => { let d = Infinity; for (const p of samplePolyline(axis, 5)) d = Math.min(d, Math.hypot(p.x - x, p.y - y)); return d; };
    // kandidát: polygon do 250 m od osy, jehož hladina v DMR u hráze leží v rozsahu kót
    // nádrže (vylučuje řeku pod hrází); z nich největší
    const lo = (n.kota_stal ?? ref.level - 15) - 5, hi = Math.max(n.kota_ovl ?? 0, ref.level) + 2;
    let bestA = 0;
    // osa odvozená z vodní plochy: polygon, hladina i semínko jsou známé z odvození
    // (u dlouhých os může okolí středu osy ležet v rákosí nad hladinou a polygon by vypadl)
    if (derived?.seed) { resPoly = derived.rings; zs = derived.zs; seedXY = derived.seed; bestA = Infinity; }
    for (const ft of wp.features) {
      const gm = ft.geometry; if (!gm) continue;
      for (const rings of gm.type === 'MultiPolygon' ? gm.coordinates : gm.type === 'Polygon' ? [gm.coordinates] : []) {
        let A = 0; const ring = rings[0];
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) A += (ring[j][0] + ring[i][0]) * (ring[j][1] - ring[i][1]);
        A = Math.abs(A / 2);
        if (A <= bestA) continue;
        let dmin = Infinity;
        for (let i = 0; i < ring.length; i += Math.max(1, Math.floor(ring.length / 400))) dmin = Math.min(dmin, distAxis(ring[i][0], ring[i][1]));
        if (dmin > 250) continue;
        const cells = [];
        fillPolygon(probe, rings, (i) => cells.push(i));
        const zz = [];
        let seed = null, bd = Infinity;
        for (const i of cells) {
          const z = probe.data[i]; if (!isFinite(z)) continue;
          const [x, y] = probe.center(i);
          const d = distAxis(x, y);
          if (d < 260) zz.push(z);
          if (Math.abs(d - 100) < bd) { bd = Math.abs(d - 100); seed = [x, y]; }
        }
        if (!zz.length) continue;
        zz.sort((p, q) => p - q);
        const zm = zz[Math.floor(zz.length / 2)];
        if (zm < lo || zm > hi) continue;
        // celý polygon musí ležet v rozsahu kót nádrže – ne tok pod hrází, který k ní jen
        // přiléhá (Lipno II: polygon Vltavy s mediánem o 100 m níž)
        let gx0 = Infinity, gy0 = Infinity, gx1 = -Infinity, gy1 = -Infinity;
        for (const [x, y] of ring) { gx0 = Math.min(gx0, x); gx1 = Math.max(gx1, x); gy0 = Math.min(gy0, y); gy1 = Math.max(gy1, y); }
        const big = (gx1 - gx0) * (gy1 - gy0) > 4e6;
        if (big) {
          const cg = await dem.getGrid([gx0, gy0, gx1, gy1], 20);
          const za = [];
          fillPolygon(cg, rings, (i) => { if (isFinite(cg.data[i])) za.push(cg.data[i]); });
          za.sort((p, q) => p - q);
          const zmed = za[Math.floor(za.length / 2)];
          if (za.length && (zmed < lo || zmed > hi)) continue;
        }
        bestA = A; seedXY = seed; zs = zm; resPoly = rings;
      }
    }
  } catch { /* bez ZABAGED: náhradní postup níže */ }
  // b) náhradně: na které straně osy je plochý terén poblíž oficiálních kót
  if (!seedXY) for (const sg of [1, -1]) for (const dd of [40, 70, 100, 150, 200]) {
    const q = [m[0] + sg * nrm[0] * dd, m[1] + sg * nrm[1] * dd];
    const vals = [];
    for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) vals.push(probe.sample(q[0] + i * 5, q[1] + j * 5));
    if (vals.some((v) => !isFinite(v))) continue;
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length);
    const lo = (n.kota_stal ?? ref.level - 15) - 5, hi = Math.max(n.kota_ovl ?? 0, ref.level) + 2;
    const score = sd * 20 + (mean < lo ? lo - mean : mean > hi ? mean - hi : 0);
    if (score < best) { best = score; seedXY = q; zs = mean; }
  }
  if (!seedXY) throw new Error(tr('Hladinu nádrže se v DMR nepodařilo najít.', 'The reservoir water level could not be found in the DEM.'));
  // DMR na vodní ploše není plochý (šum, bloky skenování s různou hladinou, obnažený břeh) –
  // viz waterLevel.js. Polygon vodní plochy ZABAGED se zarovná na medián DMR: voda přesně
  // na hladinu, nahoru i dolů (bloky skenování s jinou hladinou, šum).
  let flat = null;
  if (resPoly) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of resPoly[0]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const pg = await dem.getGrid([x0 - 10, y0 - 10, x1 + 10, y1 + 10], 5);
    const inside = new Uint8Array(pg.width * pg.height);
    fillPolygon(pg, resPoly, (i) => { inside[i] = 1; });
    // pás kolem osy hráze (koruna a líce) se nezarovná – polygon přes hráz často přesahuje
    // obnažené dno hledá jen u nádrže snímkované při hladině aspoň 2 m pod kótou zásobního
    // prostoru (u plné nádrže stoupá k břehu jen interpolace DMR přes vodu)
    const full = n.kota_zas || n.kota_ovl || null;
    const zMed = (() => { const v = []; for (let i = 0; i < inside.length; i++) if (inside[i] && isFinite(pg.data[i])) v.push(pg.data[i]); v.sort((a, b) => a - b); return v[v.length >> 1]; })();
    const keepBed = full != null && zMed < full - 2;
    const fw = flattenWater(pg.data, inside, { barrier: damBand(pg, line), width: pg.width, seed: pg.indexOf(seedXY[0], seedXY[1]), keepBed });
    if (fw.n > 20) {
      zs = fw.zs;
      const cell = pg.res * pg.res / 1e4;
      if (fw.spread > 1 || fw.bed) {
        const parts = [];
        if (fw.low) parts.push(tr(`${f2(fw.low * cell, 1)} ha víc než 1 m pod ní zvednuto`, `${f2(fw.low * cell, 1)} ha more than 1 m below it raised`));
        if (fw.high) parts.push(tr(`${f2(fw.high * cell, 1)} ha víc než 1 m nad ní sníženo`, `${f2(fw.high * cell, 1)} ha more than 1 m above it lowered`));
        if (fw.bed) parts.push(tr(`${f2(fw.bed * cell, 1)} ha obnaženého dna (stoupá od vody ke břehu) ponecháno jako terén`, `${f2(fw.bed * cell, 1)} ha of exposed bed (rising from the water to the shore) kept as terrain`));
        warnings.push(tr(`Hladina nádrže v DMR není plochá (rozptyl ${f2(fw.spread, 1)} m) – vodní plocha ZABAGED zarovnána na ${f2(zs, 2)} m n. m.${parts.length ? ` (${parts.join('; ')})` : ''}.`, `The reservoir surface in the DEM is not flat (spread ${f2(fw.spread, 1)} m) – the ZABAGED water body was levelled to ${f2(zs, 2)} m a.s.l.${parts.length ? ` (${parts.join('; ')})` : ''}.`));
      }
      flat = { grid: new Grid({ width: pg.width, height: pg.height, xmin: pg.xmin, ymax: pg.ymax, res: pg.res, data: fw.depth }), zs, set: true };
      dem.patches = [flat];
    }
  }
  zs = Math.round(zs * 100) / 100;
  // Kóta A05 vysoko nad hladinou v DMR, k níž objem nemůže patřit (už vrstva vody mezi
  // hladinou a kótou nad vodní plochou by měla víc): objem A05 patří k běžné hladině.
  if (resPoly) {
    const layer = Math.abs(ringArea(resPoly[0])) * (ref.level - zs);
    const low = a05Reference(n, zs, Math.abs(ringArea(resPoly[0])));
    if (low.ref && low.ref.level < ref.level - 0.05) {
      warnings.push(tr(`Objem A05 ${f2(ref.volume / 1e6, 2)} mil. m³ nemůže odpovídat kótě ${f2(ref.level, 2)} m n. m. (vrstva nad hladinou v DMR by sama měla ${f2(layer / 1e6, 2)} mil. m³) – nádrž byla snímkována při nízké hladině, kalibrace na ${low.ref.what} při ${f2(low.ref.level, 2)} m n. m.`, `The A05 volume ${f2(ref.volume / 1e6, 2)} M m³ cannot belong to level ${f2(ref.level, 2)} m a.s.l. (the layer above the DEM water level alone would hold ${f2(layer / 1e6, 2)} M m³) – the reservoir was scanned at a low level, calibrated to ${low.ref.what} at ${f2(low.ref.level, 2)} m a.s.l.`));
      A05 = low; ref = low.ref;
    } else if (ref.level > zs + 0.3 && layer > 1.2 * ref.volume) {
      warnings.push(tr(`Objem A05 ${f2(ref.volume / 1e6, 2)} mil. m³ nemůže odpovídat kótě ${f2(ref.level, 2)} m n. m. (vrstva nad hladinou v DMR by sama měla ${f2(layer / 1e6, 2)} mil. m³) – objem vztažen k hladině v DMR ${f2(zs, 2)} m n. m.`, `The A05 volume ${f2(ref.volume / 1e6, 2)} M m³ cannot belong to level ${f2(ref.level, 2)} m a.s.l. (the layer above the DEM water level alone would hold ${f2(layer / 1e6, 2)} M m³) – the volume is related to the DEM water level ${f2(zs, 2)} m a.s.l.`));
      ref = { ...ref, level: zs, what: `${ref.what} ${tr('při hladině v DMR', 'at the DEM water level')}` };
    }
  }

  // koruna hráze z DMR (80. percentil po ose bez prodloužení)
  const crestZ = samplePolyline(axis, 2).map((p) => probe.sample(p.x, p.y)).filter(isFinite).sort((a, b) => a - b);
  let crest = crestZ[Math.floor(crestZ.length * 0.8)] ?? (n.kota_ovl ?? ref.level) + 1.5;
  // koruna z DMR pod kótou A05: osa ZABAGED vede po přelivu / vodě nebo DMR korunu
  // nezachytil (pilířová hráz, most) – koruna aspoň 0,5 m nad nejvyšší kótou A05
  const kTop = Math.max(n.kota_zas || 0, n.kota_ovl || 0);
  if (kTop && crest < kTop + 0.3) {
    warnings.push(tr(`Koruna hráze v DMR (${f2(crest, 2)} m n. m.) není nad kótou A05 ${f2(kTop, 2)} m n. m. – osa vede přes přeliv nebo vodu; koruna uvažována ${f2(kTop + 0.5, 2)} m n. m.`, `The dam crest in the DEM (${f2(crest, 2)} m a.s.l.) is not above the A05 level ${f2(kTop, 2)} m a.s.l. – the axis crosses a spillway or water; crest taken as ${f2(kTop + 0.5, 2)} m a.s.l.`));
    crest = kTop + 0.5;
  }
  const zBed = n.vyska_hraze ? crest - n.vyska_hraze : null;

  // 3. zátopa nad plochou hladinou → maska vodní plochy
  st(tr('zátopa nad hladinou z DMR…', 'flood above the water level from the DEM…'));
  const L1 = Math.max(ref.level, zs, n.kota_ovl ?? 0) + 0.5;
  let dike = null;
  let r1 = await computeReservoirAuto(dem, line, { res: 5, crestLevel: Math.max(L1, crest), seedXY, spillBelow: zs - 3, spillIgnoreRadius: 30, onStatus: o.onStatus });
  // Přeliv už na hladině skenování není skutečný: zátopa došla do jiné části nádrže (jiný
  // polygon ZABAGED, skenovaný při nižší hladině). Zarovnat i ten polygon a zopakovat.
  const extraFlats = [];
  for (let k = 0; flat && k < 8 && r1.spill && r1.spill.level <= zs + 0.05; k++) {
    const [sx, sy] = r1.spill.xy;
    let wpS;
    try { wpS = await vq('vodniPlocha', [sx - 15, sy - 15, sx + 15, sy + 15], { fetchFn: o.fetchFn }); } catch { break; }
    let added = 0;
    for (const ft of wpS.features) {
      const gm = ft.geometry; if (!gm) continue;
      for (const rings of gm.type === 'MultiPolygon' ? gm.coordinates : gm.type === 'Polygon' ? [gm.coordinates] : []) {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const [x, y] of rings[0]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
        if (sx < x0 - 15 || sx > x1 + 15 || sy < y0 - 15 || sy > y1 + 15) continue;
        const pg = await dem.getGrid([x0 - 10, y0 - 10, x1 + 10, y1 + 10], 5);
        const inside = new Uint8Array(pg.width * pg.height);
        fillPolygon(pg, rings, (i) => { inside[i] = 1; });
        const fw = flattenWater(pg.data, inside, { barrier: damBand(pg, line), zs });
        if (!fw.n) continue;
        extraFlats.push({ grid: new Grid({ width: pg.width, height: pg.height, xmin: pg.xmin, ymax: pg.ymax, res: pg.res, data: fw.depth }), zs, set: true, area: fw.n * pg.res * pg.res, low: fw.low * pg.res * pg.res });
        added++;
      }
    }
    if (!added) break;
    dem.patches = [flat, ...extraFlats];
    st(tr('zarovnávám další části vodní plochy…', 'levelling other parts of the water body…'));
    r1 = await computeReservoirAuto(dem, line, { res: 5, crestLevel: Math.max(L1, crest), seedXY, spillBelow: zs - 3, spillIgnoreRadius: 30, onStatus: o.onStatus });
  }
  if (extraFlats.length) {
    const A = extraFlats.reduce((t, f) => t + f.area, 0), lowA = extraFlats.reduce((t, f) => t + f.low, 0);
    warnings.push(tr(`Nádrž je ve vodních plochách ZABAGED rozdělená a část byla skenovaná při jiné hladině – dalších ${extraFlats.length} ploch (${f2(A / 1e4, 0)} ha, z toho ${f2(lowA / 1e4, 0)} ha víc než 1 m pod hladinou) zarovnáno na ${f2(zs, 2)} m n. m.`, `The reservoir is split in the ZABAGED water bodies and part of it was scanned at another level – ${extraFlats.length} more areas (${f2(A / 1e4, 0)} ha, of which ${f2(lowA / 1e4, 0)} ha more than 1 m below the level) levelled to ${f2(zs, 2)} m a.s.l.`));
  }
  // Rybník s osou odvozenou z břehu: okolí bývá jen o decimetry výš než hladina (mokřady,
  // louky) a vodu drží nízké hráze po obvodu, které DMR 5 m nezachytí. Když se voda při
  // referenční hladině rozlije daleko za vodní plochu ZABAGED, doplní se po obvodu polygonu
  // pás terénu na kótu hladiny + 0,3 m (jen tam, kde je terén nižší).
  if (derived && resPoly) {
    const polyA = Math.abs(ringArea(resPoly[0]));
    const aRef = atLevel(r1.curve, ref.level).area;
    const leak = r1.maxLevel < Math.max(ref.level - 0.1, zs + 0.05); // voda odtéká mimo osu
    if (aRef > 1.3 * polyA || leak) {
      dike = ringDike(resPoly, Math.min(crest, Math.max(ref.level, zs, n.kota_ovl ?? 0) + 0.3));
      dem.patches = [...dem.patches, dike];
      st(tr('doplňuji obvodové hráze rybníka…', 'adding perimeter dikes of the pond…'));
      r1 = await computeReservoirAuto(dem, line, { res: 5, crestLevel: Math.max(L1, crest), seedXY, spillBelow: zs - 3, spillIgnoreRadius: 30, onStatus: o.onStatus });
      warnings.push(leak && aRef <= 1.3 * polyA
        ? tr(`Voda v DMR odtéká už při ${f2(r1.maxLevel, 2)} m n. m. mimo odvozenou osu hráze – po obvodu rybníka doplněny nízké hráze, které DMR nezachytí.`, `In the DEM water already escapes past the derived dam axis at ${f2(r1.maxLevel, 2)} m a.s.l. – low dikes the DEM does not capture were added around the pond.`)
        : tr(`Okolí vodní plochy leží jen těsně nad hladinou (při ${f2(ref.level, 2)} m n. m. by se voda rozlila na ${f2(aRef / 1e4, 1)} ha) – po obvodu rybníka doplněny nízké hráze, které DMR nezachytí.`, `The surroundings of the water body lie just above the level (at ${f2(ref.level, 2)} m a.s.l. water would spread over ${f2(aRef / 1e4, 1)} ha) – low dikes the DEM does not capture were added around the pond.`));
    }
  }
  // Přeliv u hráze pod kótou A05: hrazený bezpečnostní přeliv (stavidla DMR nezachytí) –
  // přeliv se v místě odtoku uzavře a zátopa přepočte (nejvýš 5×)
  const gates = [];
  for (let k = 0; k < 5 && kTop && r1.spill && r1.spill.level < Math.min(kTop, crest) - 0.05; k++) {
    let dAx = Infinity;
    for (const p of samplePolyline(line, 2)) dAx = Math.min(dAx, Math.hypot(p.x - r1.spill.xy[0], p.y - r1.spill.xy[1]));
    if (dAx > 300) break;
    gates.push(discDike(r1.spill.xy, 40, crest));
    dem.patches = [...dem.patches, gates[gates.length - 1]];
    st(tr('uzavírám hrazený přeliv…', 'closing the gated spillway…'));
    r1 = await computeReservoirAuto(dem, line, { res: 5, crestLevel: Math.max(L1, crest), seedXY, spillBelow: zs - 3, spillIgnoreRadius: 30, onStatus: o.onStatus });
  }
  if (gates.length) warnings.push(tr(`Voda v DMR odtékala u hráze pod kótou A05 ${f2(kTop, 2)} m n. m. (hrazený bezpečnostní přeliv) – přeliv uzavřen ${gates.length}× do koruny.`, `In the DEM water escaped at the dam below the A05 level ${f2(kTop, 2)} m a.s.l. (gated spillway) – spillway closed up to the crest ${gates.length}×.`));
  const g1 = r1.grid, z1 = g1.data;
  // Přeliv v DMR (bezpečnostní přeliv, nízké místo v koruně): hladinu dál omezuje jeho
  // kóta – jinak by zátopa nad vyhloubeným dnem tekla přelivem do údolí pod hrází.
  const top = Math.min(crest, r1.maxLevel);
  if (r1.spill && r1.spill.level < crest - 0.05) warnings.push(tr(`V DMR přetéká voda při ${f2(r1.spill.level, 2)} m n. m. (bezpečnostní přeliv nebo nízké místo koruny) – max. hladina omezena.`, `In the DEM water overflows at ${f2(r1.spill.level, 2)} m a.s.l. (spillway or a low point of the crest) – max. level limited.`));
  const N1 = g1.width * g1.height;
  // Hladina v DMR není přesně plochá (interpolace vodních ploch, vlny) – vodní plochu proto
  // vymezíme polygonem ZABAGED „Vodní plocha“ a hladinu vezmeme jako medián DMR uvnitř.
  // Do masky jen buňky dosažitelné od semínka do hladiny zs + 2 m (ne okolní rybníky).
  const reach = zs + 2;
  let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
  for (const i of r1.order) {
    if (r1.levels[i] > reach) break;
    const [x, y] = g1.center(i);
    if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y;
  }
  const inPoly = new Uint8Array(N1);
  let polys = 0;
  try {
    st(tr('vodní plocha ze ZABAGED…', 'water body from ZABAGED…'));
    const wp = await vq('vodniPlocha', [bx0, by0, bx1, by1], { fetchFn: o.fetchFn });
    for (const ft of wp.features) {
      const gm = ft.geometry; if (!gm) continue;
      const parts = gm.type === 'MultiPolygon' ? gm.coordinates : gm.type === 'Polygon' ? [gm.coordinates] : [];
      for (const rings of parts) { fillPolygon(g1, rings, (i) => { inPoly[i] = 1; }); polys++; }
    }
  } catch (e) { warnings.push(tr('Vodní plochu ze ZABAGED se nepodařilo načíst – použita rovinatost DMR.', 'Failed to load the ZABAGED water body – DEM flatness used instead.')); }
  const isWater = (i) => r1.levels[i] <= reach && (polys ? inPoly[i] : Math.abs(z1[i] - zs) <= 1);
  const zw = [];
  let c0 = Infinity, rr0 = Infinity, c1 = -1, rr1 = -1, nMask = 0;
  for (const i of r1.order) {
    if (r1.levels[i] > reach) break;
    if (!isWater(i)) continue;
    const c = i % g1.width, r = (i - c) / g1.width;
    if (c < c0) c0 = c; if (c > c1) c1 = c; if (r < rr0) rr0 = r; if (r > rr1) rr1 = r;
    nMask++; zw.push(z1[i]);
  }
  if (!nMask) throw new Error(tr('V DMR nebyla nalezena vodní hladina nádrže.', 'No reservoir water surface was found in the DEM.'));
  zw.sort((p, q) => p - q);
  zs = Math.round(zw[Math.floor(zw.length / 2)] * 100) / 100;
  c0 = Math.max(0, c0 - 3); rr0 = Math.max(0, rr0 - 3); c1 = Math.min(g1.width - 1, c1 + 3); rr1 = Math.min(g1.height - 1, rr1 + 3);
  const W = c1 - c0 + 1, H = rr1 - rr0 + 1;
  const mask = new Uint8Array(W * H), zc = new Float32Array(W * H);
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
    const i = (rr0 + r) * g1.width + c0 + c;
    zc[r * W + c] = z1[i];
    if (isWater(i)) mask[r * W + c] = 1;
  }
  // jen souvislá vodní plocha obsahující semínko (ne vývar pod hrází ani okolní rybníky)
  {
    let sc = Math.floor((seedXY[0] - g1.xmin) / g1.res) - c0, sr = Math.floor((g1.ymax - seedXY[1]) / g1.res) - rr0;
    let s0 = sr * W + sc;
    if (!(sc >= 0 && sr >= 0 && sc < W && sr < H && mask[s0])) {
      let bd = Infinity;
      for (let i = 0; i < W * H; i++) if (mask[i]) { const d = Math.hypot((i % W) - sc, Math.floor(i / W) - sr); if (d < bd) { bd = d; s0 = i; } }
    }
    const comp = new Uint8Array(W * H), st2 = [s0];
    comp[s0] = 1;
    while (st2.length) {
      const i = st2.pop(), c = i % W, r = (i - c) / W;
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        const cc = c + dc, rr = r + dr, j = rr * W + cc;
        if (cc >= 0 && rr >= 0 && cc < W && rr < H && mask[j] && !comp[j]) { comp[j] = 1; st2.push(j); }
      }
    }
    let kept = 0;
    for (let i = 0; i < W * H; i++) { mask[i] = comp[i]; kept += comp[i]; }
    if (kept < 0.7 * nMask) warnings.push(tr(`Vodní plocha je rozdělená – dno vyhloubeno jen v části souvislé s hrází (${Math.round(100 * kept / nMask)} %).`, `The water body is split – the bed is carved only in the part connected to the dam (${Math.round(100 * kept / nMask)} %).`));
    nMask = kept;
  }
  const damCells = [];
  for (const i of r1.damCells) {
    const c = (i % g1.width) - c0, r = Math.floor(i / g1.width) - rr0;
    if (c >= 0 && r >= 0 && c < W && r < H) damCells.push(r * W + c);
  }

  let Dd = zBed != null ? zs - zBed : null;
  if (Dd != null && Dd < 1) { warnings.push(tr(`Výška hráze (${n.vyska_hraze} m) neodpovídá DMR – hloubka u hráze dopočtena z objemu.`, `The dam height (${n.vyska_hraze} m) does not match the DEM – depth at the dam derived from the volume.`)); Dd = null; }

  // 4. tvar dna a kalibrace na objem při referenční hladině
  st(tr('kalibruji tvar dna na objem nádrže…', 'calibrating the bed shape to the reservoir volume…'));
  let f = shapeFields(mask, W, H, damCells);
  // varianta tvaru dna (o.bathy): shape 'shore' (střed vodní plochy) | 'river' (osa toku
  // ZABAGED = nejhlubší místo řezu); a: číslo, nebo 'fit' = podle objemu stálého nadržení
  const bathy = { shape: 'shore', a: 1, ...(n.bathy ?? {}), ...(o.bathy ?? {}) };
  const maskGrid = new Grid({ width: W, height: H, xmin: g1.xmin + c0 * g1.res, ymax: g1.ymax - rr0 * g1.res, res: g1.res, data: zc });
  let riverCells = 0;
  if (bathy.shape === 'river') {
    try {
      const [mx0, my0, mx1, my1] = maskGrid.bbox;
      const fcR = await vq('vodniTok', [mx0, my0, mx1, my1], { fetchFn: o.fetchFn });
      const river = new Uint8Array(W * H);
      for (const ft of fcR.features) {
        const gm = ft.geometry; if (!gm) continue;
        for (const ln of gm.type === 'LineString' ? [gm.coordinates] : gm.type === 'MultiLineString' ? gm.coordinates : []) {
          for (const c of rasterizePolyline(maskGrid, ln).cells) if (mask[c]) { river[c] = 1; riverCells++; }
        }
      }
      if (riverCells > 3) f = riverShape(f, mask, W, H, river);
      else { warnings.push(tr('Osa toku ZABAGED v nádrži nenalezena – příčný tvar dna podle středu vodní plochy.', 'ZABAGED stream axis not found in the reservoir – cross-section shape follows the centre of the water body.')); bathy.shape = 'shore'; }
    } catch { warnings.push(tr('Osu toku ZABAGED se nepodařilo načíst – příčný tvar dna podle středu vodní plochy.', 'Failed to load the ZABAGED stream axis – cross-section shape follows the centre of the water body.')); bathy.shape = 'shore'; }
  }
  if (bathy.drain !== false) f = drainShape(f, W, H);
  if (f.unreached > 0.2 * nMask) warnings.push(tr('Část vodní plochy nesouvisí s hrází (jiná nádrž nebo zdrž) – dno tam není vyhloubeno.', 'Part of the water body is not connected to the dam (another reservoir or weir pool) – the bed is not carved there.'));
  const cellA = g1.res * g1.res;
  const Vflat = atLevel(r1.curve, ref.level).volume;
  if (ref.level > r1.maxLevel + 0.05) warnings.push(tr(`Referenční hladina ${ref.level} m n. m. je nad maximem bez přelivu v DMR (${f2(r1.maxLevel, 2)}) – kalibrace je nejistá.`, `The reference level ${ref.level} m a.s.l. is above the DEM maximum without overflow (${f2(r1.maxLevel, 2)}) – the calibration is uncertain.`));
  // objem při hladině L pro dané hloubky: DMR nad hladinou (r1) + vyhloubené dno
  const volumeAt = (L) => {
    const base = L <= r1.curve.h[0] ? 0 : atLevel(r1.curve, Math.min(L, r1.maxLevel)).volume;
    return (depth) => {
      let v = base;
      for (let i = 0; i < W * H; i++) {
        if (!depth[i]) continue;
        v += (Math.max(0, L - Math.min(zc[i], zs - depth[i])) - Math.max(0, L - zc[i])) * cellA;
      }
      return v;
    };
  };
  const volume = volumeAt(ref.level);
  // druhý objem pro podélný tvar: stálé nadržení (pod hladinou, údaj nezávislý na kalibraci)
  // spolehlivý objem (a plocha) A05 pod referenční kótou: další podmínka pro tvar dna
  const below = A05.points.filter((p) => p.level < ref.level - 0.3);
  const vb = below.filter((p) => p.volumeOk).pop(), ab = below.filter((p) => p.areaOk).pop();
  const off = vb ? { L: vb.level, V: vb.volume } : null;
  const areaAt = (L) => {
    const base = L <= r1.curve.h[0] ? 0 : atLevel(r1.curve, Math.min(L, r1.maxLevel)).area;
    return (depth) => {
      let a = base;
      for (let i = 0; i < W * H; i++) if (depth[i] && zc[i] >= L && zs - depth[i] < L) a += cellA;
      return a;
    };
  };
  const fitOpt = { volume, target: ref.volume, Dd: Dd ?? undefined, a: typeof bathy.a === 'number' ? bathy.a : 1 };
  if (bathy.Dd > 0 && Dd) fitOpt.Dd = Dd * bathy.Dd; // uložený poměr hloubky u hráze
  // volný parametr z objemu stálého nadržení: 'a' (podélný tvar) nebo 'Dd' (hloubka u hráze)
  // 'fit' = podle objemu, 'fitA' = podle plochy A05 při nižší kótě
  const freeP = bathy.a === 'fit' || bathy.a === 'fitA' ? 'a' : bathy.Dd === 'fit' || bathy.Dd === 'fitA' ? 'Dd' : null;
  const byArea = bathy.a === 'fitA' || bathy.Dd === 'fitA';
  if (freeP && !byArea && off) Object.assign(fitOpt, { volume2: volumeAt(off.L), target2: off.V, free: freeP });
  if (freeP && byArea && ab) Object.assign(fitOpt, { volume2: areaAt(ab.level), target2: ab.area, free: freeP, DdMin: 0.3 });
  // objem i plocha při nižší kótě: a z objemu, Dd z plochy
  const three = bathy.a === 'fit' && bathy.Dd === 'fitA' && off && ab && fitOpt.Dd > 0;
  if (three) Object.assign(fitOpt, { volume2: volumeAt(off.L), target2: off.V, free: 'a', area3: areaAt(ab.level), target3: ab.area, DdMin: 0.3 });
  let fit = three ? fitBathymetry3(f, fitOpt) : fitBathymetry2(f, fitOpt);
  if (fit.note) warnings.push(fit.note.charAt(0).toUpperCase() + fit.note.slice(1) + '.');
  const patch = {
    grid: new Grid({ width: W, height: H, xmin: g1.xmin + c0 * g1.res, ymax: g1.ymax - rr0 * g1.res, res: g1.res, data: fit.depth }),
    zs,
  };
  // obvodová hráz až po dnu: vyhloubení navazujících vodních ploch (přítok) ji nesmí prorazit
  dem.patches = [...(flat ? [flat, ...extraFlats] : []), patch, ...(dike ? [dike] : []), ...gates];

  // místo průlomu: nejhlubší buňka u hráze → nejbližší bod osy
  let deep = -1, dmax = -1;
  for (const i of damCells) for (let dr = -3; dr <= 3; dr++) for (let dc = -3; dc <= 3; dc++) {
    const j = i + dr * W + dc;
    if (j >= 0 && j < W * H && fit.depth[j] > dmax) { dmax = fit.depth[j]; deep = j; }
  }
  const dx = patch.grid.xmin + ((deep % W) + 0.5) * g1.res, dy = patch.grid.ymax - (Math.floor(deep / W) + 0.5) * g1.res;
  let footXY = axis[0], fd = Infinity;
  for (const p of samplePolyline(axis, 2)) { const d = Math.hypot(p.x - dx, p.y - dy); if (d < fd) { fd = d; footXY = [p.x, p.y]; } }
  let bed = zs - fit.Dd;

  // 5. zátopa nad vyhloubeným dnem
  st(tr('zátopa nad syntetickým dnem…', 'flood over the synthetic bed…'));
  // semínko v nejhlubším místě dna: čára H–A–V pak začíná u dna (ze semínka 100 m od hráze
  // by začínala až v jeho výšce a objem pod ní by byl soustředěn v prvním bodě)
  let deepest = -1;
  {
    // ne přímo na ose hráze (buňka hráze nemůže být semínkem) – aspoň 3 buňky od ní
    const nearDam = new Uint8Array(W * H);
    for (const c0 of damCells) {
      const c = c0 % W, rr = (c0 - c) / W;
      for (let dr = -3; dr <= 3; dr++) for (let dc = -3; dc <= 3; dc++) {
        const cc = c + dc, r2 = rr + dr;
        if (cc >= 0 && r2 >= 0 && cc < W && r2 < H) nearDam[r2 * W + cc] = 1;
      }
    }
    for (let i = 0, dm = 0; i < W * H; i++) if (fit.depth[i] > dm && !nearDam[i]) { dm = fit.depth[i]; deepest = i; }
  }
  const deepXY = deepest >= 0
    ? [patch.grid.xmin + ((deepest % W) + 0.5) * g1.res, patch.grid.ymax - (Math.floor(deepest / W) + 0.5) * g1.res]
    : seedXY;
  let r = await computeReservoirAuto(dem, line, { res: 5, crestLevel: top, seedXY: deepXY, spillBelow: bed - 2, onStatus: o.onStatus });
  // Objem nad vyhloubeným terénem se od odhadu z první zátopy může mírně lišit (vyhloubení
  // buněk těsně nad referenční hladinou, jiné ořezání oblasti) – jeden opravný krok.
  const v1 = atLevel(r.curve, ref.level).volume;
  const diag = { v1: v1 / ref.volume, b0: fit.b, v2est: fit.v2 ?? null, res: r.grid.res, resFit: g1.res };
  if (Math.abs(v1 / ref.volume - 1) > 0.02) {
    st(tr('upřesňuji kalibraci dna…', 'refining the bed calibration…'));
    fit = fitBathymetry(f, { volume, target: ref.volume * ref.volume / v1, Dd: fit.Dd, a: fit.a });
    patch.grid.data.set(fit.depth);
    r = await computeReservoirAuto(dem, line, { res: 5, crestLevel: top, seedXY: deepXY, spillBelow: zs - fit.Dd - 2, onStatus: o.onStatus });
  }
  diag.b1 = fit.b;
  bed = zs - fit.Dd;
  r.zFoot = bed;
  r.footXY = footXY;
  r.crestLevel = crest;
  r.dam.leftTied = r.dam.rightTied = true;
  const atRef = atLevel(r.curve, ref.level);
  const zas = n.kota_zas ? atLevel(r.curve, n.kota_zas) : null;
  // pojistka proti rozlití mimo nádrž (chybějící data DMR, přeliv do sedla, špatná hladina)
  // oficiální plocha: A05, pokud zhruba odpovídá vodní ploše ZABAGED; jinak je údaj A05
  // zřejmě chybný (u rybníků častý) a ke kontrole slouží plocha ZABAGED (hladina při skenování)
  const polyA = resPoly ? Math.abs(ringArea(resPoly[0])) : null;
  let offA = n.pl_zas ? n.pl_zas * 1e4 : null, offSrc = 'A05';
  if (polyA && (!offA || offA < polyA / 1.6 || offA > polyA * 1.6)) {
    if (offA) warnings.push(tr(`Plocha zásobního prostoru v A05 (${f2(n.pl_zas, 1)} ha) neodpovídá vodní ploše ZABAGED (${f2(polyA / 1e4, 1)} ha) – ke kontrole se použije ZABAGED.`, `The A05 conservation-pool area (${f2(n.pl_zas, 1)} ha) does not match the ZABAGED water body (${f2(polyA / 1e4, 1)} ha) – ZABAGED is used for the check.`));
    offA = polyA; offSrc = 'ZABAGED';
  }
  if (zas && offA && zas.area > 1.5 * offA) warnings.push(tr(`Zatopená plocha modelu ${f2(zas.area / 1e4, 1)} ha je výrazně větší než ${offSrc === 'A05' ? 'oficiální' : 'vodní plocha ZABAGED'} ${f2(offA / 1e4, 1)} ha – výsledek je nespolehlivý (zkontrolujte DMR a přeliv).`, `The modelled flooded area ${f2(zas.area / 1e4, 1)} ha is much larger than the ${offSrc === 'A05' ? 'official one' : 'ZABAGED water body'} ${f2(offA / 1e4, 1)} ha – the result is unreliable (check the DEM and the spillway).`));
  r.existing = {
    id: n.id, nazev: n.nazev, tok: n.tok, typ_hraze: n.typ_hraze, vyska_hraze: n.vyska_hraze,
    bathySource: !!(n.bathy || o.bathy), zs, crest, bed, ref, a05: { hyp: A05.hyp, notes: A05.notes, points: A05.points }, fit: { Dd: fit.Dd, a: fit.a, b: fit.b, note: fit.note, shape: bathy.shape, riverCells, err2: fit.err2 ?? null, diag, DdFactor: Dd ? fit.Dd / Dd : null },
    modelVolumeRef: atRef.volume, modelAreaZas: zas?.area, officialAreaZas: offA, officialAreaSrc: offSrc,
    maskArea: nMask * cellA, lmax: f.lmax * g1.res, warnings, scanSpill: r1.spill,
    official: {
      kota_stal: n.kota_stal, kota_zas: n.kota_zas, kota_ovl: n.kota_ovl, obj_stal: n.obj_stal, obj_zas: n.obj_zas, obj_celk: n.obj_celk,
      pl_stal: n.pl_stal, pl_zas: n.pl_zas, pl_ovl: n.pl_ovl, delka_hraze: n.delka_hraze, vyska_hraze: n.vyska_hraze,
    },
    waterPolyArea: polyA,
  };
  return { r, damLine: line };
}
