// Volba výšky nové hráze: co přinese nižší nebo vyšší hráz v téže ose.
// Stačí jedna zátopa pro nejvyšší hráz, která se do údolí vejde. Její čára ploch a objemů platí
// i pro všechny nižší koruny a těleso hráze (damBody.js) se spočte z terénu pod osou.

import { atLevel, damGeometry } from './reservoir.js';
import { archAxis } from './damBody.js';
import { fillPolygon, stationing } from './rasterize.js';

/** Nejvyšší koruna, při které osa na obou stranách ještě sahá do svahu [m n. m.]. */
export function tiedCrest(prof) {
  let foot = -1;
  prof.forEach((p, i) => { if (Number.isFinite(p.z) && !(foot >= 0 && prof[foot].z <= p.z)) foot = i; });
  if (foot < 0) return NaN;
  const top = (part) => part.reduce((m, p) => (p.z > m ? p.z : m), -Infinity);
  return Math.min(top(prof.slice(0, foot + 1)), top(prof.slice(foot)));
}

/** Voda mezi nakreslenou osou `line` a klenbou `axis` vyklenutou do nádrže: tu klenba nezadrží. */
function behindArch({ grid, line }, axis, level) {
  if (axis === line) return { area: 0, volume: 0 };
  const { at } = stationing(line), arc = axis.filter((p) => !line.includes(p));
  const [a, b] = [at(...arc[0]), at(...arc.at(-1))];
  const ring = [...arc, ...line.filter((p) => at(...p) > a && at(...p) < b).reverse()];
  let n = 0, depth = 0;
  fillPolygon(grid, [[...ring, ring[0]]], (i) => { const d = level - grid.data[i]; if (d > 0) { n++; depth += d; } });
  return { area: n * grid.cellArea, volume: depth * grid.cellArea };
}

/**
 * Hráz výšky h a nádrž za ní.
 * @param {object} s podklady: curve (čára H–A–V k nakreslené ose), prof (terén pod osou), line (osa),
 *   side (strana nádrže), grid (terén u hráze), type (typ hráze), zFoot (pata pod
 *   nakreslenou osou, od ní se výška měří i u klenby)
 * @param {number} h výška nad patou [m]
 * @param {number} freeboard převýšení koruny nad hladinou [m]
 * @returns {{h, crest, level, area, volume, dam, mass, base, crestLength, ratio}|null} objem nádrže
 *   `volume` a hráze `dam` [m³], ratio = m³ vody na m³ hráze
 */
export function heightOption(s, h, freeboard) {
  const crest = s.zFoot + h, level = crest - freeboard;
  const axis = s.type === 'arch' ? archAxis(s.line, s.prof, crest, s.side) : s.line;
  const { body, crestLength } = damGeometry(s.grid, axis, crest, s.type);
  if (!body) return null;
  const at = atLevel(s.curve, level), cut = behindArch(s, axis, level);
  const volume = Math.max(0, at.volume - cut.volume);
  return { h, crest, level, area: Math.max(0, at.area - cut.area), volume, dam: body.volume, mass: body.mass, base: body.base, crestLength, ratio: volume / body.volume };
}

/** Hráze po stejném kroku od nejnižší s vodou až po nejvyšší možnou `top` [m]. */
export function heightOptions(s, top, freeboard) {
  const step = top > 60 ? 2 : top > 20 ? 1 : 0.5, from = Math.max(2, Math.ceil((freeboard + 0.5) / step) * step), out = [];
  for (let h = from; h < top - 0.01; h += step) out.push(h);
  if (top >= from) out.push(top);
  return out.map((h) => heightOption(s, h, freeboard)).filter(Boolean);
}
