// Osa hráze odvozená z vodní plochy a DMR – pro nádrže (hlavně rybníky), jejichž hráz
// ZABAGED nevede ve vrstvě „Přehradní hráz, jez“ (51 ze 141 nádrží A05).
//
// Princip: hráz je ta část břehu, za kterou terén klesá pod hladinu – jinde vodu drží
// přirozený svah. Obvod polygonu vodní plochy ZABAGED se navzorkuje po 5 m; v každém bodě
// se změří hladina (DMR kousek uvnitř, laser na vodě vrací hladinu v době skenování)
// a nejnižší terén 25–90 m vně. Úseky, kde je venku terén pod hladinou, jsou kandidáti;
// osa pokryje všechny významné úseky (pokles ≥ 0,8 m, délka ≥ 20 m) jedním obloukem obvodu.
// Osa vede po nejvyšším místě tělesa hráze (0–30 m vně břehu).

import { samplePolyline } from './rasterize.js';

const norm = (s) => (s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/\b(vd|cez ve|rybnik|nadrz|jezero|vodni)\b/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/** Shoda jména objektu ZABAGED (`jmeno`) s názvem nádrže A05 (bez diakritiky, „VD“, „rybník“…). */
export function sameName(a, b) {
  const x = norm(a), y = norm(b);
  return !!(x && y && (x === y || x.includes(y) || y.includes(x)));
}

export function ringArea(ring) {
  let A = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) A += (ring[j][0] + ring[i][0]) * (ring[j][1] - ring[i][1]);
  return A / 2; // > 0 = proti směru hodinových ručiček (v souřadnicích x vpravo, y nahoru)
}

function pointInRings(x, y, rings) {
  let inside = false;
  for (const ring of rings) for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function distToRing(x, y, ring) {
  let d = Infinity;
  for (let i = 1; i < ring.length; i++) {
    const [ax, ay] = ring[i - 1], [bx, by] = ring[i];
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1e-9;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2));
    d = Math.min(d, Math.hypot(ax + t * dx - x, ay + t * dy - y));
  }
  return d;
}

/**
 * Polygon nádrže: shoda jména (ZABAGED `jmeno` vs. A05 `nazev`) do 3 km od bodu A05 (bod
 * A05 často leží u hráze nebo pod ní), jinak největší plocha obsahující bod A05 nebo do 300 m
 * od něj; „ostatní vodní plocha“ (koryta řek) má nejnižší přednost.
 * @returns {number[][][] | null} prstence polygonu
 */
export function pickWaterBody(fc, n) {
  let best = null, bestS = -Infinity;
  for (const f of fc.features) {
    const g = f.geometry; if (!g) continue;
    for (const rings of g.type === 'MultiPolygon' ? g.coordinates : g.type === 'Polygon' ? [g.coordinates] : []) {
      const A = Math.abs(ringArea(rings[0]));
      if (A < 2000) continue;
      const d = pointInRings(n.x, n.y, rings) ? 0 : distToRing(n.x, n.y, rings[0]);
      const named = sameName(f.properties?.jmeno, n.nazev);
      if (d > (named ? 3000 : 300)) continue;
      const river = /ostatn/i.test(f.properties?.typ_vp_p ?? '');
      const score = (named ? 1e12 : 0) + (river ? 0 : 1e10) + A - d * 1000;
      if (score > bestS) { bestS = score; best = rings; }
    }
  }
  return best;
}

/** Nejmenší pokles terénu za břehem, který ještě znamená hráz [m]. */
export const MIN_DAM_DROP = 0.8;

/**
 * Vodní plochy, které se daného polygonu dotýkají (do `gap` m). ZABAGED jednu nádrž někdy
 * dělí na víc polygonů různých jmen a hráz pak drží sousední (Žinkovský rybník a Labuť).
 */
export function touchingBodies(fc, rings, gap = 15) {
  const out = [], ring = rings[0];
  for (const f of fc.features) {
    const g = f.geometry; if (!g) continue;
    for (const rr of g.type === 'MultiPolygon' ? g.coordinates : g.type === 'Polygon' ? [g.coordinates] : []) {
      if (rr[0][0][0] === ring[0][0] && rr[0][0][1] === ring[0][1] && rr[0].length === ring.length) continue; // týž
      if (Math.abs(ringArea(rr[0])) < 2000) continue;
      if (rr[0].some(([x, y]) => distToRing(x, y, ring) <= gap) || ring.some(([x, y]) => distToRing(x, y, rr[0]) <= gap)) out.push(rr);
    }
  }
  return out;
}

/**
 * @param {import('./grid.js').Grid} grid DMR pokrývající polygon + ~100 m
 * @param {number[][][]} rings polygon vodní plochy (EPSG:5514)
 * @returns {{line:number[][], zs:number, length:number, drop:number} | null}
 */
export function damFromWaterBody(grid, rings, { step = 5 } = {}) {
  const ring = rings[0];
  const closed = ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1] ? ring : [...ring, ring[0]];
  const pts = samplePolyline(closed, step);
  if (pts.length > 20000) return null; // obvod > 100 km – nejde o rybník ani údolní nádrž
  const sgn = ringArea(closed) > 0 ? -1 : 1; // vnější normála: vpravo od směru obvodu u CCW
  const M = pts.length;
  const nx = new Float64Array(M), ny = new Float64Array(M);
  for (let i = 0; i < M; i++) {
    const a = pts[Math.max(0, i - 2)], b = pts[Math.min(M - 1, i + 2)];
    const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    nx[i] = sgn * (b.y - a.y) / L; ny[i] = -sgn * (b.x - a.x) / L;
  }
  const at = (i, d) => grid.sample(pts[i].x + nx[i] * d, pts[i].y + ny[i] * d);
  // hladina: medián DMR 10–20 m uvnitř
  const inner = [];
  for (let i = 0; i < M; i += 2) for (const d of [-10, -20]) { const z = at(i, d); if (isFinite(z)) inner.push(z); }
  if (inner.length < 10) return null;
  inner.sort((p, q) => p - q);
  const zs = inner[Math.floor(inner.length / 2)];
  // terén za břehem a koruna
  const low = new Float64Array(M), crestOff = new Float64Array(M);
  for (let i = 0; i < M; i++) {
    let lo = Infinity;
    for (let d = 25; d <= 90; d += 5) { const z = at(i, d); if (isFinite(z) && z < lo) lo = z; }
    low[i] = lo;
    let hi = -Infinity, off = 8;
    for (let d = 0; d <= 30; d += 2) { const z = at(i, d); if (isFinite(z) && z > hi) { hi = z; off = d; } }
    crestOff[i] = off;
  }
  // souvislé úseky (obvod je uzavřený), kde je venku terén pod hladinou; mezery do 15 m se slijí
  const flag = Array.from(low, (z) => z < zs - 0.3);
  if (!flag.some(Boolean)) return null;
  if (flag.every(Boolean)) return null; // „nádrž“ bez přirozeného břehu – nespolehlivé
  let s0 = flag.findIndex((f) => !f); // začni na nehrázovém bodě
  const runs = [];
  let cur = null, gap = 0;
  for (let k = 1; k <= M; k++) {
    const i = (s0 + k) % M;
    if (flag[i]) {
      if (!cur) cur = { idx: [] };
      else for (let g = gap; g > 0; g--) cur.idx.push((i - g + M) % M);
      cur.idx.push(i); gap = 0;
    } else if (cur) {
      if (++gap > Math.round(15 / step)) { runs.push(cur); cur = null; gap = 0; }
    }
  }
  if (cur) runs.push(cur);
  // Hrázových úseků může být víc (rybník v rovině sevřený hrázemi z několika stran).
  // Osa musí být jedna lomená čára, proto se vezme nejkratší oblouk obvodu, který pokryje
  // všechny významné úseky (vynechá se největší mezera mezi nimi). Přirozený břeh uvnitř
  // oblouku nevadí – terén tam koruna stejně nepřevyšuje.
  const sig = [];
  for (const r of runs) {
    if (r.idx.length * step < 20) continue; // kratší než 20 m: propustek, příkop
    let m = Infinity; for (const i of r.idx) m = Math.min(m, low[i]);
    r.drop = zs - m;
    if (r.drop >= MIN_DAM_DROP) sig.push(r);
  }
  if (!sig.length) { // jen mělké poklesy (nízká hráz, DMR pod korunou zarostlý): nejvýraznější úsek
    const any = runs.filter((r) => r.drop != null).sort((p, q) => q.drop - p.drop)[0];
    if (!any) return null;
    sig.push(any);
  }
  // začátky a konce úseků v pořadí po obvodu od s0
  const pos = (i) => (i - s0 - 1 + M) % M;
  sig.sort((p, q) => pos(p.idx[0]) - pos(q.idx[0]));
  let gapMax = -1, cut = 0;
  for (let k = 0; k < sig.length; k++) {
    const endK = pos(sig[k].idx.at(-1)), startNext = k + 1 < sig.length ? pos(sig[k + 1].idx[0]) : pos(sig[0].idx[0]) + M;
    if (startNext - endK > gapMax) { gapMax = startNext - endK; cut = k; }
  }
  const first = sig[(cut + 1) % sig.length], last = sig[cut];
  const idx = [];
  for (let i = first.idx[0]; ; i = (i + 1) % M) { idx.push(i); if (i === last.idx.at(-1) || idx.length > M) break; }
  const drop = Math.max(...sig.map((r) => r.drop));
  const best = { idx, drop };
  // osa po koruně: posun ven o vyhlazený odstup nejvyššího místa
  const offs = best.idx.map((i) => crestOff[i]).sort((p, q) => p - q);
  const off = Math.min(20, Math.max(4, offs[Math.floor(offs.length / 2)]));
  const raw = best.idx.map((i) => [pts[i].x + nx[i] * off, pts[i].y + ny[i] * off]);
  const line = [raw[0]];
  for (let k = 1; k < raw.length; k++) if (k === raw.length - 1 || k % 4 === 0) line.push(raw[k]); // ~20 m krok
  return { line, zs, length: best.idx.length * step, drop: best.drop };
}
