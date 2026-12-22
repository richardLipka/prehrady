// Hladina vlny na vrcholech terénu 3D pohledu. Výsledek 2D modelu je na jeho vlastní síti
// (hloubka v buňkách), terén 3D na jiné. Kdyby se suchým vrcholům dala výška terénu, hladina by
// k nim na strmém břehu „šplhala“ a okraj by byl zubatý. Tady se proto hladina protáhne
// vodorovně kousek do břehu pod terén a okraj vznikne tam, kde ji terén protne – ve vrstevnici.
// Tenká hráz je užší než buňka modelu a nakreslená hráz v terénu 3D vůbec není. Dokud hráz v daném
// místě stojí, je proto hranicí vody její osa: hladina sahá až k ní, ale ne na druhou stranu.

import { rasterizePolyline } from './rasterize.js';
import { damSide } from './shoreline.js';

/**
 * Pro každý vrchol terénu čtyři okolní středy buněk modelu a váhy bilineární interpolace.
 * @param {import('./grid.js').Grid} grid síť modelu
 * @param {import('./grid.js').Grid} tg terén 3D (vrcholy ve středech buněk)
 * @param {number[][]|null} [line] osa hráze
 * @returns {{cell:Int32Array, tx:Float32Array, ty:Float32Array, dam:{bits:Uint8Array, own:Map<number,number[]>}|null}}
 *   cell = levý horní soused, −1 = mimo; dam viz atDam
 */
export function waveMap(grid, tg, line = null) {
  const N = tg.width * tg.height, W = grid.width, H = grid.height;
  const cell = new Int32Array(N).fill(-1), tx = new Float32Array(N), ty = new Float32Array(N);
  for (let r = 0, i = 0; r < tg.height; r++) {
    const fr = (grid.ymax - (tg.ymax - (r + 0.5) * tg.res)) / grid.res - 0.5;
    if (fr < -0.5 || fr > H - 0.5) { i += tg.width; continue; }
    const r0 = Math.max(0, Math.min(H - 2, Math.floor(fr))), v = Math.max(0, Math.min(1, fr - r0));
    for (let c = 0; c < tg.width; c++, i++) {
      const fc = (tg.xmin + (c + 0.5) * tg.res - grid.xmin) / grid.res - 0.5;
      if (fc < -0.5 || fc > W - 0.5) continue;
      const c0 = Math.max(0, Math.min(W - 2, Math.floor(fc)));
      cell[i] = r0 * W + c0; tx[i] = Math.max(0, Math.min(1, fc - c0)); ty[i] = v;
    }
  }
  return { cell, tx, ty, dam: line && atDam(grid, tg, cell, line) };
}

/**
 * Vrcholy u osy hráze.
 * - bits: bity 0–3 říkají, která ze čtyř buněk leží na opačné straně osy než vrchol, bity 4–7,
 *   kterou osa prochází; jinde 0.
 * - own: vrchol → okolní buňky na jeho straně, kterými osa neprochází, od nejbližší
 */
function atDam(grid, tg, cell, line) {
  const W = grid.width, axis = new Set(rasterizePolyline(grid, line).cells), side = damSide(line, 1, 4 * grid.res);
  const near = new Set([...axis].flatMap((i) => [i, i - 1, i - W, i - W - 1])), sides = new Map();
  const cellSide = (j) => { if (!sides.has(j)) sides.set(j, side(...grid.center(j))); return sides.get(j); };
  const bits = new Uint8Array(cell.length), own = new Map();
  for (let i = 0; i < cell.length; i++) {
    if (!near.has(cell[i])) continue;
    const [x, y] = tg.center(i), s = side(x, y);
    if (s == null) continue;
    const mine = [];
    for (let r = -1; r <= 2; r++) for (let c = -1; c <= 2; c++) {
      const j = cell[i] + r * W + c, bit = r >> 1 || c >> 1 ? 0 : 1 << (2 * r + c); // bit jen pro čtyři vnitřní buňky
      if (axis.has(j)) { bits[i] |= bit << 4; continue; }
      const q = cellSide(j);
      if (q == null) continue;
      if (q > 0 !== s > 0) { bits[i] |= bit; continue; }
      const [cx, cy] = grid.center(j);
      mine.push([Math.hypot(cx - x, cy - y), j]);
    }
    own.set(i, mine.sort((a, b) => a[0] - b[0]).map((q) => q[1]));
  }
  return { bits, own };
}

/**
 * Hladina a hloubka vlny na vrcholech terénu.
 * - Mezi mokrými buňkami se hladina interpoluje.
 * - Suchá buňka výš než voda (břeh) se vynechá, hladina k ní pokračuje vodorovně.
 * - Suchá buňka níž než voda (čelo vlny, souš za náspem) má hladinu na terénu.
 * - Vrcholy hned vedle vody dostanou hladinu sousedů, leží-li nad ní.
 * - U hráze, jejíž osa je v tom místě celá nad vodou, se vynechají buňky na druhé straně a hladina
 *   k ní pokračuje vodorovně.
 * @param {ReturnType<typeof waveMap>} map
 * @param {number} W šířka sítě modelu
 * @param {Float32Array} z terén modelu
 * @param {{A:Float32Array, B?:Float32Array|null, f?:number}} frame hloubky; mezi snímky A + (B − A)·f
 * @param {import('./grid.js').Grid} tg terén 3D
 * @param {{surf:Float32Array, depth:Float32Array, acc:Float32Array, cnt:Uint8Array, wet:Int32Array}} out
 *   pole délky tg (waveBuffers); surf = hladina [m n. m.] nebo NaN, depth = hloubka pro barvu
 * @param {number} [hMin] od jaké hloubky je buňka mokrá
 */
export function waveSurface(map, W, z, { A, B = null, f = 0 }, tg, out, hMin = 0.05) {
  const { cell, tx, ty, dam } = map, { surf, depth, acc, cnt, wet } = out, t = tg.data, N = cell.length;
  let nw = 0;
  for (let i = 0; i < N; i++) {
    surf[i] = NaN;
    const j = cell[i];
    if (j < 0) continue;
    const k = j + W;
    let h0 = A[j], h1 = A[j + 1], h2 = A[k], h3 = A[k + 1];
    if (B) { h0 += (B[j] - h0) * f; h1 += (B[j + 1] - h1) * f; h2 += (B[k] - h2) * f; h3 += (B[k + 1] - h3) * f; }
    const o0 = h0 > hMin, o1 = h1 > hMin, o2 = h2 > hMin, o3 = h3 > hMin;
    const m = dam ? dam.bits[i] : 0;
    if (!(o0 || o1 || o2 || o3 || m)) continue;
    const x = tx[i], y = ty[i], z0 = z[j], z1 = z[j + 1], z2 = z[k], z3 = z[k + 1];
    let w0 = (1 - x) * (1 - y), w1 = x * (1 - y), w2 = (1 - x) * y, w3 = x * y;
    let sw = 0, se = 0, sh = 0;
    if (m) {
      // nejbližší voda na téže straně; suchá buňka před ní smí být jen břeh, ne nižší souš
      let level = -Infinity, deep = 0, dry = Infinity;
      for (const q of dam.own.get(i)) {
        const hq = B ? A[q] + (B[q] - A[q]) * f : A[q];
        if (hq > hMin) { if (z[q] + hq <= dry) { level = z[q] + hq; deep = hq; } break; }
        dry = Math.min(dry, z[q]);
      }
      const top = Math.max(level, o0 ? z0 + h0 : -Infinity, o1 ? z1 + h1 : -Infinity, o2 ? z2 + h2 : -Infinity, o3 ? z3 + h3 : -Infinity);
      const stands = !(m & 16 && (o0 || z0 < top) || m & 32 && (o1 || z1 < top) || m & 64 && (o2 || z2 < top) || m & 128 && (o3 || z3 < top));
      if (stands) {
        if (m & 1) w0 = 0;
        if (m & 2) w1 = 0;
        if (m & 4) w2 = 0;
        if (m & 8) w3 = 0;
        if (deep) { sw = 1e-3; se = sw * level; sh = sw * deep; } // rozhodne, jen když jiná mokrá buňka nezbyla
      }
    }
    if (o0) { sw += w0; se += w0 * (z0 + h0); sh += w0 * h0; }
    if (o1) { sw += w1; se += w1 * (z1 + h1); sh += w1 * h1; }
    if (o2) { sw += w2; se += w2 * (z2 + h2); sh += w2 * h2; }
    if (o3) { sw += w3; se += w3 * (z3 + h3); sh += w3 * h3; }
    if (sw < 1e-4) continue; // voda jen v buňkách, na nichž vrchol nezávisí
    const e = se / sw, hw = sh / sw;
    if (!o0 && z0 < e) { sw += w0; se += w0 * z0; }
    if (!o1 && z1 < e) { sw += w1; se += w1 * z1; }
    if (!o2 && z2 < e) { sw += w2; se += w2 * z2; }
    if (!o3 && z3 < e) { sw += w3; se += w3 * z3; }
    const s = se / sw, d = s - t[i];
    surf[i] = s; depth[i] = d < hw ? (d > 0 ? d : 0) : hw;
    wet[nw++] = i;
  }
  // protažení do břehu o jeden vrchol
  const TW = tg.width, TH = tg.height;
  let na = nw;
  for (let q = 0; q < nw; q++) {
    const i = wet[q], c = i % TW, r = (i - c) / TW, s = surf[i];
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
      const cc = c + dc, rr = r + dr;
      if (cc < 0 || rr < 0 || cc >= TW || rr >= TH) continue;
      const j = rr * TW + cc;
      if (surf[j] === surf[j]) continue;
      if (!cnt[j]) wet[na++] = j;
      acc[j] += s; cnt[j]++;
    }
  }
  for (let q = nw; q < na; q++) {
    const j = wet[q], e = acc[j] / cnt[j];
    acc[j] = 0; cnt[j] = 0;
    if (t[j] > e) { surf[j] = e; depth[j] = 0; }
  }
  return out;
}

/**
 * Trojúhelníky sítě terénu, ve kterých vlna aspoň v jednom vrcholu vystupuje nad terén. Ostatní
 * leží celé pod ním (terén má stejné trojúhelníky), a kdyby se kreslily, na vzdálených svazích by
 * prosvítaly: rozdíl výšek je tam menší než rozlišení hloubky obrazu.
 * @param {Float32Array} surf hladina z waveSurface (NaN = sucho)
 * @param {Float32Array} t výšky terénu (NaN = bez dat, voda tam zakrytá není)
 * @param {number} W @param {number} H rozměry sítě
 * @param {Uint32Array} idx výstup, délka 6 (W − 1)(H − 1)
 * @returns {number} počet zapsaných indexů
 */
export function waveTriangles(surf, t, W, H, idx) {
  const up = (i) => surf[i] === surf[i] && !(surf[i] <= t[i]);
  let k = 0;
  for (let r = 0; r + 1 < H; r++) for (let c = 0; c + 1 < W; c++) {
    const a = r * W + c, b = a + 1, d = a + W, e = d + 1, both = up(b) || up(d);
    if (both || up(a)) { idx[k++] = a; idx[k++] = d; idx[k++] = b; }
    if (both || up(e)) { idx[k++] = b; idx[k++] = d; idx[k++] = e; }
  }
  return k;
}

/** Pracovní pole pro waveSurface (jednou pro danou síť terénu). */
export const waveBuffers = (n) => ({ surf: new Float32Array(n), depth: new Float32Array(n), acc: new Float32Array(n), cnt: new Uint8Array(n), wet: new Int32Array(n) });
