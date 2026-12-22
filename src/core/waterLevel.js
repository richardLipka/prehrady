// Zarovnání hladiny existující nádrže v DMR.
//
// Laserové skenování vodou neproniká a hladina v DMR (ČÚZK DMR 4G/5G) není plochá:
//  * šum a interpolace přes vodní plochu (Pastviny ±1 m i v DMR 5G),
//  * mozaika snímkových bloků z různých dnů s jinou hladinou (Orlík 348,2 / 349,8 /
//    344,5 m, Rozkoš 276,4 / 278,2 m),
//  * obnažený břeh, když polygon ZABAGED vymezuje vodu při vyšší hladině, než byla
//    při skenování (Rozkoš).
// Dřív se polygon jen „snižoval“ na medián (z = min(z, zs)) a bloky s nižší hladinou
// zůstaly. Buňky víc než 3 m pod hladinou pak zátopa vyhodnotila jako přeliv pod
// nádrž, max. hladina skončila na hladině skenování a dlouhé nádrže (Orlík, Slapy)
// vyšly s plochou jen zlomku skutečné. Proto se celá vodní plocha nastaví přesně na
// medián DMR – nahoru i dolů. Vyvýšené bloky a obnažený břeh nelze od sebe spolehlivě
// odlišit (oba navazují na okraj polygonu); polygon ZABAGED je vodní plocha, takže se
// berou jako voda a tvar pod hladinou dotvoří syntetické dno kalibrované na objem.
//
// Vyvýšené bloky a obnažené dno ale odlišit lze podle tvaru: hladina jiného snímkového
// bloku je vodorovná (výška nezávisí na vzdálenosti od vody), obnažené dno vypuštěné
// nádrže (Skalka, Plumlov) stoupá od vody ke břehu. Souvislé oblasti víc než tol nad
// hladinou, jejichž výška roste se vzdáleností od vody (korelace > 0,5, nárůst > 1 m),
// zůstanou skutečným terénem – zarovnáním by vznikl objem, který v nádrži není.
//
// Dlouhé nádrže jsou v ZABAGED rozdělené na víc polygonů (Orlík) a vzdálená část může
// být skenovaná při jiné hladině. Zátopa, která „přeteče“ už na hladině skenování,
// proto nemůže znamenat skutečný přeliv: zarovná se i polygon v místě přelivu.
//
// Polygon ZABAGED navíc často přesahuje přes těleso hráze (Orlík, Slapy). Zarovnáním
// se pak koruna snížila na hladinu a voda „přetekla“ zářezem na vzdušní líc. Pás kolem
// osy hráze se proto nezarovnává (barrier) a zarovná se jen část polygonu souvislá
// se semínkem nádrže (seed) – ne voda pod hrází.
//
// Snížená hladina při snímkování (Hostivař, Křímov, Janov, Plumlov, Skalka, Šance,
// Rozkoš): vodní plocha ZABAGED je zmapovaná při běžné hladině, DMR ale vznikl, když
// byla nádrž částečně vypuštěná – uvnitř polygonu je menší vodní hladina a kolem ní
// obnažené dno, které laser změřil. Medián DMR v polygonu pak není hladina, leží na
// svahu obnaženého dna (Hostivař: voda 242,4 m, medián 243,6 m, břeh 246,6 m); zarovnáním
// na něj se voda zvedla o 1,2 m, metr změřeného dna se srovnal a nad ním zůstal schod.
// Pozná se to podle břehové izočáry: hranice polygonu ZABAGED je vrstevnice hladiny, při
// které byl zmapován, a DMR na ní u snížené nádrže leží výrazně nad mediánem (dolní
// kvartil o 1–13 m, u plných nádrží nejvýš o 0,5 m). Voda při snímkování se pak pozná
// podle tvaru DMR: laser vodou neproniká a hladinu dopočte z bodů na břehu, takže je
// lokálně rovinná (2. diference na 5 m mřížce typicky 0,001 m), kdežto změřené dno a břeh
// mají mikroreliéf (0,05–0,25 m). Rovinné jsou i šikmé přechody mezi snímkovými bloky
// s různou hladinou (Rozkoš). Zarovná se jen voda při snímkování; obnažené dno zůstane
// terénem z DMR a syntetické dno se dotvoří jen pod vodou. Výjimkou je rampa u hráze, kterou
// DMR přes vodu spojí hladinu s korunou (Kružberk) – viz damRamp.

import { MinHeap } from './heap.js';

/**
 * @param {Float32Array} z DMR
 * @param {Uint8Array} inside 1 = buňka v polygonu vodní plochy
 * @param {object} [o]
 * @param {number} [o.tol=1] meze pro hlášení buněk výrazně pod / nad hladinou [m]
 * @param {Uint8Array} [o.barrier] 1 = buňka se nezarovná ani se přes ni nešíří (těleso hráze)
 * @param {number} [o.seed] index buňky v nádrži; zarovná se jen souvislá část polygonu
 * @param {number} [o.zs] pevná hladina (jinak medián DMR ve vybraných buňkách)
 * @param {number} [o.width] šířka mřížky (pro souvislost, obnažené dno a rovinnost)
 * @param {number} [o.res=5] rozlišení mřížky [m]
 * @param {{p25:number, med:number}} [o.shore] DMR na hranici polygonu (shoreLevel): leží-li
 *   dolní kvartil víc než DRAWDOWN nad mediánem polygonu, byla nádrž při snímkování snížená
 * @param {boolean} [o.drawdown] vynutit postup pro sníženou hladinu (další části nádrže)
 * @param {number} [o.maxSill=1] snížená hladina: nejvyšší obnažený práh mezi částmi vody [m]
 * @returns {{ zs:number, spread:number, depth:Float32Array, n:number, low:number, high:number,
 *   bed:number, keep:Uint8Array|null, drawdown?:boolean, empty?:boolean, tau?:number,
 *   apart?:number, upper?:{n:number, level:number}|null }}
 *   depth > 0: buňka se nastaví přesně na zs − depth; keep: buňky ponechané jako terén
 */
export function flattenWater(z, inside, o = {}) {
  const tol = o.tol ?? 1, N = z.length, W = o.width;
  // vybrané buňky: polygon bez pásu hráze, případně jen část souvislá se semínkem (8-okolí)
  let sel = inside;
  if (o.barrier) {
    sel = new Uint8Array(N);
    for (let i = 0; i < N; i++) sel[i] = inside[i] && !o.barrier[i] ? 1 : 0;
  }
  if (o.seed != null && W && sel[o.seed]) {
    const comp = new Uint8Array(N), st = [o.seed];
    comp[o.seed] = 1;
    while (st.length) {
      const i = st.pop(), c = i % W;
      for (let dr = -W; dr <= W; dr += W) for (let dc = -1; dc <= 1; dc++) {
        if ((dc < 0 && c === 0) || (dc > 0 && c === W - 1)) continue;
        const j = i + dr + dc;
        if (j >= 0 && j < N && sel[j] && !comp[j]) { comp[j] = 1; st.push(j); }
      }
    }
    sel = comp;
  }
  const zz = [];
  for (let i = 0; i < N; i++) if (sel[i] && isFinite(z[i])) zz.push(z[i]);
  const depth = new Float32Array(N);
  if (!zz.length && o.zs == null) return { zs: NaN, spread: 0, depth, n: 0, low: 0, high: 0 };
  zz.sort((a, b) => a - b);
  const q = (p) => zz[Math.min(zz.length - 1, Math.floor(zz.length * p))];
  const spread = zz.length ? q(0.95) - q(0.05) : 0;
  // snížená hladina při snímkování: břehová izočára leží výrazně nad mediánem polygonu
  if (W && zz.length && (o.drawdown || (o.zs == null && o.shore && o.shore.p25 - q(0.5) > DRAWDOWN))) {
    return { ...levelDrawdown(z, sel, W, { ...o, p2: q(0.02) }), spread };
  }
  const zs = o.zs ?? q(0.5);
  const bed = W && o.keepBed !== false ? exposedBed(z, sel, W, zs, tol, { barrier: o.barrier, seed: o.seed }) : null;
  let n = 0, low = 0, high = 0, kept = 0;
  for (let i = 0; i < N; i++) {
    if (!sel[i]) continue;
    if (bed && bed[i]) { kept++; continue; }
    depth[i] = 1e-3; n++;
    if (z[i] < zs - tol) low++; else if (z[i] > zs + tol) high++;
  }
  return { zs, spread, depth, n, low, high, bed: kept, keep: bed };
}

/** Rozdíl dolního kvartilu břehové izočáry a mediánu polygonu, od něhož je hladina snížená [m]. */
export const DRAWDOWN = 0.8;
/** Největší 2. diference výšek interpolované hladiny na 5 m mřížce [m]. */
export const PLANAR = 0.01;

/**
 * Výšky DMR na hranici polygonu vodní plochy – břehová izočára hladiny, při níž byla vodní
 * plocha zmapována. Body v pásu hráze (barrier) se vynechají.
 * @returns {{p25:number, med:number, n:number}|null}
 */
export function shoreLevel(grid, rings, o = {}) {
  const step = o.step ?? grid.res / 2, v = [];
  for (const ring of rings) for (let k = 0; k + 1 < ring.length; k++) {
    const [ax, ay] = ring[k], [bx, by] = ring[k + 1], L = Math.hypot(bx - ax, by - ay);
    for (let s = 0; s < L; s += step) {
      const x = ax + (bx - ax) * s / L, y = ay + (by - ay) * s / L;
      const j = grid.indexOf(x, y);
      if (j < 0 || o.barrier?.[j]) continue;
      const zz = grid.sample(x, y);
      if (isFinite(zz)) v.push(zz);
    }
  }
  if (v.length < 10) return null;
  v.sort((a, b) => a - b);
  return { p25: v[v.length >> 2], med: v[v.length >> 1], n: v.length };
}

/**
 * Lokálně rovinné buňky: největší absolutní 2. diference výšek ve čtyřech směrech
 * (vodorovně, svisle, po úhlopříčkách) nejvýš eps. Hladina v DMR je dopočtená z bodů na
 * břehu, a proto rovinná (i šikmá mezi snímkovými bloky); změřený terén má mikroreliéf.
 */
export function planarMask(z, sel, W, eps = PLANAR) {
  const N = z.length, out = new Uint8Array(N);
  for (let i = W; i < N - W; i++) {
    const c = i % W;
    if (!sel[i] || c === 0 || c === W - 1) continue;
    const z2 = 2 * z[i];
    const d = Math.max(Math.abs(z[i - 1] + z[i + 1] - z2), Math.abs(z[i - W] + z[i + W] - z2),
      Math.abs(z[i - W - 1] + z[i + W + 1] - z2), Math.abs(z[i - W + 1] + z[i + W - 1] - z2));
    if (d <= eps) out[i] = 1; // NaN v okolí → není rovinná
  }
  return out;
}

/** Nejčastější výška (koše 0,05 m vyhlazené přes sousední koše), medián kolem vrcholu. */
function modeLevel(v, bin = 0.05) {
  const h = new Map();
  for (const x of v) { const k = Math.floor(x / bin); h.set(k, (h.get(k) ?? 0) + 1); }
  const sm = (k) => (h.get(k - 1) ?? 0) + (h.get(k) ?? 0) + (h.get(k + 1) ?? 0);
  let mk = null;
  for (const k of h.keys()) if (mk == null || sm(k) > sm(mk)) mk = k;
  const c = (mk + 0.5) * bin, w = v.filter((x) => Math.abs(x - c) <= 1.5 * bin).sort((a, b) => a - b);
  return w[w.length >> 1];
}

/**
 * Zarovnání při snížené hladině. Voda při snímkování = rovinné oblasti DMR (aspoň minCells
 * buněk, medián nejvýš 0,3 m nad břehem). Hladina = nejčastější výška hlavní vody (blízko
 * semínka a velká); bez rovinné vody (nádrž při snímkování prázdná) 2. percentil polygonu
 * – dno u výpusti. Na hladinu se nastaví voda a buňky do tau nad ní, které s hlavní vodou
 * spojuje cesta pod zs + tau (priority-flood, tau = sedlo, které připojí 90 % vody, 0,25 až
 * maxSill = 1 m); ostatní buňky polygonu – obnažené dno a břeh změřené laserem, odříznutá
 * voda – zůstanou terénem (keep).
 */
function levelDrawdown(z, sel, W, o) {
  const N = z.length, tol = o.tol ?? 1, tolW = o.tolW ?? 0.25, minCells = o.minCells ?? 20;
  const top = o.shore ? o.shore.med + 0.3 : Infinity;
  const planar = planarMask(z, sel, W);
  const nb8 = (i, f) => {
    const c = i % W;
    for (let dr = -W; dr <= W; dr += W) for (let dc = -1; dc <= 1; dc++) {
      if ((!dr && !dc) || (dc < 0 && c === 0) || (dc > 0 && c === W - 1)) continue;
      const j = i + dr + dc;
      if (j >= 0 && j < N) f(j);
    }
  };
  // rovinné oblasti (8-okolí) aspoň minCells buněk pod břehem = voda při snímkování
  const reg = new Int32Array(N).fill(-1), regions = [];
  for (let s = 0; s < N; s++) {
    if (!planar[s] || reg[s] >= 0) continue;
    const id = regions.length, cells = [s];
    reg[s] = id;
    for (let k = 0; k < cells.length; k++) nb8(cells[k], (j) => { if (planar[j] && reg[j] < 0) { reg[j] = id; cells.push(j); } });
    const v = cells.map((i) => z[i]).sort((a, b) => a - b);
    regions.push({ cells, water: cells.length >= minCells && v[v.length >> 1] <= top });
  }
  const isWater = (i) => reg[i] >= 0 && regions[reg[i]].water;
  const seed = o.seed != null && o.seed >= 0 ? o.seed : null;
  const sc = seed != null ? seed % W : 0, sr = seed != null ? (seed - sc) / W : 0;
  const dSeed = (i) => Math.hypot((i % W) - sc, Math.floor(i / W) - sr);
  // hlavní voda: blízko semínka a velká (vzdálenost − √počet buněk), bez semínka největší
  let main = null, best = Infinity;
  for (const R of regions) {
    if (!R.water) continue;
    let d = 0;
    if (seed != null) { d = Infinity; for (const i of R.cells) d = Math.min(d, dSeed(i)); }
    const score = d - Math.sqrt(R.cells.length);
    if (score < best) { best = score; main = R; }
  }
  const zs = o.zs ?? (main ? modeLevel(main.cells.map((i) => z[i])) : o.p2);
  // Souvislost s hlavní vodou: priority-flood přes polygon, cena buňky = její výška (voda
  // při snímkování = hladina zs). lvl = nejnižší „sedlo“, přes které se k buňce od hlavní
  // vody dostane. Zarovná se voda a buňky do zs + tau dosažitelné pod zs + tau.
  // Nízký obnažený práh mezi částmi vody (Skalka: 0,34 m nad hladinou) se překročí: tau
  // je nejmenší sedlo, které připojí 90 % vody, nejméně tolW a nejvýš maxSill (1 m).
  const cost = (i) => (isWater(i) ? zs : z[i]);
  const lvl = new Float32Array(N).fill(Infinity), heap = new MinHeap(4096);
  // klíče haldy zaokrouhlené na float32 jako lvl (jinak by se buňka s klíčem nad uloženou
  // hodnotou při vyjmutí přeskočila – pevná hladina zs z volajícího float32 není)
  const src = (i) => { if (sel[i] && lvl[i] === Infinity) { lvl[i] = Math.max(zs, cost(i)); heap.push(lvl[i], i); } };
  if (seed == null || (o.zs != null && !main)) { for (let i = 0; i < N; i++) if (sel[i] && cost(i) <= zs + tolW) src(i); }
  else if (main) for (const i of main.cells) src(i);
  else { // prázdná nádrž: nejnižší buňky nejblíž semínku
    let b = -1, bd = Infinity;
    for (let i = 0; i < N; i++) if (sel[i] && z[i] <= zs + tolW && dSeed(i) < bd) { bd = dSeed(i); b = i; }
    if (b >= 0) src(b);
  }
  while (heap.size) {
    const i = heap.pop(), li = heap.lastKey;
    if (li > lvl[i]) continue;
    nb8(i, (j) => {
      if (!sel[j]) return;
      const q = Math.fround(Math.max(li, cost(j)));
      if (q < lvl[j]) { lvl[j] = q; heap.push(q, j); }
    });
  }
  const sad = [];
  for (let i = 0; i < N; i++) if (isWater(i)) sad.push(lvl[i] - zs);
  sad.sort((p, q) => p - q);
  const tau = Math.min(o.maxSill ?? 1, Math.max(tolW, sad.length ? sad[Math.floor(0.9 * (sad.length - 1))] : 0));
  const lev = new Uint8Array(N);
  for (let i = 0; i < N; i++) if (sel[i] && cost(i) <= zs + tau && lvl[i] <= zs + tau) lev[i] = 1;
  // ponechaný terén: zbytek polygonu (obnažené dno, břeh, oddělená voda); drobné ostrůvky
  // (< minCells, 4-okolí) uvnitř vody, které se nedotýkají břehu, jsou výkyvy → zarovnat
  const keep = new Uint8Array(N);
  for (let i = 0; i < N; i++) if (sel[i] && !lev[i]) keep[i] = 1;
  if (o.barrier) damRamp(z, keep, lev, o.barrier, W, o.res ?? 5);
  const seen = new Uint8Array(N);
  for (let s0 = 0; s0 < N; s0++) {
    if (!keep[s0] || seen[s0]) continue;
    const cells = [s0];
    let shore = false, wet = false;
    seen[s0] = 1;
    for (let k = 0; k < cells.length; k++) {
      const i = cells[k], c = i % W;
      for (const j of [c > 0 ? i - 1 : -1, c < W - 1 ? i + 1 : -1, i - W, i + W]) {
        if (j < 0 || j >= N) { shore = true; continue; }
        if (!sel[j]) shore = true;
        else if (lev[j]) wet = true;
        else if (keep[j] && !seen[j]) { seen[j] = 1; cells.push(j); }
      }
    }
    if (cells.length < minCells && !shore && wet) for (const i of cells) { keep[i] = 0; lev[i] = 1; }
  }
  const depth = new Float32Array(N);
  let n = 0, low = 0, high = 0, bed = 0, apart = 0, up = 0;
  const upZ = [];
  for (let i = 0; i < N; i++) {
    if (keep[i]) { bed++; if (isWater(i)) apart++; continue; }
    if (!lev[i]) continue;
    depth[i] = 1e-3; n++;
    if (z[i] < zs - tol) low++; else if (z[i] > zs + tol) high++;
    if (z[i] > zs + 0.5 && isWater(i)) { up++; upZ.push(z[i]); }
  }
  upZ.sort((a, b) => a - b);
  return { zs, depth, n, low, high, bed, keep, drawdown: true, empty: !main && o.zs == null, apart, tau,
    upper: up ? { n: up, level: upZ[upZ.length >> 1] } : null };
}

/**
 * Rampa u hráze při snížené hladině. Laser se od vody nevrací, a tak DMR spojí hladinu
 * s korunou mírným svahem (Kružberk: 7 m na 170 m). Změřený terén to není: přirozené dno
 * k hrázi klesá a návodní líc je strmý. Ponechané buňky, které k hrázi mírně stoupají a
 * souvisle sahají od vody až k ní, se proto vrátí vodě (keep → lev).
 */
function damRamp(z, keep, lev, barrier, W, res, { reach = 250, slope = 0.12, minCells = 20 } = {}) {
  const N = z.length, H = N / W, far = reach / res;
  const dist = (i, j) => Math.hypot(i % W - j % W, Math.floor(i / W) - Math.floor(j / W));
  const nb8 = (i, f) => {
    const c = i % W, r = (i - c) / W;
    for (let rr = Math.max(0, r - 1); rr <= Math.min(H - 1, r + 1); rr++) for (let cc = Math.max(0, c - 1); cc <= Math.min(W - 1, c + 1); cc++) if (rr !== r || cc !== c) f(rr * W + cc);
  };
  // nejbližší buňka pásu hráze (šíření po 8-okolí)
  const dam = new Int32Array(N).fill(-1), q = [];
  for (let i = 0; i < N; i++) if (barrier[i]) { dam[i] = i; q.push(i); }
  for (let k = 0; k < q.length; k++) nb8(q[k], (j) => {
    const d = dist(j, dam[q[k]]);
    if (d <= far && (dam[j] < 0 || d < dist(j, dam[j]) - 1e-9)) { dam[j] = dam[q[k]]; q.push(j); }
  });
  // mírný svah (na 4 buňkách) vzhůru k hrázi, nejvýš 45° od přímého směru
  const ramp = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const c = i % W, r = (i - c) / W;
    if (!keep[i] || dam[i] < 0 || c < 2 || r < 2 || c >= W - 2 || r >= H - 2) continue;
    const gx = (z[i + 2] - z[i - 2]) / (4 * res), gy = (z[i + 2 * W] - z[i - 2 * W]) / (4 * res), g = Math.hypot(gx, gy);
    const up = (gx * (dam[i] % W - c) + gy * (Math.floor(dam[i] / W) - r)) / (dist(i, dam[i]) || 1);
    if (g > 0 && g < slope && up > 0.7 * g) ramp[i] = 1;
  }
  for (let s0 = 0; s0 < N; s0++) {
    if (!ramp[s0]) continue;
    const cells = [s0];
    let water = false, atDam = false, lo = Infinity, hi = -Infinity;
    ramp[s0] = 0;
    for (let k = 0; k < cells.length; k++) {
      const i = cells[k];
      lo = Math.min(lo, z[i]); hi = Math.max(hi, z[i]);
      if (dist(i, dam[i]) <= 3) atDam = true;
      nb8(i, (j) => { if (lev[j]) water = true; if (ramp[j]) { ramp[j] = 0; cells.push(j); } });
    }
    if (water && atDam && cells.length >= minCells && hi - lo > 1) for (const i of cells) { keep[i] = 0; lev[i] = 1; }
  }
}

/**
 * Obnažené dno: souvislé oblasti (4-okolí) buněk víc než tol nad hladinou, jejichž výška
 * stoupá se vzdáleností od vody. Vrací masku buněk, které se nezarovnají, nebo null.
 */
export function exposedBed(z, sel, W, zs, tol = 1, o = {}) {
  const N = z.length, H = N / W;
  const hi = (i) => sel[i] && z[i] > zs + tol;
  // vzdálenost od vody (buňky polygonu do tol nad hladinou), BFS po buňkách
  const dist = new Float32Array(N).fill(Infinity), q = new Int32Array(N);
  let qh = 0, qt = 0;
  for (let i = 0; i < N; i++) if (sel[i] && !(z[i] > zs + tol)) { dist[i] = 0; q[qt++] = i; }
  if (!qt) return null;
  while (qh < qt) {
    const i = q[qh++], c = i % W;
    const nb = [c > 0 ? i - 1 : -1, c < W - 1 ? i + 1 : -1, i - W, i + W];
    for (const j of nb) if (j >= 0 && j < N && sel[j] && dist[j] === Infinity) { dist[j] = dist[i] + 1; q[qt++] = j; }
  }
  const out = new Uint8Array(N), comp = new Int32Array(N).fill(-1);
  let any = false;
  for (let s0 = 0; s0 < N; s0++) {
    if (!hi(s0) || comp[s0] >= 0) continue;
    const cells = [s0]; comp[s0] = s0;
    for (let k = 0; k < cells.length; k++) {
      const i = cells[k], c = i % W;
      for (const j of [c > 0 ? i - 1 : -1, c < W - 1 ? i + 1 : -1, i - W, i + W]) if (j >= 0 && j < N && comp[j] < 0 && hi(j)) { comp[j] = s0; cells.push(j); }
    }
    if (cells.length < 20) continue; // jednotlivé výkyvy šumu
    // oblast se semínkem nádrže (u hráze) není obnažené dno
    if (o.seed != null && cells.includes(o.seed)) continue;
    // korelace výšky se vzdáleností od vody
    let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
    for (const i of cells) {
      const x = dist[i], y = z[i];
      if (!isFinite(x) || !isFinite(y)) continue;
      n++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
    }
    if (n < 20) continue;
    const vx = sxx - sx * sx / n, vy = syy - sy * sy / n, cxy = sxy - sx * sy / n;
    const r = vx > 0 && vy > 0 ? cxy / Math.sqrt(vx * vy) : 0;
    const rise = vx > 0 ? (cxy / vx) * (Math.max(...cells.map((i) => (isFinite(dist[i]) ? dist[i] : 0))) - 1) : 0;
    if (r > 0.5 && rise > 1) { any = true; for (const i of cells) out[i] = 1; }
  }
  void H;
  return any ? out : null;
}
