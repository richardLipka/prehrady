// Orchestrace výpočtu nad dlaždicovým DMR: začne s malou oblastí kolem hráze a zvětšuje
// ji jen ve směru, kde zátopa narazila na okraj. Pokud by oblast přesáhla paměťový limit,
// zhrubne rozlišení (2 → 5 → 10 → 20 m). Do paměti se tak nikdy nenačítá celá ČR.

import { computeReservoir } from './reservoir.js';
import { t as tr, num, fail } from './i18n.js';

/**
 * @param {import('../data/demProvider.js').DemProvider} dem
 * @param {number[][]} damLine osa hráze v EPSG:5514
 * @param {object} opt parametry computeReservoir + :
 * @param {number} [opt.res=5] počáteční rozlišení [m]
 * @param {number} [opt.maxCells=16e6] limit buněk výpočetní oblasti
 * @param {number} [opt.initialBuffer] počáteční okraj kolem hráze [m]
 * @param {(msg:string)=>void} [opt.onStatus]
 */
export async function computeReservoirAuto(dem, damLine, opt = {}) {
  const maxCells = opt.maxCells ?? 16e6;
  let res = opt.res ?? 5;
  const xs = damLine.map((p) => p[0]), ys = damLine.map((p) => p[1]);
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const buf0 = opt.initialBuffer ?? Math.max(2000, 4 * span);
  let bbox = [Math.min(...xs) - buf0, Math.min(...ys) - buf0, Math.max(...xs) + buf0, Math.max(...ys) + buf0];
  // explicitní semínko (nejhlubší místo dna) může ležet daleko od hráze – musí být v oblasti
  if (opt.seedXY) {
    const [sx, sy] = opt.seedXY, b = 500;
    bbox = [Math.min(bbox[0], sx - b), Math.min(bbox[1], sy - b), Math.max(bbox[2], sx + b), Math.max(bbox[3], sy + b)];
  }
  const log = [];
  for (let iter = 0; iter < 12; iter++) {
    const cells = ((bbox[2] - bbox[0]) / res) * ((bbox[3] - bbox[1]) / res);
    if (cells > maxCells) {
      const next = { 2: 5, 5: 10, 10: 20, 20: 40 }[res];
      if (!next) break;
      res = next;
      log.push(tr(`oblast ${num(cells / 1e6, 1)} mil. buněk > limit, rozlišení → ${res} m`, `area ${num(cells / 1e6, 1)} M cells > limit, resolution → ${res} m`));
      continue;
    }
    const size = `${num((bbox[2] - bbox[0]) / 1000, 1)} × ${num((bbox[3] - bbox[1]) / 1000, 1)} km`;
    opt.onStatus?.(tr(`DMR ${res} m, oblast ${size}`, `DEM ${res} m, area ${size}`));
    const grid = await dem.getGrid(bbox, res, (d, t) => opt.onStatus?.(`${tr('stahuji DMR', 'downloading the DEM')} ${d}/${t}`));
    opt.onStatus?.(tr('počítám zátopu…', 'computing the flood…'));
    const r = computeReservoir(grid, damLine, opt);
    const e = r.edge.sides;
    // které okraje zátopa dosáhla pod maximální hladinou?
    const grow = { N: e.N <= r.maxLevel, S: e.S <= r.maxLevel, W: e.W <= r.maxLevel, E: e.E <= r.maxLevel };
    if (!grow.N && !grow.S && !grow.W && !grow.E) {
      r.log = log; r.complete = true;
      return r;
    }
    // okraj dat (NaN – zahraničí) nelze zvětšením vyřešit
    const w = bbox[2] - bbox[0], h = bbox[3] - bbox[1];
    const before = bbox.join();
    if (grow.W) bbox[0] -= w; if (grow.E) bbox[2] += w;
    if (grow.S) bbox[1] -= h; if (grow.N) bbox[3] += h;
    // nepouštět se za hranice dat ČR (extent DMR)
    bbox = [Math.max(bbox[0], -905000), Math.max(bbox[1], -1228000), Math.min(bbox[2], -431000), Math.min(bbox[3], -935000)];
    const hit = Object.keys(grow).filter((k) => grow[k]).join(',');
    log.push(tr(`zátopa narazila na okraj (${hit}) → zvětšuji oblast`, `the flood reached the edge (${hit}) → enlarging the area`));
    if (bbox.join() === before || iter === 11) {
      r.log = log; r.complete = false;
      return r;
    }
  }
  throw fail(() => tr('Nádrž je příliš velká pro zvolený paměťový limit.', 'The reservoir is too large for the chosen memory limit.'));
}
