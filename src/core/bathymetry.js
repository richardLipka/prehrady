import { MinHeap } from './heap.js';
import { t as tr, locale } from './i18n.js';

// Syntetická batymetrie existující nádrže.
//
// DMR z leteckého laserového skenování neproniká vodou – hladina nádrže je v něm plochá
// (na kótě v době snímkování zs) a dno chybí. Pro 2D model protržení existující hráze
// je ale potřeba objem vody pod hladinou. Dno proto odhadneme parametrickým modelem
// kalibrovaným na oficiální objem (DIBAVOD A05 / manipulační řád):
//
//   d(x) = Dd · (1 − ℓ(x)/ℓmax)^a · min(1, δ(x)/W(ℓ))^b
//
//   ℓ   vzdálenost od hráze měřená uvnitř vodní plochy (geodeticky, 8-okolí)
//   δ   vzdálenost od břehu (chamfer 3-4); líc hráze břehem není – u hráze je nádrž nejhlubší
//   W(ℓ) největší δ v příčném pásu ve vzdálenosti ℓ (≈ polovina šířky nádrže)
//   Dd  hloubka u hráze = zs − kóta dna u hráze (koruna − výška hráze)
//   a   podélný tvar (1 = dno klesá k hrázi lineárně, jako zatopené údolí se stálým sklonem)
//   b   příčný tvar (1 = trojúhelník/V, < 1 = plochá „vana“, > 1 = úzké hluboké koryto)
//
// Varianta „river“ (riverShape): příčný tvar podle osy toku ZABAGED vedené nádrží –
//   s = δ / (δ + δr), δr vzdálenost od osy toku. Nejhlubší místo v každém příčném řezu
//   leží na toku (původní koryto je skutečné dno a nejnižší bod nádrže), ne ve středu
//   vodní plochy. Podélný exponent a lze dopočítat z druhého objemu (stálé nadržení).
//
// Nejhlubší místo se k hrázi dovede údolnicí (valleyShape) tam, kde hráz přetíná údolí
// (valley.js). Dřív dno k hrázi stoupalo jako ke břehu a po protržení zadrželo vodu za sebou.
//
// Při známém Dd se dopočítá b (objem klesá s rostoucím b monotónně); když ani b na mezích
// objem nevysvětlí, dopočítá se Dd. Podobné principy (hloubka z tvaru vodní plochy
// a vzdálenosti od břehu, kalibrace na objem) používá GLOBathy (Khazaei et al. 2022).

/**
 * Vzdálenost od okraje masky [v buňkách], chamfer 3-4 (≈ eukleidovská).
 * @param {Uint8Array} [face] líc hráze: suché buňky, které okraj vody tvoří, ale břehem nejsou.
 *   Měří se pak jen od břehové čáry mimo ně.
 */
export function distanceToShore(mask, W, H, face = null) {
  const INF = 1e9, d = new Float32Array(W * H);
  const byWater = (i) => {
    const c = i % W, r = (i - c) / W;
    for (let rr = Math.max(0, r - 1); rr <= Math.min(H - 1, r + 1); rr++) for (let cc = Math.max(0, c - 1); cc <= Math.min(W - 1, c + 1); cc++) if (mask[rr * W + cc]) return true;
    return false;
  };
  for (let i = 0; i < W * H; i++) d[i] = mask[i] || (face && (face[i] || !byWater(i))) ? INF : 0;
  const out = face ? INF : 0;
  const at = (c, r) => (c < 0 || r < 0 || c >= W || r >= H ? out : d[r * W + c]);
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
    const i = r * W + c;
    if (!d[i]) continue;
    d[i] = Math.min(d[i], at(c - 1, r) + 3, at(c, r - 1) + 3, at(c - 1, r - 1) + 4, at(c + 1, r - 1) + 4);
  }
  for (let r = H - 1; r >= 0; r--) for (let c = W - 1; c >= 0; c--) {
    const i = r * W + c;
    if (!d[i]) continue;
    d[i] = Math.min(d[i], at(c + 1, r) + 3, at(c, r + 1) + 3, at(c + 1, r + 1) + 4, at(c - 1, r + 1) + 4);
  }
  for (let i = 0; i < W * H; i++) d[i] /= 3;
  return d;
}

/** Geodetická vzdálenost uvnitř masky od zdrojových buněk [v buňkách] (Dijkstra s vahami 1 a √2). */
export function geodesicDistance(mask, W, H, sources) {
  const dist = new Float64Array(W * H).fill(Infinity); // Float64: klíče haldy musí přesně odpovídat uloženým vzdálenostem
  // jednoduchá binární halda
  const hk = [], hv = [];
  const push = (k, v) => {
    let i = hk.length; hk.push(k); hv.push(v);
    while (i > 0) { const p = (i - 1) >> 1; if (hk[p] <= k) break; hk[i] = hk[p]; hv[i] = hv[p]; i = p; }
    hk[i] = k; hv[i] = v;
  };
  const pop = () => {
    const v = hv[0], lk = hk.pop(), lv = hv.pop();
    if (hk.length) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= hk.length) break;
        if (c + 1 < hk.length && hk[c + 1] < hk[c]) c++;
        if (hk[c] >= lk) break;
        hk[i] = hk[c]; hv[i] = hv[c]; i = c;
      }
      hk[i] = lk; hv[i] = lv;
    }
    return v;
  };
  for (const s of sources) if (mask[s]) { dist[s] = 0; push(0, s); }
  const nb = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
  while (hk.length) {
    const k = hk[0], i = pop();
    if (k > dist[i]) continue;
    const c = i % W, r = (i - c) / W;
    for (const [dc, dr, w] of nb) {
      const cc = c + dc, rr = r + dr;
      if (cc < 0 || rr < 0 || cc >= W || rr >= H) continue;
      const j = rr * W + cc;
      if (!mask[j]) continue;
      const nd = k + w;
      if (nd < dist[j]) { dist[j] = nd; push(nd, j); }
    }
  }
  return dist;
}

/**
 * Připraví tvarové veličiny nad maskou vodní plochy.
 * @param {Uint8Array} mask 1 = vodní plocha v DMR
 * @param {number[]} damCells buňky na/u hráze (zdroj vzdálenosti ℓ)
 */
export function shapeFields(mask, W, H, damCells) {
  // zdroj: buňky masky nejblíž hrázi. Voda leží až za návodním svahem (u sypané hráze
  // desítky metrů od osy), proto okolí zvětšujeme, dokud vodu nenajdeme (max. 40 buněk),
  // a pak ještě o 3 buňky, aby zdroj pokryl celou šířku nádrže u hráze.
  const near = new Set();
  const collect = (rad) => {
    for (const c0 of damCells) {
      const c = c0 % W, r = (c0 - c) / W;
      for (let dr = -rad; dr <= rad; dr++) for (let dc = -rad; dc <= rad; dc++) {
        const cc = c + dc, rr = r + dr;
        if (cc >= 0 && rr >= 0 && cc < W && rr < H && mask[rr * W + cc]) near.add(rr * W + cc);
      }
    }
  };
  let rad = 2;
  for (; rad <= 40 && !near.size; rad += 2) collect(rad);
  if (near.size) collect(rad + 3);
  // vzdálenost od břehu bez líce hráze (suché buňky mezi osou a vodou)
  const face = new Uint8Array(W * H);
  if (near.size) for (const c0 of damCells) {
    const c = c0 % W, r = (c0 - c) / W;
    for (let rr = Math.max(0, r - rad); rr <= Math.min(H - 1, r + rad); rr++) for (let cc = Math.max(0, c - rad); cc <= Math.min(W - 1, c + rad); cc++) if (!mask[rr * W + cc]) face[rr * W + cc] = 1;
  }
  let delta = distanceToShore(mask, W, H, face);
  if (delta.some((d, i) => mask[i] && d > 1e8)) delta = distanceToShore(mask, W, H); // hráz kolem celé nádrže
  const ell = geodesicDistance(mask, W, H, near);
  let lmax = 0;
  for (let i = 0; i < W * H; i++) if (mask[i] && isFinite(ell[i]) && ell[i] > lmax) lmax = ell[i];
  // W(ℓ): největší δ v pásu ℓ (pás ~ 2 % délky, min. 3 buňky), vyhlazeno klouzavým maximem
  const bw = Math.max(3, lmax / 50), nb = Math.ceil(lmax / bw) + 1;
  const band = new Float32Array(nb);
  for (let i = 0; i < W * H; i++) if (mask[i] && isFinite(ell[i])) { const k = Math.floor(ell[i] / bw); if (delta[i] > band[k]) band[k] = delta[i]; }
  const bandS = band.map((_, k) => Math.max(band[k], band[k - 1] ?? 0, band[k + 1] ?? 0, 1));
  const t = new Float32Array(W * H), s = new Float32Array(W * H);
  let unreached = 0;
  for (let i = 0; i < W * H; i++) {
    if (!mask[i]) continue;
    if (!isFinite(ell[i])) { unreached++; continue; } // část hladiny oddělená od hráze (jiná nádrž)
    t[i] = 1 - ell[i] / (lmax || 1);
    s[i] = Math.min(1, delta[i] / bandS[Math.floor(ell[i] / bw)]);
  }
  return { t, s, lmax, unreached, near, delta };
}

/**
 * Příčný tvar podle osy toku: s = δ/(δ + δr). Vrací nový objekt polí (t zůstává).
 * @param {Uint8Array} river 1 = buňka na ose toku (uvnitř masky)
 */
export function riverShape(f, mask, W, H, river) {
  const v = vShape(f, W, H, river), s = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) if (mask[i] && f.t[i] > 0) s[i] = v(i);
  return { ...f, s, shape: 'river' };
}

/** Příčný řez V kolem osy (1 = buňka osy): s = δ/(δ + vzdálenost od osy). */
function vShape(f, W, H, line) {
  const dr = distanceToShore(line.map((v) => (v ? 0 : 1)), W, H);
  return (i) => (line[i] ? 1 : f.delta[i] / (f.delta[i] + dr[i] || 1));
}

/**
 * Údolnice k hrázi: od buňky `from` (kde hráz přetíná údolí) k nejbližší buňce s plnou hloubkou
 * (s = 1: osa toku, nebo střed vodní plochy), vedená středem vody (cena kroku 1/δ). Dno má kolem
 * ní stejný řez V jako kolem osy toku, takže nejhlubší místo dosáhne až k hrázi.
 */
export function valleyShape(f, W, H, from) {
  const { t, s, delta } = f, N = W * H;
  if (!(t[from] > 0)) return f;
  const cost = new Float64Array(N).fill(Infinity), prev = new Int32Array(N).fill(-1), heap = new MinHeap(4096);
  cost[from] = 0; heap.push(0, from);
  let end = -1;
  while (heap.size && end < 0) {
    const i = heap.pop();
    if (heap.lastKey > cost[i]) continue;
    if (s[i] >= 1) { end = i; break; }
    const c = i % W, r = (i - c) / W;
    for (let rr = Math.max(0, r - 1); rr <= Math.min(H - 1, r + 1); rr++) for (let cc = Math.max(0, c - 1); cc <= Math.min(W - 1, c + 1); cc++) {
      const j = rr * W + cc;
      if (!(t[j] > 0)) continue;
      const k = cost[i] + Math.hypot(rr - r, cc - c) / Math.max(1, delta[j]);
      if (k < cost[j]) { cost[j] = k; prev[j] = i; heap.push(k, j); }
    }
  }
  const line = new Uint8Array(N);
  for (let i = end < 0 ? from : end; i >= 0; i = prev[i]) line[i] = 1;
  const v = vShape(f, W, H, line), s2 = Float32Array.from(s);
  for (let i = 0; i < N; i++) if (t[i] > 0) s2[i] = Math.max(s[i], v(i));
  return { ...f, s: s2, start: from };
}

/**
 * Odvodnitelný příčný tvar: každá buňka dostane nejvýš hodnotu s nejužšího místa na nejlepší
 * cestě k toku / ose u hráze (maximin, šíření z údolnice u hráze, bez ní z buňky s s = 1
 * nejblíž hrázi). Boční zátoka
 * s úzkým ústím tak nemá uprostřed hlubší dno než v ústí – dno bez uzavřených prohlubní
 * odvodňuje do původního toku a ten k hrázi; jinak by objem pod nižší hladinou ležel
 * v prohlubních, které zátopa zaplaví až při vyšší hladině.
 */
export function drainShape(f, W, H) {
  const { t, s } = f, N = W * H;
  let start = f.start ?? -1;
  if (start < 0) for (let i = 0; i < N; i++) if (s[i] >= 1 && t[i] > 0 && (start < 0 || t[i] > t[start])) start = i;
  if (start < 0) return f;
  const v = new Float32Array(N).fill(-1);
  const heap = new MinHeap(4096);
  v[start] = 1; heap.push(-1, start);
  while (heap.size) {
    const c = heap.pop(), vc = v[c];
    const col = c % W, row = (c - col) / W;
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
      if (!dr && !dc) continue;
      const cc = col + dc, rr = row + dr;
      if (cc < 0 || rr < 0 || cc >= W || rr >= H) continue;
      const j = rr * W + cc;
      if (!(t[j] > 0 && s[j] > 0)) continue;
      const cand = Math.min(vc, s[j]);
      if (cand > v[j] + 1e-7) { v[j] = cand; heap.push(-cand, j); }
    }
  }
  const s2 = new Float32Array(N);
  for (let i = 0; i < N; i++) s2[i] = v[i] > 0 ? v[i] : 0;
  return { ...f, s: s2 };
}

/**
 * Vyhlubované buňky (t > 0, s > 0) a logaritmy obou veličin. Kalibrace počítá pole hloubek
 * tisíckrát a voda bývá jen zlomek obálky nádrže; pole se uloží k `f`.
 */
export function wetCells(f) {
  if (f.wet?.t === f.t && f.wet?.s === f.s) return f.wet;
  const { t, s } = f;
  let n = 0;
  for (let i = 0; i < t.length; i++) if (t[i] > 0 && s[i] > 0) n++;
  const idx = new Int32Array(n), lt = new Float64Array(n), ls = new Float64Array(n);
  for (let i = 0, k = 0; i < t.length; i++) if (t[i] > 0 && s[i] > 0) { idx[k] = i; lt[k] = Math.log(t[i]); ls[k++] = Math.log(s[i]); }
  f.wet = { t, s, idx, lt, ls };
  return f.wet;
}

/** Hloubky d = Dd · t^a · s^b (jen ve vyhlubovaných buňkách, jinde zůstává `out` beze změny). */
export function depthField(f, Dd, a, b, out) {
  const { idx, lt, ls } = wetCells(f);
  for (let k = 0; k < idx.length; k++) out[idx[k]] = Dd * Math.exp(a * lt[k] + b * ls[k]);
  return out;
}

/**
 * Kalibrace tvaru na objem.
 * @param {object} f shapeFields
 * @param {object} o
 * @param {(depth:Float32Array, idx:Int32Array)=>number} o.volume objem při referenční hladině
 *   pro dané hloubky [m³]; idx = vyhlubované buňky (jinde je hloubka 0)
 * @param {number} o.target cílový objem [m³]
 * @param {number} [o.Dd] hloubka u hráze, je-li známá
 * @param {number} [o.a=1]
 * @param {number} [o.DdMax] největší hloubka u hráze (jinak až 4 × Dd): dno nemůže být pod
 *   základem hráze. Když objem nestačí ani s plným příčným řezem, plní se podélný tvar
 *   (a až 0,3); co nedosáhne ani ten, zůstane schodkem objemu s poznámkou.
 */
export function fitBathymetry(f, o) {
  let a = o.a ?? 1;
  const N = f.t.length, d = new Float32Array(N), { idx } = wetCells(f);
  const V = (Dd, b, aa = a) => o.volume(depthField(f, Dd, aa, b, d), idx);
  const B0 = 0.15, B1 = 4;
  let Dd = o.DdMax > 0 && o.Dd > o.DdMax ? o.DdMax : o.Dd, b, note = '';
  const bisect = (lo, hi, fn, inc) => { // najde x s fn(x) = target; inc = fn roste s x
    for (let k = 0; k < (o.iters ?? 40); k++) { const m = (lo + hi) / 2; ((fn(m) < o.target) === inc ? (lo = m) : (hi = m)); }
    return (lo + hi) / 2;
  };
  if (Dd > 0) {
    const vLo = V(Dd, B1), vHi = V(Dd, B0);
    const top = Math.max(Dd, Math.min(Dd * 4, o.DdMax ?? Infinity));
    if (o.target > vHi && top > Dd * 1.001 && V(top, B0) >= o.target) { b = B0; Dd = bisect(Dd, top, (x) => V(x, b), true); note = tr('objem větší, než dovoluje výška hráze – zvětšena hloubka', 'volume larger than the dam height allows – depth increased'); }
    else if (o.target > vHi && o.DdMax == null) { b = B0; Dd = top; note = tr('objem větší, než dovoluje výška hráze – zvětšena hloubka', 'volume larger than the dam height allows – depth increased'); }
    else if (o.target > vHi) {
      // dno nejvýš u základu hráze: místo hlubší jámy plnější podélný tvar (a < 1)
      b = B0; Dd = top;
      const A0 = 0.3, a1 = a;
      if (a > A0) a = V(Dd, B0, A0) >= o.target ? bisect(A0, a, (x) => V(Dd, B0, x), false) : A0;
      const short = 1 - V(Dd, B0) / o.target;
      const n2 = (x) => x.toLocaleString(locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      note = short > 0.005
        ? tr(`objem se nad základ hráze nevejde ani s nejplnějším tvarem dna – model má o ${(short * 100).toFixed(0)} % menší objem`, `the volume does not fit above the dam foundation even with the fullest bed shape – the model holds ${(short * 100).toFixed(0)} % less`)
        : a < a1 - 1e-3 ? tr(`objem větší, než se při výšce hráze vejde – plnější podélný tvar dna (a = ${n2(a)})`, `volume larger than fits at the dam height – fuller longitudinal bed profile (a = ${n2(a)})`)
          : tr('objem větší, než dovoluje výška hráze – zvětšena hloubka', 'volume larger than the dam height allows – depth increased');
    }
    else if (o.target < vLo) { b = B1; Dd = bisect(0.5, Dd, (x) => V(x, b), true); note = tr('objem menší, než odpovídá výšce hráze – zmenšena hloubka', 'volume smaller than the dam height implies – depth reduced'); }
    else b = bisect(B0, B1, (x) => V(Dd, x), false);
  } else {
    b = 0.8;
    Dd = bisect(0.5, 300, (x) => V(x, b), true);
    note = tr('výška hráze neznámá – hloubka u hráze dopočtena z objemu', 'dam height unknown – depth at the dam derived from the volume');
  }
  depthField(f, Dd, a, b, d);
  return { depth: d, Dd, a, b, volume: o.volume(d, idx), note };
}

/**
 * Kalibrace se dvěma objemy: hlavní (o.volume → o.target) se splní přesně (b, případně Dd),
 * druhý objem (o.volume2 → o.target2, typicky stálé nadržení) určí jeden další parametr:
 *  o.free = 'a'  podélný exponent (0,3–4),
 *  o.free = 'Dd' hloubka u hráze, jen mělčí než o.Dd (0,55–1 ×): výška hráze v A05 se měří
 *                od základové spáry, dno koryta u hráze bývá o několik metrů výš.
 * Bez druhého objemu = fitBathymetry.
 */
export function fitBathymetry2(f, o) {
  if (!o.volume2 || !(o.target2 > 0) || !o.free) return { ...fitBathymetry(f, { ...o, a: o.a ?? 1 }), err2: null };
  const free = o.free === 'Dd' && o.Dd > 0 ? 'Dd' : 'a';
  const make = free === 'a' ? (x) => ({ ...o, a: x }) : (x) => ({ ...o, a: o.a ?? 1, Dd: o.Dd * x });
  const [lo0, hi0] = free === 'a' ? [0.3, 4] : [o.DdMin ?? 0.55, 1];
  const err = (x) => {
    const r = fitBathymetry(f, make(x));
    const v2 = o.volume2(r.depth, wetCells(f).idx);
    return { r, v2, e: v2 / o.target2 - 1, x };
  };
  // hrubé vzorkování na log ose, pak zlatý řez kolem nejlepšího
  let best = null;
  const K = o.coarse ?? 9;
  for (let k = 0; k < K; k++) {
    const x = Math.exp(Math.log(lo0) + (Math.log(hi0) - Math.log(lo0)) * k / (K - 1));
    const t = err(x);
    if (!best || Math.abs(t.e) < Math.abs(best.e)) best = t;
  }
  const step = (Math.log(hi0) - Math.log(lo0)) / (K - 1);
  let lo = Math.max(Math.log(lo0), Math.log(best.x) - step), hi = Math.min(Math.log(hi0), Math.log(best.x) + step);
  for (let k = 0; k < (o.golden ?? 10); k++) {
    const m1 = lo + (hi - lo) * 0.382, m2 = lo + (hi - lo) * 0.618;
    const x1 = err(Math.exp(m1)), x2 = err(Math.exp(m2));
    for (const t of [x1, x2]) if (Math.abs(t.e) < Math.abs(best.e)) best = t;
    if (Math.abs(x1.e) < Math.abs(x2.e)) hi = m2; else lo = m1;
  }
  return { ...best.r, v2: best.v2, err2: best.e, free, factor: best.x };
}

/**
 * Tři podmínky: hlavní objem (b), objem při nižší kótě (a, fitBathymetry2) a plocha při
 * nižší kótě (hloubka u hráze Dd v rozsahu o.DdMin–1 × o.Dd, zlatý řez).
 */
export function fitBathymetry3(f, o) {
  if (!o.area3 || !(o.target3 > 0) || !(o.Dd > 0)) return fitBathymetry2(f, o);
  const run = (k) => {
    const r = fitBathymetry2(f, { iters: 26, coarse: 7, golden: 6, ...o, Dd: o.Dd * k, free: o.volume2 ? 'a' : null });
    return { r, e: o.area3(r.depth, wetCells(f).idx) / o.target3 - 1, k };
  };
  let best = null;
  const K = [0.35, 0.55, 0.75, 1].filter((k) => k >= (o.DdMin ?? 0.3));
  for (const k of K) { const x = run(k); if (!best || Math.abs(x.e) + Math.abs(x.r.err2 ?? 0) < Math.abs(best.e) + Math.abs(best.r.err2 ?? 0)) best = x; }
  let lo = Math.max(K[0] - 0.05, best.k - 0.2), hi = Math.min(1, best.k + 0.2);
  for (let it = 0; it < 4; it++) {
    const m1 = lo + (hi - lo) * 0.382, m2 = lo + (hi - lo) * 0.618;
    const x1 = run(m1), x2 = run(m2);
    const c = (x) => Math.abs(x.e) + Math.abs(x.r.err2 ?? 0);
    for (const x of [x1, x2]) if (c(x) < c(best)) best = x;
    if (c(x1) < c(x2)) hi = m2; else lo = m1;
  }
  return { ...best.r, err3: best.e, factor: best.k };
}
