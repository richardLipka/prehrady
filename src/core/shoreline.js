// Zpřesnění okraje zátopy: hrubá zátopa (5 m, priority-flood) určí souvislost s nádrží,
// jemný DMR (DMR 5G, 2 m) průběh břehu, a břehová čára se dopočte jako izočára
// z = hladina metodou marching squares s lineární interpolací mezi středy buněk.
//
// Proč ne vrstevnice ZABAGED: jsou odvozené z DMR 5G (interval 1 m, generalizované),
// takže proti DMR 5G nenesou novou informaci a existují jen pro celé metry. Izočára
// z DMR 5G je totéž co vrstevnice, ale pro libovolnou hladinu a bez generalizace.
//
// Pro 3D pohled se z téže izočáry skládá vodorovná hladina (waterMesh) a terén zjemněný
// podél břehu (shoreBand), aby se plocha vody a terén protínaly právě v břehové čáře.

import { Grid } from './grid.js';
import { fillPolygon } from './rasterize.js';

/**
 * Vzdálenost od osy hráze se znaménkem: kladná na straně nádrže, záporná za hrází, null dál
 * než `reach` od osy nebo za jejími konci. Nakreslená hráz v DMR není, vodu tu ohraničí osa.
 * @param {number[][]} line osa [[x,y],…]
 * @param {1|-1} side strana nádrže, +1 = vlevo od směru osy (jako v computeReservoir)
 * @param {number} reach dosah [m]
 * @returns {(x:number, y:number) => number|null} s vlastností bbox (obálka dosahu)
 */
export function damSide(line, side, reach) {
  const xs = line.map((p) => p[0]), ys = line.map((p) => p[1]);
  const [x0, y0, x1, y1] = [Math.min(...xs) - reach, Math.min(...ys) - reach, Math.max(...xs) + reach, Math.max(...ys) + reach];
  const f = (x, y) => {
    if (x < x0 || y < y0 || x > x1 || y > y1) return null;
    let best = reach * reach, s = null;
    for (let k = 1; k < line.length; k++) {
      const [ax, ay] = line[k - 1], dx = line[k][0] - ax, dy = line[k][1] - ay, L2 = dx * dx + dy * dy;
      if (!L2) continue;
      let t = ((x - ax) * dx + (y - ay) * dy) / L2;
      if ((t < 0 && k === 1) || (t > 1 && k === line.length - 1)) continue;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const d2 = (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2;
      if (d2 >= best) continue;
      best = d2;
      s = dx * (y - ay) - dy * (x - ax) >= 0 ? side : -side;
    }
    return s == null ? null : s * Math.sqrt(best);
  };
  f.bbox = [x0, y0, x1, y1];
  return f;
}

/**
 * Výšky na jemné mřížce včetně dna existující nádrže. Jemný DMR má na vodní ploše jen
 * interpolovanou hladinu z doby skenování, dno proto určuje hrubá mřížka zátopy (zarovnaná
 * hladina a syntetické dno). Hranicí mezi dnem a břehem je polygon vodní plochy ZABAGED,
 * ne hrubá buňka: uvnitř se dno interpoluje jen ze sousedních buněk dna (bez výšek svahu),
 * vně platí jemný DMR. Terén, který uvnitř plochy zůstal (těleso hráze, obnažené dno
 * snížené nádrže), se bere také z jemného DMR.
 * @param {Grid} fine jemná mřížka (z)
 * @param {Grid} coarse mřížka zátopy s vyhloubeným dnem
 * @param {object} o
 * @param {number} o.carvedBelow hladina při skenování: hrubé buňky na ní a pod ní jsou dno
 * @param {number[][][][]} [o.water] polygony zarovnané vodní plochy (prstence [[x,y],…]); bez
 *   nich rozhoduje hrubá buňka
 * @returns {Float32Array}
 */
export function fineBed(fine, coarse, o) {
  const W = fine.width, H = fine.height, z = fine.data.slice(), lim = o.carvedBelow + 0.01;
  const cw = coarse.width, ch = coarse.height, cz = coarse.data;
  let inF = null, inC = null;
  if (o.water?.length) {
    inF = new Uint8Array(W * H); inC = new Uint8Array(cw * ch);
    for (const rings of o.water) { fillPolygon(fine, rings, (i) => { inF[i] = 1; }); fillPolygon(coarse, rings, (i) => { inC[i] = 1; }); }
  }
  for (let r = 0; r < H; r++) {
    const y = fine.ymax - (r + 0.5) * fine.res, fr = (coarse.ymax - y) / coarse.res, cr = Math.floor(fr);
    if (cr < 0 || cr >= ch) continue;
    for (let c = 0; c < W; c++) {
      const i = r * W + c, x = fine.xmin + (c + 0.5) * fine.res;
      const fc = (x - coarse.xmin) / coarse.res, cc = Math.floor(fc);
      if (cc < 0 || cc >= cw || (inF && !inF[i])) continue;
      const k = cr * cw + cc;
      if (!inF) { if (cz[k] < lim) { const zc = coarse.sample(x, y); if (isFinite(zc)) z[i] = zc; } continue; }
      if (!(cz[k] < lim) && inC[k]) continue; // ponechaný terén uvnitř vodní plochy
      const c0 = Math.floor(fc - 0.5), r0 = Math.floor(fr - 0.5), tx = fc - 0.5 - c0, ty = fr - 0.5 - r0;
      let sw = 0, sz = 0;
      for (let q = 0; q < 4; q++) {
        const a = c0 + (q & 1), b = r0 + (q >> 1);
        if (a < 0 || b < 0 || a >= cw || b >= ch) continue;
        const v = cz[b * cw + a], w = (q & 1 ? tx : 1 - tx) * (q >> 1 ? ty : 1 - ty);
        if (v < lim) { sw += w; sz += w * v; }
      }
      if (sw > 1e-6) z[i] = sz / sw;
    }
  }
  return z;
}

/**
 * Hloubky na jemné mřížce.
 * @param {import('./grid.js').Grid} fine jemná mřížka (z)
 * @param {import('./grid.js').Grid} coarse hrubá mřížka zátopy (z, případně s vyhloubeným dnem)
 * @param {Float32Array} levels hladina zatopení hrubých buněk (priority-flood)
 * @param {number} h hladina [m n. m.]
 * @param {object} [o]
 * @param {Float32Array} [o.bed] výšky na jemné mřížce se dnem existující nádrže (fineBed),
 *   jinak `fine.data`
 * @param {(x:number, y:number) => number|null} [o.dam] damSide(…) nakreslené hráze: za osou je sucho
 * @returns {{depth:Float32Array, area:number, z:Float32Array}} depth > 0 = voda, NaN = sucho;
 *   z = použité výšky (sdílené pole, neměnit)
 */
export function refineFlood(fine, coarse, levels, h, o = {}) {
  const W = fine.width, H = fine.height, N = W * H;
  const z = o.bed ?? fine.data;
  const core = new Uint8Array(N), cand = new Uint8Array(N);
  const cw = coarse.width, ch = coarse.height;
  for (let r = 0; r < H; r++) {
    const y = fine.ymax - (r + 0.5) * fine.res;
    const fr = (coarse.ymax - y) / coarse.res;
    const cr = Math.floor(fr);
    for (let c = 0; c < W; c++) {
      const i = r * W + c;
      const x = fine.xmin + (c + 0.5) * fine.res;
      const fc = (x - coarse.xmin) / coarse.res;
      const cc = Math.floor(fc);
      if (!(z[i] < h) || cc < 0 || cr < 0 || cc >= cw || cr >= ch) continue;
      if (o.dam) { const s = o.dam(x, y); if (s != null && s <= 0) continue; }
      if (levels[cr * cw + cc] <= h) { core[i] = 1; cand[i] = 1; continue; }
      // kandidát: pod hladinou a hrubá buňka sousedí se zatopenou (okraj hrubé zátopy)
      for (let dr = -1; dr <= 1 && !cand[i]; dr++) for (let dc = -1; dc <= 1; dc++) {
        const rr = cr + dr, c2 = cc + dc;
        if (rr >= 0 && c2 >= 0 && rr < ch && c2 < cw && levels[rr * cw + c2] <= h) { cand[i] = 1; break; }
      }
    }
  }
  // souvislost: z jádra (středy zatopených hrubých buněk) přes kandidáty, 4-okolí
  const water = new Uint8Array(N);
  const stack = [];
  for (let i = 0; i < N; i++) if (core[i]) { water[i] = 1; stack.push(i); }
  while (stack.length) {
    const i = stack.pop(), c = i % W;
    const nb = [c > 0 ? i - 1 : -1, c < W - 1 ? i + 1 : -1, i - W, i + W];
    for (const j of nb) if (j >= 0 && j < N && cand[j] && !water[j]) { water[j] = 1; stack.push(j); }
  }
  const depth = new Float32Array(N).fill(NaN);
  let n = 0;
  for (let i = 0; i < N; i++) if (water[i]) { depth[i] = h - z[i]; n++; }
  return { depth, area: n * fine.res * fine.res, z };
}

/**
 * Hodnoty pro izočáru v řádku r: voda → hloubka (> 0); souše → h − z (≤ 0); buňky pod
 * hladinou, které ale nejsou součástí nádrže (jiná prohlubeň) → −0,001, aby čára šla mezi
 * nimi. U osy hráze je omezuje vzdálenost od ní, takže čára vede přesně po ose.
 */
function rowValues(grid, depth, z, h, dam, r, v) {
  const W = grid.width, y = grid.ymax - (r + 0.5) * grid.res;
  for (let c = 0, i = r * W; c < W; c++, i++) v[c] = depth[i] > 0 ? depth[i] : Math.min(-1e-3, h - z[i]);
  if (!dam || y < dam.bbox[1] || y > dam.bbox[3]) return v;
  const c0 = Math.max(0, Math.floor((dam.bbox[0] - grid.xmin) / grid.res)), c1 = Math.min(W - 1, Math.ceil((dam.bbox[2] - grid.xmin) / grid.res));
  for (let c = c0; c <= c1; c++) {
    const s = dam(grid.xmin + (c + 0.5) * grid.res, y);
    if (s != null && s < v[c]) v[c] = s;
  }
  return v;
}

/**
 * Břehová čára (izočára hloubky 0) marching squares nad středy buněk.
 * @param {object} [o]
 * @param {Function} [o.dam] damSide(…) nakreslené hráze (stejná jako v refineFlood)
 * @returns {number[][][]} lomené čáry [[x,y],...] v souřadnicích mřížky (EPSG:5514)
 */
export function shorelines(grid, depth, z, h, o = {}) {
  const W = grid.width, H = grid.height;
  const X = (c) => grid.xmin + (c + 0.5) * grid.res, Y = (r) => grid.ymax - (r + 0.5) * grid.res;
  const segs = [];
  const lerp = (a, b) => a / (a - b);
  let v0 = new Float64Array(W), v1 = rowValues(grid, depth, z, h, o.dam, 0, new Float64Array(W));
  for (let r = 0; r + 1 < H; r++) {
    [v0, v1] = [v1, v0];
    rowValues(grid, depth, z, h, o.dam, r + 1, v1);
    for (let c = 0; c + 1 < W; c++) {
      const a = v0[c], b = v0[c + 1], d = v1[c], e = v1[c + 1]; // a b / d e (nahoře vlevo, …)
      const k = (a > 0 ? 8 : 0) | (b > 0 ? 4 : 0) | (e > 0 ? 2 : 0) | (d > 0 ? 1 : 0);
      if (k === 0 || k === 15) continue;
      if (!isFinite(a + b + d + e)) continue;
      const top = [X(c) + lerp(a, b) * grid.res, Y(r)];
      const bot = [X(c) + lerp(d, e) * grid.res, Y(r + 1)];
      const lef = [X(c), Y(r) - lerp(a, d) * grid.res];
      const rig = [X(c + 1), Y(r) - lerp(b, e) * grid.res];
      switch (k) {
        case 1: case 14: segs.push([lef, bot]); break;
        case 2: case 13: segs.push([bot, rig]); break;
        case 3: case 12: segs.push([lef, rig]); break;
        case 4: case 11: segs.push([top, rig]); break;
        case 6: case 9: segs.push([top, bot]); break;
        case 7: case 8: segs.push([lef, top]); break;
        case 5: { const m = (a + b + d + e) / 4; if (m > 0) { segs.push([lef, top]); segs.push([bot, rig]); } else { segs.push([lef, bot]); segs.push([top, rig]); } break; }
        case 10: { const m = (a + b + d + e) / 4; if (m > 0) { segs.push([lef, bot]); segs.push([top, rig]); } else { segs.push([lef, top]); segs.push([bot, rig]); } break; }
        default: break;
      }
    }
  }
  return chain(segs);
}

/**
 * Vodorovná hladina jako síť trojúhelníků oříznutá břehovou čárou (táž izočára jako
 * `shorelines`). Zcela zatopené čtverce mezi středy buněk se v řádku slévají do pásů a pásy
 * sousedních řádků sdílejí vrcholy na společné lince, takže síť nemá trhliny a počet
 * trojúhelníků roste jen s délkou břehu.
 * @param {object} [o]
 * @param {Function} [o.dam] damSide(…) nakreslené hráze
 * @param {number[]} [o.bbox] výřez [xmin, ymin, xmax, ymax]
 * @param {number[]} [o.origin=[0,0]] počátek místních souřadnic
 * @returns {{pos:Float32Array, idx:Uint32Array, edge:Uint32Array}} pos = dvojice x, y od
 *   `origin`; trojúhelníky proti směru hodin; edge = čtverce (index levé horní buňky), kterými
 *   vede břehová čára
 */
export function waterMesh(grid, depth, z, h, o = {}) {
  const W = grid.width, H = grid.height, res = grid.res;
  const [ox, oy] = o.origin ?? [0, 0];
  const X0 = grid.xmin + 0.5 * res - ox, Y0 = grid.ymax - 0.5 * res - oy;
  let c0 = 0, r0 = 0, c1 = W - 1, r1 = H - 1;
  if (o.bbox) {
    c0 = Math.max(c0, Math.ceil((o.bbox[0] - grid.xmin) / res - 0.5)); c1 = Math.min(c1, Math.floor((o.bbox[2] - grid.xmin) / res - 0.5));
    r0 = Math.max(r0, Math.ceil((grid.ymax - o.bbox[3]) / res - 0.5)); r1 = Math.min(r1, Math.floor((grid.ymax - o.bbox[1]) / res - 0.5));
  }
  const pos = [], idx = [], edge = [];
  const add = (c, r) => pos.push(X0 + c * res, Y0 - r * res) / 2 - 1;
  const line = () => ({ node: new Int32Array(W).fill(-1), cut: new Int32Array(W).fill(-1) });
  // linka A – pás – linka B – pás – linka C; pás A–B se skládá, až je linka B úplná
  let A = line(), B = line(), C = line(), runsAB = [];
  const strip = (T, U, runs) => {
    for (let q = 0; q < runs.length; q += 2) {
      const e = runs[q + 1];
      const next = (L, c) => { do c++; while (c < e && L[c] < 0); return c; };
      let t = runs[q], u = t, tn = next(T, t), un = next(U, u);
      while (t < e || u < e) {
        if (u >= e || (t < e && tn <= un)) { idx.push(T[t], U[u], T[tn]); t = tn; if (t < e) tn = next(T, t); }
        else { idx.push(T[t], U[u], U[un]); u = un; if (u < e) un = next(U, u); }
      }
    }
  };
  let v0 = new Float64Array(W), v1 = new Float64Array(W);
  let side = new Int32Array(W); // průsečíky na svislých hranách pásu
  if (r1 > r0) rowValues(grid, depth, z, h, o.dam, r0, v1);
  const val = new Float64Array(4), poly = [];
  for (let r = r0; r < r1; r++) {
    [v0, v1] = [v1, v0];
    rowValues(grid, depth, z, h, o.dam, r + 1, v1);
    side.fill(-1);
    const node = (L, c, rr) => (L.node[c] >= 0 ? L.node[c] : (L.node[c] = add(c, rr)));
    const runs = [];
    let start = -1;
    const close = (c) => { node(B, start, r); node(B, c, r); node(C, start, r + 1); node(C, c, r + 1); runs.push(start, c); start = -1; };
    for (let c = c0; c < c1; c++) {
      const a = v0[c], b = v0[c + 1], d = v1[c], e = v1[c + 1];
      if (a > 0 && b > 0 && d > 0 && e > 0) { if (start < 0) start = c; continue; }
      if (start >= 0) close(c);
      if (!(a > 0 || b > 0 || d > 0 || e > 0) || !isFinite(a + b + d + e)) continue;
      edge.push(r * W + c);
      // rohy proti směru hodin: a (vlevo nahoře), d, e, b; hrana q vede z rohu q do q + 1
      val[0] = a; val[1] = d; val[2] = e; val[3] = b;
      const corner = (q) => (q === 0 ? node(B, c, r) : q === 1 ? node(C, c, r + 1) : q === 2 ? node(C, c + 1, r + 1) : node(B, c + 1, r));
      const cut = (q) => {
        if (q === 0) return side[c] >= 0 ? side[c] : (side[c] = add(c, r + a / (a - d)));
        if (q === 1) return C.cut[c] >= 0 ? C.cut[c] : (C.cut[c] = add(c + d / (d - e), r + 1));
        if (q === 2) return side[c + 1] >= 0 ? side[c + 1] : (side[c + 1] = add(c + 1, r + b / (b - e)));
        return B.cut[c] >= 0 ? B.cut[c] : (B.cut[c] = add(c + a / (a - b), r));
      };
      const saddle = (a > 0) === (e > 0) && (b > 0) === (d > 0);
      if (saddle && a + b + d + e <= 0) {
        for (let q = 0; q < 4; q++) if (val[q] > 0) idx.push(cut((q + 3) & 3), corner(q), cut(q));
        continue;
      }
      poly.length = 0;
      for (let q = 0; q < 4; q++) {
        if (val[q] > 0) poly.push(corner(q));
        if (val[q] > 0 !== val[(q + 1) & 3] > 0) poly.push(cut(q));
      }
      for (let q = 2; q < poly.length; q++) idx.push(poly[0], poly[q - 1], poly[q]);
    }
    if (start >= 0) close(c1);
    strip(A.node, B.node, runsAB);
    [A, B, C, runsAB] = [B, C, A, runs];
    C.node.fill(-1); C.cut.fill(-1);
  }
  strip(A.node, B.node, runsAB);
  return { pos: Float32Array.from(pos), idx: Uint32Array.from(idx), edge: Uint32Array.from(edge) };
}

/**
 * Terén 3D zjemněný podél břehu: čtverce hrubé mřížky terénu, kterými vede břehová čára (nebo
 * z nich nad vodu ční hrubý vrchol, ač je v něm podle jemného DMR voda), nahradí síť z jemných
 * výšek. Ve věnci čtverců kolem nich jemné výšky plynule přecházejí v hrubý terén, takže na
 * rozhraní nejsou trhliny ani schody.
 * @param {Grid} terrain hrubá mřížka terénu (vrcholy ve středech buněk)
 * @param {Grid} fine jemná mřížka
 * @param {Float32Array} depth hloubky na jemné mřížce (refineFlood)
 * @param {Float32Array} z výšky na jemné mřížce (refineFlood)
 * @param {number} h hladina
 * @param {Uint32Array} edge čtverce jemné mřížky s břehovou čárou (waterMesh)
 * @param {object} [o]
 * @param {number} [o.maxSub=8] nejvyšší dělení hrany hrubého čtverce
 * @param {number} [o.maxTriangles=8e5] nad tento počet se dělení sníží
 * @param {number[]} [o.origin=[0,0,0]] počátek místních souřadnic
 * @returns {{mask:Uint8Array, sub:number, pos:Float32Array, idx:Uint32Array}|null} mask[i]:
 *   čtverec s levým horním vrcholem i je nahrazen jemnými výškami (2) nebo přechodem (1);
 *   null, když je terén stejně podrobný jako jemná mřížka
 */
export function shoreBand(terrain, fine, depth, z, h, edge, o = {}) {
  let sub = Math.min(o.maxSub ?? 8, Math.ceil(terrain.res / fine.res - 1e-6));
  if (sub < 2) return null;
  const W = terrain.width, H = terrain.height, R = terrain.res, zt = terrain.data;
  const [ox, oy, oz] = o.origin ?? [0, 0, 0];
  const mask = new Uint8Array(W * H);
  const mark = (c, r) => {
    if (c < 0 || r < 0 || c >= W - 1 || r >= H - 1) return;
    const i = r * W + c;
    if (isFinite(zt[i] + zt[i + 1] + zt[i + W] + zt[i + W + 1])) mask[i] = 2;
  };
  const quad = (x, y) => mark(Math.floor((x - terrain.xmin) / R - 0.5), Math.floor((terrain.ymax - y) / R - 0.5));
  for (const q of edge) {
    const c = q % fine.width, r = (q - c) / fine.width;
    const x = fine.xmin + (c + 0.5) * fine.res, y = fine.ymax - (r + 0.5) * fine.res;
    quad(x, y); quad(x + fine.res, y); quad(x, y - fine.res); quad(x + fine.res, y - fine.res);
  }
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
    if (!(zt[r * W + c] >= h - 0.02)) continue;
    const k = fine.indexOf(terrain.xmin + (c + 0.5) * R, terrain.ymax - (r + 0.5) * R);
    if (k >= 0 && depth[k] > 0) { mark(c, r); mark(c - 1, r); mark(c, r - 1); mark(c - 1, r - 1); }
  }
  // váha jemných výšek ve vrcholech: 1 v rozích čtverců s břehem, 0 na vnější straně věnce
  const w = new Uint8Array(W * H);
  let n = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i] === 2) { w[i] = w[i + 1] = w[i + W] = w[i + W + 1] = 1; n++; }
  for (let r = 0; r < H - 1; r++) for (let c = 0; c < W - 1; c++) {
    const i = r * W + c;
    if (mask[i] || !(w[i] | w[i + 1] | w[i + W] | w[i + W + 1])) continue;
    if (isFinite(zt[i] + zt[i + 1] + zt[i + W] + zt[i + W + 1])) { mask[i] = 1; n++; }
  }
  const F = new Grid({ width: fine.width, height: fine.height, xmin: fine.xmin, ymax: fine.ymax, res: fine.res, data: z });
  sub = Math.max(2, Math.min(sub, Math.floor(Math.sqrt((o.maxTriangles ?? 8e5) / 2 / Math.max(1, n)))));
  const S = sub + 1, pos = new Float32Array(n * S * S * 3), idx = new Uint32Array(n * sub * sub * 6);
  let p = 0, t = 0;
  for (let r = 0; r < H - 1; r++) for (let c = 0; c < W - 1; c++) {
    const i = r * W + c;
    if (!mask[i]) continue;
    const za = zt[i], zb = zt[i + 1], zd = zt[i + W], ze = zt[i + W + 1];
    const xq = terrain.xmin + (c + 0.5) * R, yq = terrain.ymax - (r + 0.5) * R, base = p / 3;
    for (let j = 0; j <= sub; j++) for (let k = 0; k <= sub; k++) {
      const tx = k / sub, ty = j / sub, x = xq + tx * R, y = yq - ty * R;
      const mix = (a, b, d, e) => (1 - ty) * ((1 - tx) * a + tx * b) + ty * ((1 - tx) * d + tx * e);
      const flat = mix(za, zb, zd, ze), q = mix(w[i], w[i + 1], w[i + W], w[i + W + 1]);
      const zf = q > 0 && F.indexOf(x, y) >= 0 ? F.sample(x, y) : NaN;
      pos[p++] = x - ox; pos[p++] = y - oy; pos[p++] = (isFinite(zf) ? flat + q * (zf - flat) : flat) - oz;
    }
    for (let j = 0; j < sub; j++) for (let k = 0; k < sub; k++) {
      const a = base + j * S + k, b = a + 1, d = a + S, e = d + 1;
      idx[t++] = a; idx[t++] = d; idx[t++] = b; idx[t++] = b; idx[t++] = d; idx[t++] = e;
    }
  }
  return { mask, sub, pos, idx };
}

/** Spojí úsečky se společnými konci do lomených čar. */
export function chain(segs) {
  const key = (p) => `${Math.round(p[0] * 100)},${Math.round(p[1] * 100)}`;
  const ends = new Map();
  segs.forEach((s, k) => {
    for (const e of [0, 1]) { const q = key(s[e]); if (!ends.has(q)) ends.set(q, []); ends.get(q).push(k); }
  });
  const used = new Uint8Array(segs.length);
  const lines = [];
  const next = (p) => (ends.get(key(p)) ?? []).find((k) => !used[k]);
  for (let s0 = 0; s0 < segs.length; s0++) {
    if (used[s0]) continue;
    used[s0] = 1;
    const line = [segs[s0][0], segs[s0][1]];
    for (const dir of [1, 0]) { // prodlužuj konec, pak začátek
      for (;;) {
        const tip = dir ? line[line.length - 1] : line[0];
        const k = next(tip);
        if (k == null) break;
        used[k] = 1;
        const s = segs[k];
        const other = key(s[0]) === key(tip) ? s[1] : s[0];
        if (dir) line.push(other); else line.unshift(other);
      }
    }
    lines.push(line);
  }
  return lines;
}
