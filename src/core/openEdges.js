// Volné okraje 2D modelu: kudy voda opouští oblast výpočtu a s jakým sklonem odtéká dál.
//
// Mez výpočtu nesmí vodu zadržet jako hráz. Voda přes ni odtéká rovnoměrným prouděním se
// sklonem, jaký má údolí před mezí; pevný malý sklon ji v prudkém údolí vzdouval (Šance,
// 4 km pod hrází: o 2,3 m). Hladinu těsně u meze ale určuje i údolí za ní, proto model počítá
// ještě kus za zvolený dosah a voda zmizí až tam (setupDamBreak).
//
// Buňky bez výšek leží za státní hranicí. Kudy tam vede údolí, tudy voda odtéká také. Kde řeka
// teče podél hranice (Dyje pod Vranovem), chybí jen protější svah a hranice zůstává zavřená.

import { MinHeap } from './heap.js';

/** Výška buňky bez dat v řešiči. */
export const NO_DATA = 1e6;
/** Nejmenší sklon, s nímž voda odtéká (rovina, hladina jiné nádrže). */
const SLOPE_MIN = 1e-3;
/** Délka údolí před okrajem, ze které se bere sklon [m]. */
const REACH = 400;
/**
 * Údolí vede přes státní hranici ven, když by se za ní – zavřenou – nadrželo víc než tolik
 * metrů vody. Fláje a Přísečnice přes 100 m, Landštejn a Osika přes 20 m, Vranov do 3,3 m.
 */
const POND = 5;

/** Hladina, při které by voda z buňky přetekla až na kraj sítě, kdyby byla hranice dat stěnou. */
function pondLevels(z, W, H) {
  const F = new Float32Array(W * H).fill(Infinity), heap = new MinHeap(4096);
  const put = (i, L) => { if (z[i] < NO_DATA && F[i] === Infinity) { F[i] = Math.max(L, z[i]); heap.push(F[i], i); } };
  for (let c = 0; c < W; c++) { put(c, -Infinity); put((H - 1) * W + c, -Infinity); }
  for (let r = 0; r < H; r++) { put(r * W, -Infinity); put(r * W + W - 1, -Infinity); }
  while (heap.size) {
    const i = heap.pop(), c = i % W;
    if (c > 0) put(i - 1, F[i]);
    if (c < W - 1) put(i + 1, F[i]);
    if (i >= W) put(i - W, F[i]);
    if (i < W * (H - 1)) put(i + W, F[i]);
  }
  return F;
}

/**
 * @param {Float32Array} z výšky (NO_DATA = bez dat)
 * @param {Float32Array} h počáteční hloubky – nádrž na státní hranici přes ni neodtéká
 * @returns {{x: object[], y: object[], border: number[]}} hrany sítě ve směru x a y, kterými voda
 *   odtéká: {face, cell, dir, slope} = index hrany, buňka před ní, směr odtoku (±1) a sklon;
 *   border = buňky u státní hranice, ze kterých voda odtéká přes ni
 */
export function openEdges(z, h, W, H, dx) {
  const D = Math.max(3, Math.round(REACH / dx)), x = [], y = [], border = new Set();
  let ponds = null; // počítá se, jen když v oblasti výšky chybí
  // nejnižší místo řady kolmé na směr odtoku (ex, ey)
  const low = (c, r, ex, ey) => {
    let m = Infinity;
    for (let k = -D; k <= D; k++) {
      const cc = c + ey * k, rr = r + ex * k;
      if (cc < 0 || rr < 0 || cc >= W || rr >= H) continue;
      const v = z[rr * W + cc];
      if (v < NO_DATA && v < m) m = v;
    }
    return m;
  };
  const add = (list, face, c, r, ex, ey) => {
    const S = (low(c - ex * D, r - ey * D, ex, ey) - low(c, r, ex, ey)) / (D * dx);
    list.push({ face, cell: r * W + c, dir: ex + ey, slope: S > SLOPE_MIN && S < Infinity ? S : SLOPE_MIN });
  };
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
    const i = r * W + c, f = r * (W + 1) + c;
    if (z[i] >= NO_DATA) continue;
    const leaves = (j) => {
      if (z[j] < NO_DATA || h[i] > 0) return false;
      ponds ??= pondLevels(z, W, H);
      if (!(ponds[i] - z[i] > POND)) return false;
      border.add(i);
      return true;
    };
    if (c === 0 || leaves(i - 1)) add(x, f, c, r, -1, 0);
    if (c === W - 1 || leaves(i + 1)) add(x, f + 1, c, r, 1, 0);
    if (r === 0 || leaves(i - W)) add(y, i, c, r, 0, -1);
    if (r === H - 1 || leaves(i + W)) add(y, i + W, c, r, 0, 1);
  }
  return { x, y, border: [...border] };
}
