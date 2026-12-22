// Analýza hypotetické přehrady z příkazové řádky (stejné jádro jako webová aplikace).
//
//   node tools/analyze.mjs --obec "Nové Heřminovy" --tok Opava --vyska 25 [--pulka 500]
//        [--typ val|zed|klenba] [--lon 17.55 --lat 49.98] [--posun 0] [--res 5] [--protrzeni] [--hodin 3]
//
// Typ hráze: sypaný val (výchozí), přímá betonová zeď, betonová klenba.
// Hráz se umístí kolmo na tok (ZABAGED) v bodě toku nejbližším zadanému bodu
// (jinak středu obce), --posun posune profil po toku [m] (+ po směru digitalizace).

import { readFile } from 'node:fs/promises';
import { DemProvider } from '../src/data/demProvider.js';
import { queryLayer } from '../src/data/cuzkVector.js';
import { computeReservoirAuto } from '../src/core/autoReservoir.js';
import { atLevel, depthAt } from '../src/core/reservoir.js';
import { toJtsk, toWgs } from '../src/core/crs.js';
import { floodedBuildings, estimatePeople, areaByMunicipality, summarizeBuildings } from '../src/core/impacts.js';
import { buildingUse } from '../src/core/codeLists.js';
import { setDataLoader, loadStations, loadClimate, watershedAt, siteArea, isLocalStream, loadDaily } from '../src/data/hydro.js';
import { loadNet, geomsInBBox, geomsOf, setRiverLoader } from '../src/data/riverData.js';
import { findDamSegment, nearestSegment, upstreamOf, downstreamOf, stationsOn } from '../src/core/riverNet.js';
import { usableStations, streamCharacteristics, transferCharacteristics, MAX_AREA_RATIO, mzp, waterBalance, fillingStatistics } from '../src/core/inflow.js';
import { climateAt } from '../src/core/climate.js';
import { setupDamBreak } from '../src/core/damBreak.js';
import { cachedFetchBytes } from './nodeFetch.mjs';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, arr) => {
  if (a.startsWith('--')) acc.push([a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true]);
  return acc;
}, []));
const H = Number(args.vyska ?? 20), half = Number(args.pulka ?? 600), res = Number(args.res ?? 5);
const damType = { val: 'fill', zed: 'gravity', klenba: 'arch' }[args.typ ?? 'val'];
if (!damType) throw new Error('--typ: val, zed nebo klenba');

setDataLoader(async (url) => JSON.parse(await readFile(new URL('../public' + url, import.meta.url), 'utf-8')));
setRiverLoader(async (url, kind) => { const b = await readFile(new URL('../public' + url, import.meta.url)); return kind === 'bin' ? b.buffer.slice(b.byteOffset, b.byteOffset + b.length) : JSON.parse(b); });
const dem = new DemProvider({ fetchBytes: cachedFetchBytes, maxTilesInMemory: 96 });
const fmt = (v, d = 0) => v.toLocaleString('cs-CZ', { maximumFractionDigits: d, minimumFractionDigits: d });

// 1) poloha
let ref;
if (args.lon) ref = toJtsk(Number(args.lon), Number(args.lat));
else {
  const ob = await queryLayer('obec', [-905000, -1228000, -431000, -935000], { where: `nazev='${args.obec}'` });
  if (!ob.features.length) throw new Error('obec nenalezena');
  const ring = ob.features[0].geometry.coordinates[0];
  ref = [ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length];
}
const rivers = await queryLayer('vodniTok', [ref[0] - 4000, ref[1] - 4000, ref[0] + 4000, ref[1] + 4000], args.tok ? { where: `jmeno='${args.tok}'` } : {});
let best = null;
for (const f of rivers.features) {
  const parts = f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [f.geometry.coordinates];
  for (const p of parts) for (let i = 0; i < p.length - 1; i++) {
    const d = Math.hypot(p[i][0] - ref[0], p[i][1] - ref[1]);
    if (!best || d < best.d) best = { d, p, i };
  }
}
if (!best) throw new Error('tok nenalezen');
// posun po toku
let { p, i } = best, shift = Number(args.posun ?? 0);
let pt = p[i];
while (shift > 0 && i < p.length - 1) { const L = Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]); if (L > shift) { pt = [p[i][0] + (p[i + 1][0] - p[i][0]) * shift / L, p[i][1] + (p[i + 1][1] - p[i][1]) * shift / L]; break; } shift -= L; i++; pt = p[i]; }
const j = Math.min(i + 1, p.length - 1), k = j === i ? i - 1 : i;
const dir = [p[j][0] - p[k][0], p[j][1] - p[k][1]], dl = Math.hypot(...dir);
const nrm = [-dir[1] / dl, dir[0] / dl];
const damLine = [[pt[0] - nrm[0] * half, pt[1] - nrm[1] * half], [pt[0] + nrm[0] * half, pt[1] + nrm[1] * half]];
const [lon, lat] = toWgs(...pt);
console.log(`Osa hráze (lat,lon): ${JSON.stringify(damLine.map((q) => toWgs(...q).reverse().map((v) => +v.toFixed(6))))}`);
console.log(`Profil hráze: ${lat.toFixed(5)} N, ${lon.toFixed(5)} E (S-JTSK ${pt.map((v) => v.toFixed(0)).join(', ')}), tok ${args.tok ?? '?'}`);

// 2) zátopa
const t0 = Date.now();
const r = await computeReservoirAuto(dem, damLine, { damType, res, damHeight: H, onStatus: (s) => process.stderr.write(`\r  ${s}`.padEnd(70)) });
process.stderr.write('\n');
const level = Math.min(r.crestLevel - 1.5, r.maxLevel); // hladina 1,5 m pod korunou (bezpečnostní převýšení)
const at = atLevel(r.curve, level);
console.log(`\nPata hráze ${fmt(r.zFoot, 1)} m n. m., koruna ${fmt(r.crestLevel, 1)}, provozní hladina ${fmt(level, 1)}`);
console.log(`Hráz: délka v koruně ${fmt(r.dam.crestLength)} m, max. výška ${fmt(r.dam.maxHeight, 1)} m, zavázání L/P: ${r.dam.leftTied ? 'ano' : 'NE'}/${r.dam.rightTied ? 'ano' : 'NE'}`);
const b = r.dam.body;
console.log(`Těleso: tloušťka v koruně ${fmt(b.section.crest, 1)} m, u paty ${fmt(b.base, 1)} m, objem ~${fmt(b.volume / 1e3, 1)} tis. m³, hmotnost ~${fmt(b.mass / 1e3, 1)} tis. t${b.wide ? ' (údolí je na klenbu široké)' : ''}`);
if (r.spill) console.log(`! Přeliv / obtékání při hladině ${fmt(r.spill.level, 2)} m n. m. u bodu ${toWgs(...r.spill.xy).map((v) => v.toFixed(5)).reverse().join(' N, ')} E`);
console.log(`Nádrž: plocha ${fmt(at.area / 1e4, 1)} ha, objem ${fmt(at.volume / 1e6, 2)} mil. m³ (výpočet ${((Date.now() - t0) / 1000).toFixed(1)} s, DMR ${r.grid.res} m, ${fmt(r.grid.width * r.grid.height / 1e6, 1)} M buněk${r.complete ? '' : ', NEÚPLNÉ'})`);
console.log('\nČára zatopených ploch a objemů:\n  hladina [m n. m.]   plocha [ha]   objem [mil. m³]');
const stepH = Math.max(1, Math.round(H / 10));
for (let q = 0; q < r.curve.h.length; q++) {
  const hh = r.curve.h[q];
  if (Math.abs((hh - r.curve.h[0]) % stepH) < 1e-6 || q === r.curve.h.length - 1)
    console.log(`  ${fmt(hh, 2).padStart(10)}   ${fmt(r.curve.area[q] / 1e4, 1).padStart(12)}   ${fmt(r.curve.volume[q] / 1e6, 3).padStart(14)}`);
}

// 3) dopady zátopy
const d = depthAt(r, level);
const [cA, rA, cB, rB] = d.cellBBox;
const g = r.grid;
const fbbox = [g.xmin + cA * g.res, g.ymax - (rB + 1) * g.res, g.xmin + (cB + 1) * g.res, g.ymax - rA * g.res];
const [bud, obce] = await Promise.all([queryLayer('stavebniObjekt', fbbox), queryLayer('obec', fbbox)]);
const fl = floodedBuildings(bud, g, d.depth);
const ppl = estimatePeople(fl);
const sum = summarizeBuildings(fl);
console.log(`\nZatopené budovy (RÚIAN): ${fl.length}, z toho obytných bytů ${ppl.dwellings} → odhad ${ppl.people} obyvatel`);
for (const [kod, n] of Object.entries(sum.byUse).sort((a, b) => b[1] - a[1]).slice(0, 8)) console.log(`  ${String(n).padStart(5)} × ${kod ? buildingUse(kod) : 'neuvedeno'}`);
console.log('Zatopená plocha v obcích:');
for (const o of areaByMunicipality(obce, g, d.depth)) console.log(`  ${o.nazev.padEnd(28)} ${fmt(o.area / 1e4, 1).padStart(8)} ha`);

// 4) přítok a plnění
const ws = await watershedAt(...pt);
const A = siteArea(ws);
if (A) {
  console.log(`\nPovodí (ČHMÚ, ${ws.chp}, ${ws.tok}): plocha k profilu ~${fmt(A.est, 1)} km² (${fmt(A.min, 1)}–${fmt(A.max, 1)})`);
  const st = await loadStations();
  const net = await loadNet(), xs = r.damLine.map((p) => p[0]), ys = r.damLine.map((p) => p[1]);
  const ds = findDamSegment(net, await geomsInBBox([Math.min(...xs) - 500, Math.min(...ys) - 500, Math.max(...xs) + 500, Math.max(...ys) + 500]), r.damLine, r.footXY);
  const seg = ds?.seg ?? nearestSegment(net, r.footXY);
  if (ds && isLocalStream(ws, net.upArea[seg], net.tokName[net.tok[seg]])) { A.est = net.upArea[seg]; console.log(`Hráz leží na menším toku uvnitř povodí, platí jeho plocha ${fmt(A.est, 2)} km²`); }
  // stanice jen na toku nádrže: v jejím povodí nebo pod hrází
  const segs = ds ? [...upstreamOf(net, seg), ...downstreamOf(net, seg, net.upArea[seg] * MAX_AREA_RATIO)] : [];
  const onStream = stationsOn(net, st.map((s) => { const [x, y] = toJtsk(s.lon, s.lat); return { ...s, x, y }; }), segs, await geomsOf(net, segs));
  const s0 = usableStations(onStream, A.est)[0];
  const ch = s0 ? transferCharacteristics(s0, A.est) : streamCharacteristics(net.upQ[seg] / net.upArea[seg], A.est);
  const qmzp = mzp(ch.mdenni);
  console.log(s0 ? `Stanice na toku: ${s0.nazev} (${s0.tok}), A = ${fmt(s0.plocha, 1)} km², Qa = ${s0.qa} m³/s` : 'Tok neměří žádná vhodná stanice, Qa je součet odtoku toků nad hrází (vodní útvary ČHMÚ)');
  console.log(`Součet toků nad hrází: Qa ${fmt(net.upQ[seg] / net.upArea[seg] * A.est, 3)} m³/s`);
  console.log(`Qa v profilu: ${fmt(ch.qa, 3)} m³/s, MZP ≈ ${fmt(qmzp, 3)} m³/s`);
  const c = climateAt(await loadClimate(), { lon, lat, alt: level }), basin = A.est * 1e6;
  const b = waterBalance({ curve: r.curve, level, qa: ch.qa, release: qmzp, basin, rainMm: c.rainMm, evapMm: c.evapMm });
  console.log(`Srážky ${fmt(c.rainMm)} mm/rok, výpar z hladiny ${fmt(c.evapMm)} mm/rok; na plnění zbývá ${fmt(b.net * 1000, 1)} l/s`);
  console.log(b.fills ? `Doba plnění z průměru: ${fmt(b.days)} dní` : `V průměru se nenaplní; ustálí se na ${b.level == null ? 'dně' : `${fmt(b.level, 1)} m n. m.`}`);
  if (s0) try {
    const series = await loadDaily(s0.id);
    const areaOf = (V) => { const { h, volume, area } = r.curve; let q = 0; while (q < volume.length - 1 && volume[q] < V) q++; return area[q]; };
    const fs = fillingStatistics({ series, scale: ch.ratio, target: at.volume, areaOf, release: qmzp, rain: c.rain, evap: c.evap, basin });
    console.log(`Simulace plnění (denní řada ${series.start}+, ${fs.runs} startů po měsících): medián ${fs.median} dní, 90 % do ${fs.p90} dní, rozsah ${fs.min}–${fs.max} dní; nenaplněno: ${fs.runs - fs.filled}`);
  } catch (e) { console.log('Denní řada nedostupná:', e.message); }
}

// 5) protržení hráze
if (args.protrzeni) {
  const hours = Number(args.hodin ?? 3);
  const sb = await setupDamBreak(dem, r, { level, damLine: r.damLine, res: Number(args.res2d ?? 20), downstreamKm: Number(args.km ?? 12), onStatus: (s) => process.stderr.write(`\r  ${s}`.padEnd(70)) });
  process.stderr.write('\n');
  console.log(`\nProtržení (Froehlich 2008): šířka průlomu ~${fmt(sb.breach.avgWidth)} m, doba vzniku ${fmt(sb.breach.failureTime / 60)} min, Vw = ${fmt(sb.Vw / 1e6, 2)} mil. m³, hb = ${fmt(sb.hb, 1)} m`);
  console.log('Regresní odhady kulminace:', Object.entries(sb.peakEstimates).map(([k, v]) => `${k}: ${fmt(v)} m³/s`).join('; '));
  const t1 = Date.now();
  for (const tt of sb.solver.run(hours * 3600, 900)) process.stderr.write(`\r  simulace ${fmt(tt / 60)} min, ${((Date.now() - t1) / 1000).toFixed(0)} s výpočtu`.padEnd(70));
  process.stderr.write('\n');
  const s = sb.solver, G = sb.grid;
  let wet = 0;
  const hmaxD = new Float32Array(s.hmax.length).fill(NaN);
  for (let q = 0; q < s.hmax.length; q++) if (s.hmax[q] > 0.05 && !s.initialWet[q]) { wet++; hmaxD[q] = s.hmax[q]; }
  console.log(`2D model ${G.width}×${G.height} buněk à ${G.res} m: zaplaveno pod hrází ${fmt(wet * G.cellArea / 1e6, 2)} km², odteklo z oblasti ${fmt(s.outflowVolume / 1e6, 2)} mil. m³, výpočet ${((Date.now() - t1) / 1000).toFixed(0)} s`);
  const ob2 = await queryLayer('obec', G.bbox);
  for (const o of areaByMunicipality(ob2, G, hmaxD).slice(0, 10)) {
    // nejdřívější příchod vlny v obci
    console.log(`  ${o.nazev.padEnd(28)} zasaženo ${fmt(o.area / 1e4, 1).padStart(8)} ha`);
  }
}
