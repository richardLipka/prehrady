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
  let n = 0, low = 0, high = 0;
  for (let i = 0; i < N; i++) {
    if (!sel[i]) continue;
    depth[i] = 1e-3; n++;
    if (z[i] < zs - tol) low++; else if (z[i] > zs + tol) high++;
  }
  return { zs, spread, depth, n, low, high };
}
