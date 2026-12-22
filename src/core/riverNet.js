// Říční síť (DIBAVOD A02 – jemné úseky toků) s topologií: hledání úseku pod hrází,
// povodí nad ním a souhrn přítoků. Čisté funkce nad typovanými poli, bez DOM a sítě.
//
// Data: viz tools/prepare_data.py (prepare_toky). Každý úsek i má
//   next[i]  index úseku po proudu (−1 = ústí do moře/za hranici, konec sítě),
//   tok[i]   index toku (CEVT) – jméno a recipient v toky.json,
//   len[i]   délka [m], area[i] vlastní plocha povodí úseku [km²], mx/my střed (EPSG:5514).

import { t as tr } from './i18n.js';
/** Rozbalí binární sit.bin a doplní odvozená pole (upArea, strahler, obrácené sousedství). */
export function decodeNet(buf, toky) {
  const dv = new DataView(buf);
  const N = dv.getInt32(0, true);
  let o = 4;
  const take = (T) => { const a = new T(buf.slice(o, o + N * 4)); o += N * 4; return a; };
  const net = {
    N,
    next: take(Int32Array), tok: take(Int32Array), len: take(Float32Array), area: take(Float32Array),
    mx: take(Int32Array), my: take(Int32Array),
    tokId: toky.id, tokName: toky.n, tokRec: toky.r,
  };
  derive(net);
  return net;
}

/** Plocha povodí po úseky (součet proti proudu), Strahlerův řád a seznamy přítoků (CSR). */
export function derive(net) {
  const { N, next, area } = net;
  const indeg = new Int32Array(N);
  for (let i = 0; i < N; i++) if (next[i] >= 0) indeg[next[i]]++;
  // CSR: přítoky (úseky ústící do j)
  const upStart = new Int32Array(N + 1);
  for (let j = 0; j < N; j++) upStart[j + 1] = upStart[j] + indeg[j];
  const upList = new Int32Array(upStart[N]);
  const fill = upStart.slice(0, N);
  for (let i = 0; i < N; i++) if (next[i] >= 0) upList[fill[next[i]]++] = i;
  // topologické pořadí od pramenů (Kahn); případné cykly (chyby v datech) se přeskočí
  const upArea = Float64Array.from(area);
  const strahler = new Uint8Array(N);
  const maxIn = new Uint8Array(N), cntMax = new Uint8Array(N);
  const rem = indeg.slice();
  const queue = new Int32Array(N);
  let qh = 0, qt = 0;
  for (let i = 0; i < N; i++) if (rem[i] === 0) queue[qt++] = i;
  while (qh < qt) {
    const i = queue[qh++];
    strahler[i] = maxIn[i] === 0 ? 1 : cntMax[i] > 1 ? maxIn[i] + 1 : maxIn[i];
    const j = next[i];
    if (j < 0) continue;
    upArea[j] += upArea[i];
    // Strahler: na soutoku se řád zvýší, když se potkají dva přítoky stejného nejvyššího řádu
    const s = strahler[i];
    if (s > maxIn[j]) { maxIn[j] = s; cntMax[j] = 1; }
    else if (s === maxIn[j]) cntMax[j]++;
    if (--rem[j] === 0) queue[qt++] = j;
  }
  Object.assign(net, { upStart, upList, upArea, strahler });
  return net;
}

/** Všechny úseky proti proudu od seg (včetně). */
export function upstreamOf(net, seg) {
  const out = [seg];
  const seen = new Uint8Array(net.N);
  seen[seg] = 1;
  for (let k = 0; k < out.length; k++) {
    const j = out[k];
    for (let p = net.upStart[j]; p < net.upStart[j + 1]; p++) {
      const i = net.upList[p];
      if (!seen[i]) { seen[i] = 1; out.push(i); }
    }
  }
  return Int32Array.from(out);
}

function segIntersect(a, b, c, d) {
  const o = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = o(a, b, c), d2 = o(a, b, d), d3 = o(c, d, a), d4 = o(c, d, b);
  return d1 * d2 <= 0 && d3 * d4 <= 0 && !(d1 === 0 && d2 === 0);
}

/** Rozbalí delta-kódovanou geometrii úseku z dlaždice. */
export function decodeCoords(flat) {
  const pts = [[flat[0], flat[1]]];
  for (let k = 2; k < flat.length; k += 2) pts.push([pts[pts.length - 1][0] + flat[k], pts[pts.length - 1][1] + flat[k + 1]]);
  return pts;
}

/**
 * Úsek toku, který hráz přehrazuje: ze všech úseků křížících osu hráze ten s největším
 * povodím. Když osa žádný úsek nekříží (tok v datech vede jinudy), vezme nejbližší
 * úsek k patě hráze do vzdálenosti maxDist.
 * @param {Map<number, number[][]>} geoms index úseku -> body (EPSG:5514)
 */
export function findDamSegment(net, geoms, damLine, foot, maxDist = 300) {
  let best = -1, bestA = -1;
  for (const [i, pts] of geoms) {
    for (let k = 1; k < pts.length; k++) {
      let hit = false;
      for (let m = 1; m < damLine.length && !hit; m++) hit = segIntersect(pts[k - 1], pts[k], damLine[m - 1], damLine[m]);
      if (hit) { if (net.upArea[i] > bestA) { bestA = net.upArea[i]; best = i; } break; }
    }
  }
  if (best >= 0) return { seg: best, crossing: true };
  let bd = maxDist;
  for (const [i, pts] of geoms) {
    for (const p of pts) {
      const d = Math.hypot(p[0] - foot[0], p[1] - foot[1]);
      if (d < bd || (Math.abs(d - bd) < 20 && net.upArea[i] > net.upArea[best])) { bd = Math.min(bd, d); best = i; }
    }
  }
  return best >= 0 ? { seg: best, crossing: false, dist: bd } : null;
}

/**
 * Směr toku přes osu hráze podle topologie DIBAVOD (UTOKJN_ID = další úsek po proudu).
 * Geometrie úseku nemusí být digitalizována po proudu, proto se orientuje podle toho,
 * kterým koncem navazuje na následující úsek (nebo na přítoky, když následující chybí –
 * např. tok opouští ČR).
 * @returns {{up:number[], down:number[], name:string}|null} body ~dist m proti / po proudu od křížení
 */
export function flowAcross(net, geoms, seg, damLine, dist = 60) {
  let pts = geoms.get(seg);
  if (!pts || pts.length < 2) return null;
  const d2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;
  const endsOf = (i) => { const g = geoms.get(i); return g ? [g[0], g[g.length - 1]] : [[net.mx[i], net.my[i]]]; };
  const near = (p, list) => Math.min(...list.map((q) => d2(p, q)));
  const a = pts[0], b = pts[pts.length - 1];
  let downAtEnd = null;
  if (net.next[seg] >= 0) {
    const e = endsOf(net.next[seg]);
    downAtEnd = near(b, e) < near(a, e);
  } else if (net.upStart[seg + 1] > net.upStart[seg]) {
    const e = [];
    for (let p = net.upStart[seg]; p < net.upStart[seg + 1]; p++) e.push(...endsOf(net.upList[p]));
    downAtEnd = near(a, e) < near(b, e);
  }
  if (downAtEnd == null) return null;
  if (!downAtEnd) pts = pts.slice().reverse();
  // délka podél toku a místo křížení s osou hráze
  const cum = [0];
  for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.sqrt(d2(pts[k], pts[k - 1])));
  let sx = null;
  for (let k = 1; k < pts.length && sx == null; k++) {
    for (let m = 1; m < damLine.length; m++) {
      const P = pts[k - 1], Q = pts[k], C = damLine[m - 1], D = damLine[m];
      const den = (Q[0] - P[0]) * (D[1] - C[1]) - (Q[1] - P[1]) * (D[0] - C[0]);
      if (!den) continue;
      const t = ((C[0] - P[0]) * (D[1] - C[1]) - (C[1] - P[1]) * (D[0] - C[0])) / den;
      const u = ((C[0] - P[0]) * (Q[1] - P[1]) - (C[1] - P[1]) * (Q[0] - P[0])) / den;
      if (t >= 0 && t <= 1 && u >= 0 && u <= 1) { sx = cum[k - 1] + t * (cum[k] - cum[k - 1]); break; }
    }
  }
  const at = (sv) => {
    sv = Math.max(0, Math.min(cum[cum.length - 1], sv));
    let k = 1; while (k < cum.length - 1 && cum[k] < sv) k++;
    const t = (sv - cum[k - 1]) / ((cum[k] - cum[k - 1]) || 1);
    return [pts[k - 1][0] + t * (pts[k][0] - pts[k - 1][0]), pts[k - 1][1] + t * (pts[k][1] - pts[k - 1][1])];
  };
  // bez křížení (osa jen poblíž toku): konce úseku
  const up = sx == null ? pts[0] : at(sx - dist), down = sx == null ? pts[pts.length - 1] : at(sx + dist);
  return { up, down, crossing: sx != null, name: net.tokName[net.tok[seg]] || '' };
}

/** Název toku k zobrazení (velká část úseků DIBAVOD název nemá). */
export const streamName = (name) => name || tr('(bezejmenný tok)', '(unnamed stream)');

/**
 * Souhrn přítoků nad úsekem dam: pro každý tok v povodí délka v povodí, plocha povodí
 * v jeho ústí (nebo v profilu hráze pro hlavní tok), podíl na celkové ploše a strom
 * "kam ústí".
 * @returns {{total:number, main:number, toks:Map<number, object>, roots:object[], upstream:Int32Array}}
 */
export function tributarySummary(net, dam, upstream = upstreamOf(net, dam)) {
  const inSet = new Uint8Array(net.N);
  for (const i of upstream) inSet[i] = 1;
  const toks = new Map();
  for (const i of upstream) {
    const t = net.tok[i];
    let e = toks.get(t);
    if (!e) {
      e = { tok: t, name: net.tokName[t] ?? '', length: 0, segs: 0, mouth: -1, area: 0, maxOrder: 0, into: -1, children: [] };
      toks.set(t, e);
    }
    e.length += net.len[i]; e.segs++;
    if (net.strahler[i] > e.maxOrder) e.maxOrder = net.strahler[i];
    // ústí toku v povodí: úsek, za kterým tok končí (další úsek je jiný tok) nebo profil hráze
    const j = net.next[i];
    const isMouth = i === dam || j < 0 || !inSet[j] || net.tok[j] !== t;
    if (isMouth && net.upArea[i] > e.area) { e.area = net.upArea[i]; e.mouth = i; e.into = i === dam ? -1 : net.tok[j]; }
  }
  const main = net.tok[dam];
  const roots = [];
  for (const e of toks.values()) {
    if (e.tok === main || e.into < 0 || !toks.has(e.into)) roots.push(e);
    else toks.get(e.into).children.push(e);
  }
  for (const e of toks.values()) e.children.sort((a, b) => b.area - a.area);
  roots.sort((a, b) => (a.tok === main ? -1 : b.tok === main ? 1 : b.area - a.area));
  return { total: net.upArea[dam], main, toks, roots, upstream };
}
