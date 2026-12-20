// Příprava existující nádrže pro výpočet zátopy a 2D model protržení:
//  1. osa hráze z ZABAGED (vrstva Přehradní hráz, jez) u souřadnic nádrže z DIBAVOD A05,
//  2. hladina v DMR (kóta v době leteckého skenování) a vodní plocha jako plochá oblast,
//  3. syntetické dno kalibrované na oficiální objem (bathymetry.js),
//  4. zátopa nad vyhloubeným terénem → stejné rozhraní jako u navržené hráze.

import { queryLayer } from '../data/cuzkVector.js';
import { computeReservoirAuto } from './autoReservoir.js';
import { atLevel } from './reservoir.js';
import { samplePolyline, fillPolygon } from './rasterize.js';
import { Grid } from './grid.js';
import { shapeFields, fitBathymetry } from './bathymetry.js';
import { pickWaterBody, damFromWaterBody } from './damFromWater.js';

const f2 = (v, d = 2) => v.toLocaleString('cs-CZ', { minimumFractionDigits: d, maximumFractionDigits: d });

/** Linie hráze: blízká a dlouhá (hráz, ne jez pod ní). */
export function pickDamLine(fc, x, y) {
  let best = null, bestS = Infinity;
  for (const f of fc.features) {
    const parts = f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [f.geometry.coordinates];
    for (const p of parts) {
      let d = Infinity, L = 0;
      for (let i = 0; i < p.length; i++) {
        d = Math.min(d, Math.hypot(p[i][0] - x, p[i][1] - y));
        if (i) L += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
      }
      const score = d - 2 * L;
      if (L > 40 && score < bestS) { bestS = score; best = { line: p, L, d }; }
    }
  }
  return best;
}

/** Prodlouží linii o ext metrů na obou koncích (zavázání do svahů). */
export function extendLine(p, ext = 30) {
  const e = (u, v) => { const L = Math.hypot(u[0] - v[0], u[1] - v[1]) || 1; return [u[0] + (u[0] - v[0]) / L * ext, u[1] + (u[1] - v[1]) / L * ext]; };
  return [e(p[0], p[1]), ...p, e(p[p.length - 1], p[p.length - 2])];
}

/** Referenční hladina a objem z údajů A05 (mil. m³ → m³). */
export function referenceVolume(n) {
  if (n.kota_zas && n.obj_stal != null && n.obj_zas != null) return { level: n.kota_zas, volume: (n.obj_stal + n.obj_zas) * 1e6, what: 'stálé nadržení + zásobní prostor' };
  if (n.kota_stal && n.obj_stal) return { level: n.kota_stal, volume: n.obj_stal * 1e6, what: 'stálé nadržení' };
  if (n.obj_celk && (n.kota_ovl || n.kota_zas)) return { level: Math.max(n.kota_ovl ?? 0, n.kota_zas ?? 0), volume: n.obj_celk * 1e6, what: 'celkový objem' };
  return null;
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
export async function prepareExistingDam(dem, n, o = {}) {
  const st = o.onStatus ?? (() => {});
  const warnings = [];
  dem.patches = [];
  const vq = o.vector ?? queryLayer;
  const ref = referenceVolume(n);
  if (!ref) throw new Error('U nádrže chybí kóty nebo objemy v DIBAVOD A05.');

  // 1. osa hráze
  let line = o.damLine, axis = line;
  if (!line) {
    st('hledám hráz v ZABAGED…');
    const fc = await vq('hraz', [n.x - 1500, n.y - 1500, n.x + 1500, n.y + 1500], { fetchFn: o.fetchFn });
    const dam = pickDamLine(fc, n.x, n.y);
    if (dam) axis = dam.line;
    else {
      // rybníky: hráz ve vrstvě ZABAGED chybí → odvodit z vodní plochy a DMR (damFromWater.js)
      st('hráz v ZABAGED chybí – odvozuji ji z vodní plochy a DMR…');
      const wp = await vq('vodniPlocha', [n.x - 1500, n.y - 1500, n.x + 1500, n.y + 1500], { fetchFn: o.fetchFn });
      const rings = pickWaterBody(wp, n);
      let est = null;
      if (rings) {
        let b = [Infinity, Infinity, -Infinity, -Infinity];
        for (const [x, y] of rings[0]) b = [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)];
        if (b[2] - b[0] < 15000 && b[3] - b[1] < 15000) {
          const g = await dem.getGrid([b[0] - 120, b[1] - 120, b[2] + 120, b[3] + 120], 5);
          est = damFromWaterBody(g, rings);
        }
      }
      if (!est) throw new Error('Hráz nebyla v ZABAGED nalezena ani odvozena z vodní plochy – nakreslete osu ručně.');
      axis = est.line;
      warnings.push(`Hráz v ZABAGED chybí – osa odvozena z břehu vodní plochy a DMR (${Math.round(est.length)} m, terén za hrází o ${f2(est.drop, 1)} m níž než hladina). Zkontrolujte ji v mapě.`);
    }
    line = extendLine(axis, 30);
  }

  // 2. hladina v DMR: na které straně osy je plochá voda
  st('hledám hladinu nádrže v DMR…');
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
  if (!seedXY) throw new Error('Hladinu nádrže se v DMR nepodařilo najít.');
  // DMR na vodní ploše není plochý (interpolace přes vodu, v úzkých údolích i metry) a
  // vyvýšené pruhy by nádrž rozdělily. Polygon vodní plochy ZABAGED proto „zarovnáme“
  // na medián DMR v celém polygonu: záplata s nepatrnou hloubkou dá z = min(z, zs).
  let flat = null;
  if (resPoly) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of resPoly[0]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const pg = await dem.getGrid([x0 - 10, y0 - 10, x1 + 10, y1 + 10], 5);
    const d = new Float32Array(pg.width * pg.height), zz = [];
    fillPolygon(pg, resPoly, (i) => { d[i] = 1e-3; if (isFinite(pg.data[i])) zz.push(pg.data[i]); });
    if (zz.length > 20) {
      zz.sort((p, q) => p - q);
      zs = zz[Math.floor(zz.length / 2)];
      const spread = zz[Math.floor(zz.length * 0.95)] - zz[Math.floor(zz.length * 0.05)];
      if (spread > 1) warnings.push(`Hladina nádrže v DMR není plochá (rozptyl ${f2(spread, 1)} m) – vodní plocha ZABAGED zarovnána na ${f2(zs, 2)} m n. m.`);
      flat = { grid: new Grid({ width: pg.width, height: pg.height, xmin: pg.xmin, ymax: pg.ymax, res: pg.res, data: d }), zs };
      dem.patches = [flat];
    }
  }
  zs = Math.round(zs * 100) / 100;

  // koruna hráze z DMR (80. percentil po ose bez prodloužení)
  const crestZ = samplePolyline(axis, 2).map((p) => probe.sample(p.x, p.y)).filter(isFinite).sort((a, b) => a - b);
  const crest = crestZ[Math.floor(crestZ.length * 0.8)] ?? (n.kota_ovl ?? ref.level) + 1.5;
  const zBed = n.vyska_hraze ? crest - n.vyska_hraze : null;

  // 3. zátopa nad plochou hladinou → maska vodní plochy
  st('zátopa nad hladinou z DMR…');
  const L1 = Math.max(ref.level, zs, n.kota_ovl ?? 0) + 0.5;
  const r1 = await computeReservoirAuto(dem, line, { res: 5, crestLevel: Math.max(L1, crest), seedXY, spillBelow: zs - 3, onStatus: o.onStatus });
  const g1 = r1.grid, z1 = g1.data;
  // Přeliv v DMR (bezpečnostní přeliv, nízké místo v koruně): hladinu dál omezuje jeho
  // kóta – jinak by zátopa nad vyhloubeným dnem tekla přelivem do údolí pod hrází.
  const top = Math.min(crest, r1.maxLevel);
  if (r1.spill && r1.spill.level < crest - 0.05) warnings.push(`V DMR přetéká voda při ${f2(r1.spill.level, 2)} m n. m. (bezpečnostní přeliv nebo nízké místo koruny) – max. hladina omezena.`);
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
    st('vodní plocha ze ZABAGED…');
    const wp = await vq('vodniPlocha', [bx0, by0, bx1, by1], { fetchFn: o.fetchFn });
    for (const ft of wp.features) {
      const gm = ft.geometry; if (!gm) continue;
      const parts = gm.type === 'MultiPolygon' ? gm.coordinates : gm.type === 'Polygon' ? [gm.coordinates] : [];
      for (const rings of parts) { fillPolygon(g1, rings, (i) => { inPoly[i] = 1; }); polys++; }
    }
  } catch (e) { warnings.push('Vodní plochu ze ZABAGED se nepodařilo načíst – použita rovinatost DMR.'); }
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
  if (!nMask) throw new Error('V DMR nebyla nalezena vodní hladina nádrže.');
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
    if (kept < 0.7 * nMask) warnings.push(`Vodní plocha je rozdělená – dno vyhloubeno jen v části souvislé s hrází (${Math.round(100 * kept / nMask)} %).`);
    nMask = kept;
  }
  const damCells = [];
  for (const i of r1.damCells) {
    const c = (i % g1.width) - c0, r = Math.floor(i / g1.width) - rr0;
    if (c >= 0 && r >= 0 && c < W && r < H) damCells.push(r * W + c);
  }

  let Dd = zBed != null ? zs - zBed : null;
  if (Dd != null && Dd < 1) { warnings.push(`Výška hráze (${n.vyska_hraze} m) neodpovídá DMR – hloubka u hráze dopočtena z objemu.`); Dd = null; }

  // 4. tvar dna a kalibrace na objem při referenční hladině
  st('kalibruji tvar dna na objem nádrže…');
  const f = shapeFields(mask, W, H, damCells);
  if (f.unreached > 0.2 * nMask) warnings.push('Část vodní plochy nesouvisí s hrází (jiná nádrž nebo zdrž) – dno tam není vyhloubeno.');
  const cellA = g1.res * g1.res;
  const Vflat = atLevel(r1.curve, ref.level).volume;
  if (ref.level > r1.maxLevel + 0.05) warnings.push(`Referenční hladina ${ref.level} m n. m. je nad maximem bez přelivu v DMR (${f2(r1.maxLevel, 2)}) – kalibrace je nejistá.`);
  const volume = (depth) => {
    let v = Vflat;
    for (let i = 0; i < W * H; i++) {
      if (!depth[i]) continue;
      v += (Math.max(0, ref.level - Math.min(zc[i], zs - depth[i])) - Math.max(0, ref.level - zc[i])) * cellA;
    }
    return v;
  };
  let fit = fitBathymetry(f, { volume, target: ref.volume, Dd: Dd ?? undefined });
  if (fit.note) warnings.push(fit.note.charAt(0).toUpperCase() + fit.note.slice(1) + '.');
  const patch = {
    grid: new Grid({ width: W, height: H, xmin: g1.xmin + c0 * g1.res, ymax: g1.ymax - rr0 * g1.res, res: g1.res, data: fit.depth }),
    zs,
  };
  dem.patches = flat ? [flat, patch] : [patch];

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
  st('zátopa nad syntetickým dnem…');
  let r = await computeReservoirAuto(dem, line, { res: 5, crestLevel: top, seedXY, spillBelow: bed - 2, onStatus: o.onStatus });
  // Objem nad vyhloubeným terénem se od odhadu z první zátopy může mírně lišit (vyhloubení
  // buněk těsně nad referenční hladinou, jiné ořezání oblasti) – jeden opravný krok.
  const v1 = atLevel(r.curve, ref.level).volume;
  if (Math.abs(v1 / ref.volume - 1) > 0.02) {
    st('upřesňuji kalibraci dna…');
    fit = fitBathymetry(f, { volume, target: ref.volume * ref.volume / v1, Dd: fit.Dd });
    patch.grid.data.set(fit.depth);
    r = await computeReservoirAuto(dem, line, { res: 5, crestLevel: top, seedXY, spillBelow: zs - fit.Dd - 2, onStatus: o.onStatus });
  }
  bed = zs - fit.Dd;
  r.zFoot = bed;
  r.footXY = footXY;
  r.crestLevel = crest;
  r.dam.leftTied = r.dam.rightTied = true;
  const atRef = atLevel(r.curve, ref.level);
  const zas = n.kota_zas ? atLevel(r.curve, n.kota_zas) : null;
  // pojistka proti rozlití mimo nádrž (chybějící data DMR, přeliv do sedla, špatná hladina)
  if (zas && n.pl_zas && zas.area > 1.5 * n.pl_zas * 1e4) warnings.push(`Zatopená plocha modelu ${f2(zas.area / 1e4, 1)} ha je výrazně větší než oficiální ${f2(n.pl_zas, 1)} ha – výsledek je nespolehlivý (zkontrolujte DMR a přeliv).`);
  r.existing = {
    id: n.id, nazev: n.nazev, tok: n.tok, typ_hraze: n.typ_hraze, vyska_hraze: n.vyska_hraze,
    zs, crest, bed, ref, fit: { Dd: fit.Dd, a: fit.a, b: fit.b, note: fit.note },
    modelVolumeRef: atRef.volume, modelAreaZas: zas?.area, officialAreaZas: n.pl_zas ? n.pl_zas * 1e4 : null,
    maskArea: nMask * cellA, lmax: f.lmax * g1.res, warnings,
    official: { kota_stal: n.kota_stal, kota_zas: n.kota_zas, kota_ovl: n.kota_ovl, obj_stal: n.obj_stal, obj_zas: n.obj_zas, obj_celk: n.obj_celk },
  };
  return { r, damLine: line };
}
