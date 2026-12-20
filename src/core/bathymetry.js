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
//   δ   vzdálenost od břehu (chamfer 3-4)
//   W(ℓ) největší δ v příčném pásu ve vzdálenosti ℓ (≈ polovina šířky nádrže)
//   Dd  hloubka u hráze = zs − kóta dna u hráze (koruna − výška hráze)
//   a   podélný tvar (1 = dno klesá k hrázi lineárně, jako zatopené údolí se stálým sklonem)
//   b   příčný tvar (1 = trojúhelník/V, < 1 = plochá „vana“, > 1 = úzké hluboké koryto)
//
// Při známém Dd se dopočítá b (objem klesá s rostoucím b monotónně); když ani b na mezích
// objem nevysvětlí, dopočítá se Dd. Podobné principy (hloubka z tvaru vodní plochy
// a vzdálenosti od břehu, kalibrace na objem) používá GLOBathy (Khazaei et al. 2022).

/** Vzdálenost od okraje masky [v buňkách], chamfer 3-4 (≈ eukleidovská). */
export function distanceToShore(mask, W, H) {
  const INF = 1e9, d = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) d[i] = mask[i] ? INF : 0;
  const at = (c, r) => (c < 0 || r < 0 || c >= W || r >= H ? 0 : d[r * W + c]);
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
  const delta = distanceToShore(mask, W, H);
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
  return { t, s, lmax, unreached, near: near.size };
}

/** Hloubky d = Dd · t^a · s^b (jen v masce). */
export function depthField(f, Dd, a, b, out) {
  const { t, s } = f;
  for (let i = 0; i < t.length; i++) out[i] = t[i] > 0 && s[i] > 0 ? Dd * t[i] ** a * s[i] ** b : 0;
  return out;
}

/**
 * Kalibrace tvaru na objem.
 * @param {object} f shapeFields
 * @param {object} o
 * @param {(depth:Float32Array)=>number} o.volume objem při referenční hladině pro dané hloubky [m³]
 * @param {number} o.target cílový objem [m³]
 * @param {number} [o.Dd] hloubka u hráze, je-li známá
 * @param {number} [o.a=1]
 */
export function fitBathymetry(f, o) {
  const a = o.a ?? 1;
  const N = f.t.length, d = new Float32Array(N);
  const V = (Dd, b) => o.volume(depthField(f, Dd, a, b, d));
  const B0 = 0.15, B1 = 4;
  let Dd = o.Dd, b, note = '';
  const bisect = (lo, hi, fn, inc) => { // najde x s fn(x) = target; inc = fn roste s x
    for (let k = 0; k < 50; k++) { const m = (lo + hi) / 2; ((fn(m) < o.target) === inc ? (lo = m) : (hi = m)); }
    return (lo + hi) / 2;
  };
  if (Dd > 0) {
    const vLo = V(Dd, B1), vHi = V(Dd, B0);
    if (o.target > vHi) { b = B0; Dd = bisect(Dd, Dd * 4, (x) => V(x, b), true); note = 'objem větší, než dovoluje výška hráze – zvětšena hloubka'; }
    else if (o.target < vLo) { b = B1; Dd = bisect(0.5, Dd, (x) => V(x, b), true); note = 'objem menší, než odpovídá výšce hráze – zmenšena hloubka'; }
    else b = bisect(B0, B1, (x) => V(Dd, x), false);
  } else {
    b = 0.8;
    Dd = bisect(0.5, 300, (x) => V(x, b), true);
    note = 'výška hráze neznámá – hloubka u hráze dopočtena z objemu';
  }
  depthField(f, Dd, a, b, d);
  return { depth: d, Dd, a, b, volume: o.volume(d), note };
}
