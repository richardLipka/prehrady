import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Grid } from '../src/core/grid.js';
import { computeReservoir } from '../src/core/reservoir.js';
import { rasterizePolyline } from '../src/core/rasterize.js';
import { setupDamBreak, settleShore, stationing } from '../src/core/damBreak.js';

// Údolí jako v reservoir.test.js: z = 100 + 0,01·y + 0,1·|x|, tok teče k jihu (−y).
// U existující hráze je v DMR celé sypané těleso: osa y = 3, koruna 112 m široká 6 m,
// líce 1:2,5 → pata vzdušního líce u dna údolí ~30 m od osy (y ≈ −30).
const CREST = 112, AXIS_Y = 3, LEVEL = 110;
const valley = (x, y) => 100 + 0.01 * y + 0.1 * Math.abs(x);
const withBody = (x, y) => Math.max(valley(x, y), CREST - Math.max(0, Math.abs(y - AXIS_Y) - 3) / 2.5);
const LINE = [[-300, AXIS_Y], [300, AXIS_Y]];

/** DMR jako DemProvider.getGrid: obálka zarovnaná na násobky rozlišení. */
const demOf = (terrain) => ({
  async getGrid(bbox, res) {
    const x0 = Math.floor(bbox[0] / res) * res, y0 = Math.floor(bbox[1] / res) * res;
    const x1 = Math.ceil(bbox[2] / res) * res, y1 = Math.ceil(bbox[3] / res) * res;
    const g = new Grid({ width: Math.round((x1 - x0) / res), height: Math.round((y1 - y0) / res), xmin: x0, ymax: y1, res });
    for (let i = 0; i < g.data.length; i++) g.data[i] = terrain(...g.center(i));
    return g;
  },
});
const existingDem = demOf(withBody), designedDem = demOf(valley);

/** Nádrž jako z prepareExistingDam: zátopa od semínka, pata pod tělesem 3 m pod dnem údolí. */
async function existingReservoir(dem = existingDem) {
  const g = await dem.getGrid([-400, -100, 400, 1300], 5);
  const r = computeReservoir(g, LINE, { crestLevel: CREST, seedXY: [0, 300], spillBelow: 95 });
  return Object.assign(r, { zFoot: 97, footXY: [0, AXIS_Y], crestLevel: CREST, existing: { typ_hraze: 'zemní' } });
}

const opt = { level: LEVEL, damLine: LINE, res: 10, downstreamKm: 0.3, mode: 'overtopping' };

test('staničení na lomené čáře', () => {
  const st = stationing([[0, 0], [100, 0], [100, 100]]);
  assert.equal(st.length, 200);
  assert.equal(st.at(50, 10), 50);
  assert.equal(st.at(110, 50), 150);
  assert.equal(st.at(-20, 5), 0);
});

/** Řádek buněk 1 m: výšky hrubé sítě, jemné sítě a kóty zaplavení; voda s hladinou 5 m v prvních dvou. */
const shoreRow = (coarse, fine, levels, o = {}) => {
  const row = (d) => new Grid({ width: d.length, height: 1, xmin: 0, ymax: 1, res: 1, data: Float32Array.from(d) });
  const grid = row(coarse), h = Float32Array.from(coarse, (_, i) => (i < 2 ? 5 : 0));
  const n = settleShore(grid, h, { level: 5, crest: 8, reservoir: { grid: row(fine), levels: Float32Array.from(levels) }, ...o });
  return { ...n, h: [...h], z: [...grid.data] };
};

test('okraj nádrže na hrubé síti: břeh se zaplaví nejvýš 2 buňky daleko po hranách, ne nad hladinou', () => {
  // voda | 3 buňky břehu, na jemné síti nad hladinou | val nad hladinou | prohlubeň
  const s = shoreRow([0, 0, 1, 1, 1, 9, 0], [0, 0, 6, 6, 6, 9, 0], [0, 0, 6, 6, 6, 9, 9]);
  assert.deepEqual(s, { wet: 2, raised: 0, h: [5, 5, 4, 4, 0, 0, 0], z: [0, 0, 1, 1, 1, 9, 0] });
});

test('okraj nádrže na hrubé síti: souš za hrází užší než buňka zůstane suchá', () => {
  // hráz se na hrubé síti ztratila: hned za vodou je louka 3 m pod hladinou, dosažitelná až od 6 m
  assert.deepEqual(shoreRow([0, 0, 2, 2], [0, 0, 2, 2], [0, 0, 6, 6]), { wet: 0, raised: 1, h: [5, 5, 0, 0], z: [0, 0, 6, 2] });
  // z hráze zbyla buňka těsně pod hladinou (břeh), louku chrání až další; NaN = kóta neznámá → koruna
  assert.deepEqual(shoreRow([0, 0, 4, 2, 2], [0, 0, 7, 2, 2], [0, 0, 7, NaN, NaN]), { wet: 1, raised: 1, h: [5, 5, 1, 0, 0], z: [0, 0, 4, 8, 2] });
  // hráz vyšší než koruna hlavní hráze se zvedne jen na korunu
  assert.equal(shoreRow([0, 0, 2], [0, 0, 2], [0, 0, 20]).z[2], 8);
  // i za posledním prstencem břehu
  assert.deepEqual(shoreRow([0, 0, 4, 4, 1], [0, 0, 6, 6, 1], [0, 0, 6, 6, 7]), { wet: 2, raised: 1, h: [5, 5, 1, 1, 0], z: [0, 0, 4, 4, 7] });
});

test('existující hráz: přes boční hráz užší než buňka 2D modelu voda neuniká', async () => {
  // rovná pláň 104 m vedle údolí, od nádrže (110 m) ji dělí jen boční hráz 112 m široká 5 m
  const terrain = (x, y) => (x > 105 ? 104 : withBody(x, y)), side = (x) => Math.abs(x - 102.5) < 2.5;
  const dem = demOf((x, y) => (side(x) ? 112 : terrain(x, y)));
  const g = await dem.getGrid([-400, -100, 400, 1300], 5);
  const r = Object.assign(computeReservoir(g, LINE, { crestLevel: CREST, seedXY: [0, 300], spillBelow: 95 }),
    { zFoot: 97, footXY: [0, AXIS_Y], crestLevel: CREST, existing: { typ_hraze: 'zemní' } });
  // síť 20 m: středy buněk jsou v x = 90 a 110, hráz mezi nimi zmizí
  const sb = await setupDamBreak(dem, r, { ...opt, res: 20, timeFactor: 1e6 }), s = sb.solver;
  assert.ok(sb.shore.raised > 0, JSON.stringify(sb.shore));
  const behind = () => { let v = 0; for (let i = 0; i < s.h.length; i++) if (sb.grid.center(i)[0] > 105) v += s.h[i]; return v; };
  const v0 = s.totalVolume();
  assert.equal(behind(), 0);
  while (s.t < 300) s.step(Math.min(10, 300 - s.t + 1e-6));
  assert.equal(behind(), 0, 'za boční hrází je sucho');
  let lake = 0; for (let i = 0; i < s.h.length; i++) if (s.initialWet[i]) lake += s.h[i] * 400;
  assert.ok(Math.abs(lake / v0 - 1) < 1e-6, `z nádrže nic neuteklo: ${lake / v0}`);
});

test('existující hráz: průlom prořízne celé těleso, dno údolí za patou zůstane', async () => {
  const r = await existingReservoir();
  const sb = await setupDamBreak(existingDem, r, { ...opt });
  const g = sb.grid, b = sb.solver.breaches[0];
  const axis = new Set(rasterizePolyline(g, LINE).cells);
  const cut = [];
  b.cells.forEach((c, k) => { if (!axis.has(c)) cut.push({ y: g.center(c)[1] - AXIS_Y, z0: b.zStart[k], z1: b.zEnd[k] }); });
  assert.ok(sb.body?.cells === cut.length && cut.length > 0, JSON.stringify(sb.body));
  for (const c of cut) assert.ok(c.z1 < c.z0 && c.z1 >= r.zFoot - 1e-4, JSON.stringify(c));
  // vzdušní líc (koruna → pata) i návodní líc
  assert.ok(cut.some((c) => c.y < -15 && c.z0 > 104), 'vzdušní líc');
  assert.ok(cut.some((c) => c.y > 15), 'návodní líc');
  // přírodní terén za patou vzdušního líce (≈ 30 m od osy) se neprohlubuje
  const far = cut.filter((c) => c.y < -45);
  assert.equal(far.length, 0, JSON.stringify(far));
  // řez nesahá dál než šířka koruny + 3·výška tělesa nad dnem průlomu
  assert.ok(sb.body.reach.wet <= 10 + 3 * (CREST - r.zFoot) + 1e-9, JSON.stringify(sb.body.reach));
  assert.ok(sb.body.reach.dry < 45, JSON.stringify(sb.body.reach));
});

test('existující hráz: nádrž průlomem odteče, průlom jen v ose by ji zadržel', async () => {
  const r = await existingReservoir();
  const run = async (axisOnly) => {
    const sb = await setupDamBreak(existingDem, r, { ...opt });
    const s = sb.solver, b = s.breaches[0];
    if (axisOnly) {
      // původní chování: snižuje se jen osa, koruna a líc vedle ní zůstanou
      const axis = new Set(rasterizePolyline(sb.grid, LINE).cells);
      const keep = [...b.cells.keys()].filter((k) => axis.has(b.cells[k]));
      Object.assign(b, { cells: keep.map((k) => b.cells[k]), zEnd: keep.map((k) => b.zEnd[k]), zStart: keep.map((k) => b.zStart[k]) });
    }
    const vol = () => { let v = 0; for (let i = 0; i < s.h.length; i++) if (s.initialWet[i]) v += s.h[i]; return v; };
    const v0 = vol();
    for (const _ of s.run(2 * sb.breach.failureTime, 600)) { /* simulace */ }
    return vol() / v0;
  };
  const cutBody = await run(false), axisOnly = await run(true);
  assert.ok(cutBody < 0.4, `zbylo ${cutBody}`);
  assert.ok(axisOnly > 0.8, `jen osa: zbylo ${axisOnly}`);
});

test('navržená hráz (těleso v DMR není): průlom jen v ose jako dřív', async () => {
  const g = await designedDem.getGrid([-400, -100, 400, 1300], 5);
  const r = computeReservoir(g, LINE, { crestLevel: CREST });
  const sb = await setupDamBreak(designedDem, r, { ...opt });
  const b = sb.solver.breaches[0];
  const axis = new Set(rasterizePolyline(sb.grid, LINE).cells);
  assert.equal(sb.body, null);
  assert.ok(b.cells.length > 0 && b.cells.every((c) => axis.has(c)));
  // dno průlomu: lichoběžník (Froehlich) podle vzdálenosti od paty
  const [fx, fy] = r.footXY, { bottomWidth, sideSlope } = sb.breach;
  b.cells.forEach((c, k) => {
    const [x, y] = sb.grid.center(c);
    const zb = r.zFoot + Math.max(0, Math.hypot(x - fx, y - fy) - bottomWidth / 2) / sideSlope;
    assert.ok(Math.abs(b.zEnd[k] - Math.max(valley(x, y), Math.min(CREST, zb))) < 1e-3);
  });
  // počáteční voda jen v buňkách, jejichž střed leží v zátopě nádrže (bez okraje břehu)
  const s = sb.solver;
  for (let i = 0; i < s.h.length; i++) {
    if (!(s.h[i] > 0)) continue;
    const j = r.grid.indexOf(...sb.grid.center(i));
    assert.ok(j >= 0 && r.levels[j] <= LEVEL);
  }
});
