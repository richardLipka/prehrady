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

/**
 * @param {Float32Array} z DMR
 * @param {Uint8Array} inside 1 = buňka v polygonu vodní plochy
 * @param {object} [o]
 * @param {number} [o.tol=1] meze pro hlášení buněk výrazně pod / nad hladinou [m]
 * @param {Uint8Array} [o.barrier] 1 = buňka se nezarovná ani se přes ni nešíří (těleso hráze)
 * @param {number} [o.seed] index buňky v nádrži; zarovná se jen souvislá část polygonu
 * @param {number} [o.zs] pevná hladina (jinak medián DMR ve vybraných buňkách)
 * @returns {{ zs:number, spread:number, depth:Float32Array, n:number, low:number, high:number }}
 *   depth > 0: buňka se nastaví přesně na zs − depth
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
  const zs = o.zs ?? q(0.5), spread = q(0.95) - q(0.05);
  const bed = W && o.keepBed !== false ? exposedBed(z, sel, W, zs, tol, { barrier: o.barrier, seed: o.seed }) : null;
  let n = 0, low = 0, high = 0, kept = 0;
  for (let i = 0; i < N; i++) {
    if (!sel[i]) continue;
    if (bed && bed[i]) { kept++; continue; }
    depth[i] = 1e-3; n++;
    if (z[i] < zs - tol) low++; else if (z[i] > zs + tol) high++;
  }
  return { zs, spread, depth, n, low, high, bed: kept };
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
