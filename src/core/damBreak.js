// Sestavení 2D úlohy protržení hráze: nádrž (voda nad terénem do zvolené hladiny),
// těleso hráze vypálené do DMR a průlom snižující korunu na patu během doby tf.
// Voda z nádrže tak vytéká průlomem "fyzikálně" – hydrogram není třeba předepisovat.

import { InertialSolver } from './inertial.js';
import { rasterizePolyline, samplePolyline } from './rasterize.js';
import { froehlich2008, peakOutflowEstimates } from './breach.js';
import { atLevel } from './reservoir.js';
import { t as tr, locale } from './i18n.js';

/**
 * @param {import('../data/demProvider.js').DemProvider} dem
 * @param {object} reservoir výsledek computeReservoir
 * @param {object} o
 * @param {number} o.level hladina v nádrži v okamžiku porušení [m n. m.]
 * @param {number} [o.res=10] rozlišení 2D modelu [m]
 * @param {number} [o.downstreamKm=12] dosah oblasti od hráze [km]
 * @param {'overtopping'|'piping'|'instant'} [o.mode='overtopping'] instant = betonová hráz
 * @param {number} [o.manning=0.045]
 * @param {number} [o.widthFactor] násobek šířky průlomu (scénáře nejistoty)
 * @param {number} [o.timeFactor] násobek doby vzniku průlomu
 * @param {number} [o.maxCells=6e6]
 */
export async function setupDamBreak(dem, reservoir, o) {
  const level = o.level;
  let res = o.res ?? 10;
  const R = (o.downstreamKm ?? 12) * 1000;
  const rg = reservoir.grid;
  const [fx, fy] = reservoir.footXY;
  // obálka nádrže při hladině
  let bx0 = fx, by0 = fy, bx1 = fx, by1 = fy;
  for (const c of reservoir.order) {
    if (reservoir.levels[c] > level) break;
    const [x, y] = rg.center(c);
    if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y;
  }
  const bbox = [Math.min(bx0, fx - R) - 100, Math.min(by0, fy - R) - 100, Math.max(bx1, fx + R) + 100, Math.max(by1, fy + R) + 100];
  while (((bbox[2] - bbox[0]) / res) * ((bbox[3] - bbox[1]) / res) > (o.maxCells ?? 6e6)) res *= 2;
  o.onStatus?.(`${tr('DMR pro 2D model', 'DEM for the 2D model')}: ${res} m, ${((bbox[2] - bbox[0]) / 1000).toFixed(1)} × ${((bbox[3] - bbox[1]) / 1000).toFixed(1)} km`);
  const grid = await dem.getGrid(bbox, res, (d, t) => o.onStatus?.(`stahuji DMR ${d}/${t}`));
  const z = grid.data;
  const N = grid.width * grid.height;

  // počáteční hloubky: buňky, jejichž střed leží v zátopě nádrže
  const h = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const [x, y] = grid.center(i);
    const j = rg.indexOf(x, y);
    if (j >= 0 && reservoir.levels[j] <= level) h[i] = Math.max(0, level - z[i]);
  }
  // těleso hráze
  const crest = reservoir.crestLevel;
  const { cells } = rasterizePolyline(grid, o.damLine);
  const zTerrain = Float32Array.from(cells, (c) => z[c]);
  if (reservoir.existing) {
    // U existující hráze je v DMR pod osou samo těleso hráze – původní údolí neznáme.
    // Odhad: dno u paty (zFoot) a lineárně ke koruně na koncích osy (zavázání do svahů).
    const pr = samplePolyline(o.damLine, res / 2);
    const Ltot = pr[pr.length - 1].s;
    let sF = 0, dF = Infinity;
    for (const p of pr) { const d = Math.hypot(p.x - fx, p.y - fy); if (d < dF) { dF = d; sF = p.s; } }
    cells.forEach((c, k) => {
      const [x, y] = grid.center(c);
      let s = 0, d0 = Infinity;
      for (const p of pr) { const d = Math.hypot(p.x - x, p.y - y); if (d < d0) { d0 = d; s = p.s; } }
      const half = s < sF ? sF : Ltot - sF;
      const zg = reservoir.zFoot + (crest - reservoir.zFoot) * Math.min(1, Math.abs(s - sF) / (half || 1));
      zTerrain[k] = Math.min(zTerrain[k], zg);
    });
  }
  for (const c of cells) { z[c] = Math.max(z[c], crest); h[c] = 0; }

  // parametry průlomu
  const Vw = atLevel(reservoir.curve, level).volume;
  const hb = level - reservoir.zFoot;
  const mode = o.mode ?? 'overtopping';
  let breach;
  if (mode === 'instant') {
    breach = { bottomWidth: Infinity, sideSlope: 1e-6, failureTime: 60, avgWidth: reservoir.dam.crestLength };
  } else {
    breach = froehlich2008({ volume: Vw, height: hb, mode });
  }
  // scénáře nejistoty: násobky šířky průlomu a doby jeho vzniku (Wahl 2004)
  if (o.widthFactor && isFinite(breach.bottomWidth)) {
    breach = { ...breach, bottomWidth: breach.bottomWidth * o.widthFactor, avgWidth: breach.avgWidth * o.widthFactor };
  }
  if (o.timeFactor) breach = { ...breach, failureTime: breach.failureTime * o.timeFactor };
  const zEnd = cells.map((c, k) => {
    const [x, y] = grid.center(c);
    const s = Math.hypot(x - fx, y - fy);
    const zb = reservoir.zFoot + Math.max(0, s - breach.bottomWidth / 2) / breach.sideSlope;
    return Math.max(zTerrain[k], Math.min(crest, zb));
  });
  const bc = [], bz = [];
  cells.forEach((c, k) => { if (zEnd[k] < crest - 1e-3) { bc.push(c); bz.push(zEnd[k]); } });

  const solver = new InertialSolver({ z, width: grid.width, height: grid.height, dx: res, h, manning: o.manning ?? 0.045, boundary: 'open' });
  solver.addBreach({ cells: Int32Array.from(bc), zEnd: Float32Array.from(bz), tf: breach.failureTime });
  return {
    solver, grid, breach, Vw, hb,
    peakEstimates: peakOutflowEstimates(Vw, hb),
    initialVolume: solver.totalVolume(),
  };
}
