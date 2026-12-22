// Síla toku: barva a šířka čáry podle průměrného průtoku Qa, stejně na mapě, ve 3D i ve stromu přítoků.
import { num } from '../core/i18n.js';

/** Třídy: Qa od [m³/s], barva (jeden odstín od světlé po tmavou), šířka čáry [px]. */
export const STRENGTH = [
  [0, '#85bfe6', 0.8], [0.01, '#64a9da', 1.2], [0.05, '#4593cc', 1.8], [0.2, '#2e7dbb', 2.6],
  [1, '#1c67a6', 3.8], [5, '#10508a', 5.2], [20, '#093a69', 7], [100, '#052544', 9],
];
export const strengthClass = (q) => { let k = STRENGTH.length - 1; while (k > 0 && !(q >= STRENGTH[k][0])) k--; return k; };
export const strengthColor = (q) => STRENGTH[strengthClass(q)][1];
/** Rozsah průtoků třídy, např. „0,2–1 m³/s“. */
export function strengthRange(k) {
  const f = (v) => num(v, v < 0.1 ? 2 : v < 1 ? 1 : 0), from = STRENGTH[k][0], to = STRENGTH[k + 1]?.[0];
  return `${to == null ? `≥ ${f(from)}` : k ? `${f(from)}–${f(to)}` : `< ${f(to)}`} m³/s`;
}

/** Úseky po skupinách se stejným tokem a třídou síly, slabé první (silné se kreslí nahoru). */
export function groupByStrength(net, geoms, minClass = 0) {
  const out = new Map();
  for (const [i, pts] of geoms) {
    const k = strengthClass(net.upQ[i]);
    if (k < minClass) continue;
    const key = net.tok[i] * STRENGTH.length + k;
    let g = out.get(key);
    if (!g) out.set(key, (g = { tok: net.tok[i], k, segs: [], lines: [] }));
    g.segs.push(i); g.lines.push(pts);
  }
  return [...out.values()].sort((a, b) => a.k - b.k);
}
