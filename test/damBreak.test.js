import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Grid } from '../src/core/grid.js';
import { computeReservoir, atLevel } from '../src/core/reservoir.js';
import { rasterizePolyline, stationing } from '../src/core/rasterize.js';
import { drainage } from '../src/core/valley.js';
import { setupDamBreak, settleShore, departures, modelArea } from '../src/core/damBreak.js';
import { breachOpen } from '../src/core/breach.js';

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

/** Kóta, pod kterou nádrž po úplném otevření průlomu neodteče: nejnižší práh z jejího dna ven. */
function sill({ grid, solver }) {
  const z = Float32Array.from(grid.data), b = solver.breaches[0];
  b.cells.forEach((c, k) => { z[c] = b.zEnd[k]; });
  let deep = -1, out = Infinity;
  for (let i = 0; i < z.length; i++) if (solver.initialWet[i] && (deep < 0 || z[i] < z[deep])) deep = i;
  drainage(z, grid.width, grid.height, (i, level) => { if (i === deep) out = level; return i !== deep; });
  return out;
}

const opt = { level: LEVEL, damLine: LINE, res: 10, downstreamKm: 0.3, mode: 'overtopping' };

test('staničení na lomené čáře', () => {
  const st = stationing([[0, 0], [100, 0], [100, 100]]);
  assert.equal(st.length, 200);
  assert.equal(st.at(50, 10), 50);
  assert.equal(st.at(110, 50), 150);
  assert.equal(st.at(-20, 5), 0);
  assert.deepEqual([st.point(0), st.point(50), st.point(150), st.point(999)], [[0, 0], [50, 0], [100, 50], [100, 100]]);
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

test('buňky průlomu pro zobrazení: v každém čase z nich vyjdou výšky, se kterými model počítá', async () => {
  const g = await designedDem.getGrid([-400, -100, 400, 1300], 5);
  for (const [dem, r] of [[existingDem, await existingReservoir()], [designedDem, computeReservoir(g, LINE, { crestLevel: CREST })]]) {
    const { solver, view, breach } = await setupDamBreak(dem, r, { ...opt }), { cells, z0, z1 } = view.opening;
    assert.equal(cells.length, solver.breaches[0].cells.filter(view.inside).length);
    for (const part of [0, 0.3, 1.2]) {
      while (solver.t < part * breach.failureTime) solver.step(Math.min(10, part * breach.failureTime - solver.t + 1e-6));
      const z = view.grid.data.slice(), f = breachOpen(breach, solver.t);
      cells.forEach((c, k) => { z[c] = z0[k] + f * (z1[k] - z0[k]); });
      const model = view.cut(solver.z);
      for (let i = 0; i < z.length; i++) assert.ok(z[i] === model[i] || Math.abs(z[i] - model[i]) < 1e-3, `${part}: ${z[i]} × ${model[i]}`);
    }
  }
});

test('existující hráz: v ose údolí řez dojde až k patě, i přes lavičku na vzdušním líci', async () => {
  // lavička 25 m široká na 106 m, pata teprve 58 m od osy
  const berm = (y) => { const d = AXIS_Y - y - 3; return d < 15 ? CREST - d / 2.5 : d < 40 ? 106 : 106 - (d - 40) / 2.5; };
  const dem = demOf((x, y) => Math.max(valley(x, y), y < AXIS_Y ? Math.min(CREST, berm(y)) : withBody(x, y)));
  const r = await existingReservoir(dem);
  const open = await setupDamBreak(dem, r, { ...opt });
  assert.ok(sill(open) > 105, 'bez známé paty řez skončí na lavičce');
  const cut = await setupDamBreak(dem, { ...r, valley: { s: 300, d: 60, xy: [0, AXIS_Y - 60] } }, { ...opt, widthFactor: 3 });
  assert.ok(sill(cut) < 100.5, `práh po otevření ${sill(cut)}`);
  // i lavička se prořízne v celé šířce dna průlomu
  const row = cut.solver.breaches[0].cells.filter((c) => Math.abs(cut.grid.center(c)[1] + 35) < 1);
  assert.ok(row.length * 10 > cut.breach.bottomWidth - 10, `${row.length} buněk, dno průlomu ${cut.breach.bottomWidth} m`);
  // mimo osu údolí zůstane pata určená sklonem líce
  const { cells } = cut.solver.breaches[0], [w, d] = [cut.breach.bottomWidth / 2, 60];
  for (const c of cells) { const [x, y] = cut.grid.center(c); assert.ok(y > AXIS_Y - 45 || (Math.abs(x) < w + 10 && y > AXIS_Y - d - 10), `${x}, ${y}`); }
});

test('existující hráz: úzký průlom šikmo k síti je průtočný přes hrany buněk', async () => {
  // totéž údolí otočené o 45°; dno průlomu užší než buňka
  const q = Math.SQRT1_2, dem = demOf((x, y) => withBody(q * (x + y), q * (y - x))), line = LINE.map(([u, v]) => [q * (u - v), q * (u + v)]);
  const back = (u, v) => [q * (u - v), q * (u + v)];
  const g = await dem.getGrid([-1200, -400, 400, 1200], 5);
  const r = Object.assign(computeReservoir(g, line, { crestLevel: CREST, seedXY: back(0, 300), spillBelow: 95 }),
    { zFoot: 97, footXY: back(0, AXIS_Y), crestLevel: CREST, existing: { typ_hraze: 'zemní' }, valley: { s: 300, d: 40, xy: back(0, AXIS_Y - 40) } });
  const sb = await setupDamBreak(dem, r, { ...opt, damLine: line, widthFactor: 0.02 });
  assert.ok(sill(sb) < 100.5, `práh po otevření ${sill(sb)}`);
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

test('navržená klenba: v 2D modelu stojí voda za její vyklenutou osou a průlom je v ní', async () => {
  const g = await designedDem.getGrid([-400, -100, 400, 1300], 5);
  const r = computeReservoir(g, LINE, { crestLevel: CREST, damType: 'arch' });
  assert.ok(Math.max(...r.damLine.map((p) => p[1])) > AXIS_Y + 40, 'vzepětí čtvrtina rozpětí 240 m');
  const sb = await setupDamBreak(designedDem, r, { ...opt, damLine: r.damLine, mode: 'instant' });
  const axis = new Set(rasterizePolyline(sb.grid, r.damLine).cells), b = sb.solver.breaches[0];
  assert.ok(b.cells.length > 0 && b.cells.every((c) => axis.has(c)));
  const V = atLevel(r.curve, LEVEL).volume;
  assert.ok(Math.abs(sb.initialVolume / V - 1) < 0.05, `${sb.initialVolume} m³ proti ${V}`);
  // mezi klenbou a její spojnicí (vzdušní strana) je na začátku sucho
  const s = sb.solver;
  for (let i = 0; i < s.h.length; i++) if (s.h[i] > 0) assert.ok(sb.grid.center(i)[1] > 0.5 * AXIS_Y);
  assert.equal(s.h[sb.grid.indexOf(0, AXIS_Y + 20)], 0);
});

/** Výpočet do času t; hloubky a odteklá voda se berou jen ze zobrazené oblasti. */
async function flood(dem, r, o, t) {
  const sb = await setupDamBreak(dem, r, { ...opt, mode: 'instant', ...o }), s = sb.solver;
  while (s.t < t) s.step(Math.min(10, t - s.t + 1e-6));
  let V = 0;
  for (const h of sb.view.cut(s.h)) V += h * sb.view.grid.cellArea;
  return { sb, grid: sb.view.grid, hmax: sb.view.cut(s.hmax), arrival: sb.view.cut(s.arrival), left: departures(sb), lost: sb.initialVolume - V };
}

test('zobrazená oblast: dosah od hráze a celá nádrž; velká oblast dostane hrubší síť', () => {
  assert.deepEqual(modelArea([0, 0], [-200, -100, 300, 9000], 5, 20), { bbox: [-5100, -5100, 5100, 9100], res: 20 });
  assert.deepEqual([12, 24, 60].map((km) => modelArea([0, 0], [0, 0, 0, 0], km, 20).res), [20, 20, 80]);
});

test('mez dosahu není hráz: hloubky před ní jsou stejné jako při dvojnásobném dosahu', async () => {
  const r = await existingReservoir();
  const [near, far] = [await flood(existingDem, r, { downstreamKm: 0.5 }, 1200), await flood(existingDem, r, { downstreamKm: 1 }, 1200)];
  let wet = 0;
  for (let i = 0; i < near.hmax.length; i++) {
    const [x, y] = near.grid.center(i), k = far.grid.indexOf(x, y);
    assert.ok(k >= 0);
    assert.ok(Math.abs(near.hmax[i] - far.hmax[k]) < 0.01, `${x}, ${y}: ${near.hmax[i]} a ${far.hmax[k]} m`);
    if (near.hmax[i] > 0.1 && y < -550) wet++;
  }
  assert.ok(wet > 3, 'vlna došla až k mezi');
  // skrytý kus údolí za mezí ve výsledcích není
  assert.ok(near.grid.ymin >= AXIS_Y - 620 && near.grid.ymin <= AXIS_Y - 600, `${near.grid.ymin}`);
  assert.ok(near.sb.grid.ymin <= near.grid.ymin - 2000, `${near.sb.grid.ymin}`);
  // voda za mezí zmizí z oblasti a výsledek řekne, kdy a kolik
  const { width: W, height: H } = near.grid, rim = near.arrival.filter((t, i) => t > 0 && (i % W === 0 || i % W === W - 1 || i < W || i >= W * (H - 1)));
  assert.equal(near.left.limit.t, Math.min(...rim));
  assert.ok(near.left.limit.volume > 0.3 * near.sb.initialVolume, JSON.stringify(near.left));
  assert.ok(Math.abs(near.left.limit.volume / near.lost - 1) < 1e-9);
  assert.equal(near.left.border, null);
  assert.ok(far.left.limit.t > near.left.limit.t);
});

test('údolí přes státní hranici: voda za ni odteče a výsledek to řekne', async () => {
  const r = await existingReservoir(), dem = demOf((x, y) => (y < -400 ? NaN : withBody(x, y)));
  const { left, lost, sb } = await flood(dem, r, { downstreamKm: 1 }, 1200);
  assert.equal(left.limit, null);
  assert.ok(left.border.t > 0 && left.border.t < 600 && left.border.volume > 0.3 * sb.initialVolume, JSON.stringify(left));
  assert.ok(Math.abs(left.border.volume / lost - 1) < 1e-3, `${left.border.volume} a ${lost}`);
});
