// Validace výpočtu zátopy na existujících nádržích (DIBAVOD A05 – oficiální kóty, plochy, objemy).
//
// DMR z leteckého laserového skenování neproniká vodou: hladina existující nádrže je v DMR
// plochá (na kótě v době snímkování). Proto porovnáváme to, co DMR zachytit umí:
//   * zatopenou plochu při kótě zásobního prostoru a při kótě ovladatelného retenčního prostoru,
//   * objem MEZI těmito kótami (ten leží nad hladinou v době skenování).
// Osa hráze se bere z vrstvy ZABAGED "Přehradní hráz, jez" v okolí souřadnic nádrže.
//
// Použití: node tools/validate-reservoirs.mjs [počet] [název]

import { readFile } from 'node:fs/promises';
import { DemProvider } from '../src/data/demProvider.js';
import { queryLayer } from '../src/data/cuzkVector.js';
import { computeReservoirAuto } from '../src/core/autoReservoir.js';
import { atLevel } from '../src/core/reservoir.js';
import { cachedFetchBytes } from './nodeFetch.mjs';

const limit = Number(process.argv[2] ?? 8);
const nameFilter = process.argv[3];
const nadrze = JSON.parse(await readFile(new URL('../public/data/nadrze.json', import.meta.url), 'utf-8'));
const dem = new DemProvider({ fetchBytes: cachedFetchBytes, maxTilesInMemory: 64 });

const cand = nadrze.filter((n) => nameFilter ? n.nazev.includes(nameFilter) :
  n.kota_zas && n.kota_ovl && n.kota_ovl - n.kota_zas >= 0.5 && (n.obj_ovl ?? (n.obj_celk - n.obj_stal - n.obj_zas)) > 0 && n.pl_zas > 5 && n.pl_ovl > n.pl_zas && n.pl_ovl < 600)
  .slice(0, limit);

function longestLine(fc, x, y) {
  let best = null, bestD = Infinity;
  for (const f of fc.features) {
    const parts = f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [f.geometry.coordinates];
    for (const p of parts) {
      let d = Infinity, L = 0;
      for (let i = 0; i < p.length; i++) {
        d = Math.min(d, Math.hypot(p[i][0] - x, p[i][1] - y));
        if (i) L += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
      }
      // preferuj blízké a dlouhé linie (hráz, ne jez pod ní)
      const score = d - 2 * L;
      if (L > 40 && score < bestD) { bestD = score; best = { line: p, props: f.properties, L, d }; }
    }
  }
  return best;
}

const pct = (a, b) => (b ? ((a - b) / b * 100).toFixed(1).padStart(6) + ' %' : '   n/a');
console.log('nádrž                    | A(zás) DMR / ofic. [ha]   | A(ovl) DMR / ofic. [ha]   | ΔV DMR / ofic. [mil. m³] | čas');
for (const n of cand) {
  try {
    const fc = await queryLayer('hraz', [n.x - 1200, n.y - 1200, n.x + 1200, n.y + 1200]);
    const dam = longestLine(fc, n.x, n.y);
    if (!dam) { console.log(n.nazev.padEnd(24), '| hráz v ZABAGED nenalezena'); continue; }
    // prodloužit osu o 30 m na obě strany, aby byla jistě zavázaná do svahů
    const p = dam.line, a = p[0], b = p[1], y = p[p.length - 1], z = p[p.length - 2];
    const ext = (u, v) => { const L = Math.hypot(u[0] - v[0], u[1] - v[1]); return [u[0] + (u[0] - v[0]) / L * 30, u[1] + (u[1] - v[1]) / L * 30]; };
    const line = [ext(a, b), ...p, ext(y, z)];
    // U existující nádrže je v DMR hladina (z doby skenování) a osa hráze vede po koruně,
    // takže "pata" ani automatická volba strany nedávají smysl: semínko dáme na hladinu
    // – na tu stranu osy, kde je terén ~ na kótě zásobního prostoru.
    const m = p[Math.floor(p.length / 2)], m2 = p[Math.floor(p.length / 2) - 1] ?? p[1];
    const L = Math.hypot(m[0] - m2[0], m[1] - m2[1]);
    const nrm = [-(m[1] - m2[1]) / L, (m[0] - m2[0]) / L];
    const probe = await dem.getGrid([m[0] - 200, m[1] - 200, m[0] + 200, m[1] + 200], 5);
    let seedXY = null, best = Infinity;
    for (const s of [1, -1]) for (const d of [40, 70, 100]) {
      const q = [m[0] + s * nrm[0] * d, m[1] + s * nrm[1] * d];
      const zq = probe.sample(...q);
      if (Math.abs(zq - n.kota_zas) < best) { best = Math.abs(zq - n.kota_zas); seedXY = q; }
    }
    const zs = probe.sample(...seedXY);
    const t0 = Date.now();
    const r = await computeReservoirAuto(dem, line, { res: 5, crestLevel: n.kota_ovl + 0.3, seedXY, spillBelow: zs - 3 });
    const Az = atLevel(r.curve, n.kota_zas), Ao = atLevel(r.curve, n.kota_ovl);
    const dV = (Ao.volume - Az.volume) / 1e6;
    const dVof = n.obj_ovl ?? (n.obj_celk - n.obj_stal - n.obj_zas);
    console.log(
      n.nazev.slice(0, 24).padEnd(24), '|',
      `${(Az.area / 1e4).toFixed(1).padStart(7)} / ${String(n.pl_zas).padStart(6)} ${pct(Az.area / 1e4, n.pl_zas)} |`,
      `${(Ao.area / 1e4).toFixed(1).padStart(7)} / ${String(n.pl_ovl).padStart(6)} ${pct(Ao.area / 1e4, n.pl_ovl)} |`,
      `${dV.toFixed(3).padStart(6)} / ${dVof?.toFixed(3).padStart(6)} ${pct(dV, dVof)} |`,
      `${((Date.now() - t0) / 1000).toFixed(1)} s`,
      r.spill ? `PŘELIV ${r.spill.level.toFixed(1)}` : '', r.complete ? '' : 'NEÚPLNÉ',
      `hladina v DMR ${r.zSeed.toFixed(1)} (zás. ${n.kota_zas}, ovl. ${n.kota_ovl})`,
    );
  } catch (e) {
    console.log(n.nazev.padEnd(24), '| chyba:', e.message);
  }
}
