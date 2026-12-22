// Kde hráz přetíná údolí: místo, kudy hrází prochází původní koryto. Nádrž je tam u hráze
// nejhlubší a tam se hráz prolomí až na dno údolí. Pod hladinou DMR koryto nezná, na vzdušní
// straně ano, proto se hledá úsek osy, pod nímž leží nejníž odvodněný terén.

import { MinHeap } from './heap.js';
import { rasterizePolyline } from './rasterize.js';

/** Šířka koruny [m] – v datech není, odhad pro dosah tělesa hráze od osy. */
export const CREST_WIDTH = 10;
/** Nejpozvolnější líc sypané hráze 1:3: těleso sahá od koruny nejvýš 3× svou výšku. */
export const FACE_SLOPE = 3;
/** Síť, na které se údolí hledá [m]: rozhodovat má údolí, ne úzká strouha u paty hráze. */
export const VALLEY_RES = 20;

/**
 * Odvodnění terénu: od okrajů sítě se po hranách buněk šíří voda vzhůru, takže každá buňka
 * dostane kótu nejnižšího prahu na cestě ven. Prohlubeň má kótu svého okraje.
 * @param {ArrayLike<number>} z výšky (NaN = bez dat, neprůchozí)
 * @param {(i:number, level:number)=>(boolean|void)} visit volá se v pořadí rostoucí kóty; false = konec
 * @param {(i:number)=>boolean} [blocked] neprůchozí buňky
 */
export function drainage(z, W, H, visit, blocked = () => false) {
  const seen = new Uint8Array(W * H), heap = new MinHeap(4096);
  const push = (i, level) => {
    if (seen[i] || !isFinite(z[i]) || blocked(i)) return;
    seen[i] = 1; heap.push(Math.max(level, z[i]), i);
  };
  for (let c = 0; c < W; c++) { push(c, -Infinity); push((H - 1) * W + c, -Infinity); }
  for (let r = 0; r < H; r++) { push(r * W, -Infinity); push(r * W + W - 1, -Infinity); }
  while (heap.size) {
    const i = heap.pop(), level = heap.lastKey, c = i % W, r = (i - c) / W;
    if (visit(i, level) === false) return;
    if (c > 0) push(i - 1, level);
    if (c < W - 1) push(i + 1, level);
    if (r > 0) push(i - W, level);
    if (r < H - 1) push(i + W, level);
  }
}

/**
 * Z osy se po normálách na obě strany vedou paprsky dlouhé `reach`. Kde jeden narazí na nádrž,
 * patří buňky na opačné straně do pásu pod hrází. Ta z nich, která se odvodňuje nejníž (nádrží
 * ani osou voda neprojde), leží v údolí, kterým by nádrž odtekla. Jáma bez odtoku tak údolí
 * nepředstírá.
 * V plochém dně (do `tol` nad nejnižší kótou) rozhoduje blízkost ke staničení `near`, pak k ose.
 * @param {import('./grid.js').Grid} grid DMR kolem hráze
 * @param {number[][]} line osa hráze
 * @param {Uint8Array} wet 1 = voda nádrže
 * @param {{reach:number, near:number, tol:number}} o
 * @returns {{s:number, d:number, level:number, low:number, xy:number[]}|null} staničení na ose,
 *   vzdálenost buňky pod hrází od osy, kóta jejího odvodnění, nejnižší kóta v pásu a střed buňky;
 *   null: vodu má nádrž po obou stranách osy, nebo na žádné
 */
export function valleyCrossing(grid, line, wet, { reach, near, tol }) {
  const step = grid.res / 2;
  const axis = new Set(rasterizePolyline(grid, line).cells), zone = new Map();
  let s0 = 0;
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = line[i - 1], [bx, by] = line[i], L = Math.hypot(bx - ax, by - ay);
    if (!(L > 0)) continue;
    const nx = -(by - ay) / L, ny = (bx - ax) / L, n = Math.ceil(L / step);
    for (let k = 0; k <= n; k++) {
      const px = ax + (k / n) * (bx - ax), py = ay + (k / n) * (by - ay), dry = [[], []];
      const hit = [1, -1].map((sg, q) => {
        for (let d = step; d <= reach; d += step) {
          const j = grid.indexOf(px + sg * nx * d, py + sg * ny * d);
          if (j < 0) return false;
          if (wet[j]) return true;
          if (!axis.has(j)) dry[q].push([j, d]);
        }
        return false;
      });
      if (hit[0] === hit[1]) continue;
      for (const [j, d] of dry[hit[0] ? 1 : 0]) if (!(zone.get(j)?.d <= d)) zone.set(j, { s: s0 + (k / n) * L, d });
    }
    s0 += L;
  }
  if (!zone.size) return null;
  let best = null, low = Infinity;
  drainage(grid.data, grid.width, grid.height, (j, level) => {
    if (level > low + tol) return false;
    const q = zone.get(j);
    if (!q) return true;
    low = Math.min(low, level);
    const e = best ? Math.abs(q.s - near) - Math.abs(best.s - near) : -1;
    if (e < -1e-6 || (e <= 1e-6 && q.d < best.d)) best = { ...q, level, xy: grid.center(j) };
    return true;
  }, (j) => wet[j] > 0 || axis.has(j));
  return best && { ...best, low };
}
