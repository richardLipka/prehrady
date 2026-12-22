import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Grid } from '../src/core/grid.js';
import { stationing } from '../src/core/rasterize.js';
import { breachOpen, breachProfile } from '../src/core/breach.js';
import { terrainBreach } from '../src/core/breachTerrain.js';

// Údolí jako v damBreak.test.js: z = 100 + 0,01·y + 0,1·|x|, tok teče k jihu (−y). Sypaná hráz
// v DMR: koruna 112 m široká 6 m, líce 1:2,5 → u dna údolí má patu 33 m od osy.
const CREST = 112, LINE = [[-300, 0], [300, 0]], TOE = 33;
const RESERVOIR = { zFoot: 100, crestLevel: CREST, footXY: [0, 0] };
const TRAPEZOID = { bottomWidth: 30, sideSlope: 1 }, WHOLE = { bottomWidth: Infinity, sideSlope: 1e-6 };
const valley = (x, y) => 100 + 0.01 * y + 0.1 * Math.abs(x);
/** Vzdálenost bodu od osy hráze. */
const offAxis = (line) => { const st = stationing(line); return (x, y) => { const p = st.point(st.at(x, y)); return Math.hypot(x - p[0], y - p[1]); }; };
const withBody = (line = LINE) => { const d = offAxis(line); return (x, y) => Math.max(valley(x, y), CREST - Math.max(0, d(x, y) - 3) / 2.5); };

/** Body terénu 2 m, které průlom snížil, a terén po něm. */
function cut(terrain, breach, { line = LINE, reservoir = RESERVOIR } = {}) {
  const grid = new Grid({ width: 200, height: 130, xmin: -200, ymax: 130, res: 2 });
  for (let i = 0; i < grid.data.length; i++) grid.data[i] = terrain(...grid.center(i));
  const { cells, zEnd } = terrainBreach(grid, reservoir, line, breach), before = grid.data.slice();
  const points = cells.map((c, k) => { const [x, y] = grid.center(c); return { x, y, z0: before[c], z1: zEnd[k] }; });
  for (const p of points) assert.ok(p.z1 < p.z0, JSON.stringify(p));
  assert.equal(new Set(cells).size, cells.length, 'každý bod jednou');
  cells.forEach((c, k) => { grid.data[c] = zEnd[k]; });
  const after = []; for (let i = 0; i < grid.data.length; i++) { const [x, y] = grid.center(i); after.push({ x, y, z: grid.data[i] }); }
  return { points, after };
}

test('otevřený díl průlomu roste rovnoměrně a po době porušení se nemění', () => {
  assert.deepEqual([-5, 0, 150, 600, 9000].map((t) => breachOpen({ failureTime: 600 }, t)), [0, 0, 0.25, 1, 1]);
});

test('průlom ve 3D: v koruně stejný lichoběžník jako v 2D modelu, tělesem prochází celý', () => {
  const { points, after } = cut(withBody(), TRAPEZOID), { at, bottom } = breachProfile(RESERVOIR, LINE, TRAPEZOID);
  const crest = points.filter((p) => Math.abs(p.y) < 3);
  for (const p of crest) assert.ok(Math.abs(p.z1 - bottom(at(p.x, p.y))) < 1e-3, JSON.stringify(p));
  // dno 30 m a stěny 1:1 do výšky 12 m, body jsou po 2 m ve dvou řadách koruny
  assert.deepEqual([Math.min(...crest.map((p) => p.x)), Math.max(...crest.map((p) => p.x)), crest.length], [-25, 25, 2 * 26]);
  // od nádrže do údolí nikde nestojí zbytek hráze
  for (const p of after) if (Math.abs(p.x) < 15) assert.ok(p.z <= Math.max(bottom(at(p.x, p.y)), valley(p.x, p.y)) + 0.05, JSON.stringify(p));
});

test('průlom ve 3D končí s tělesem hráze: v nádrži ani v údolí po něm nejsou jámy', () => {
  // pata 3 m pod dnem údolí – model tu prohloubí dno až 46 m od osy
  const { points } = cut(withBody(), TRAPEZOID, { reservoir: { ...RESERVOIR, zFoot: 97 } });
  const reach = Math.max(...points.map((p) => Math.abs(p.y)));
  assert.ok(reach > TOE && reach < TOE + 10, `dosah ${reach} m`);
  for (const p of points) assert.ok(p.z1 >= 97 && (Math.abs(p.y) < TOE || p.z0 - p.z1 <= 3 - 0.5 * (Math.abs(p.y) - TOE) + 2), JSON.stringify(p));
});

test('průlom ve 3D v ohybu osy: uvnitř ani vně ohybu nezůstane klín', () => {
  const line = [[-180, 90], [0, 0], [180, 90]], d = offAxis(line), { at, foot, bottom } = breachProfile(RESERVOIR, line, TRAPEZOID);
  const { after } = cut(withBody(line), TRAPEZOID, { line });
  let n = 0;
  for (const p of after) {
    const s = at(p.x, p.y);
    if (Math.abs(s - foot) > 14 || d(p.x, p.y) > 60) continue;
    n++;
    assert.ok(p.z <= Math.max(bottom(s), valley(p.x, p.y)) + 1, JSON.stringify(p));
  }
  assert.ok(n > 500);
});

test('okamžité porušení ve 3D: zmizí celá hráz a zůstane údolí i svahy, do kterých byla zavázaná', () => {
  const { points, after } = cut(withBody(), WHOLE);
  for (const p of points) assert.ok(p.z1 > valley(p.x, p.y) - 0.7, `pod terénem: ${JSON.stringify(p)}`);
  for (const p of after) if (Math.abs(p.x) < 100) assert.ok(p.z < valley(p.x, p.y) + 0.7, `zbylo: ${JSON.stringify(p)}`);
  assert.ok(Math.max(...points.map((p) => Math.abs(p.x))) <= 120, 'svah nad korunou');
});

test('okamžité porušení ve 3D: z vtokové věže u paty nezbude jehla, širší objekt zůstane', () => {
  const dam = withBody(), tower = (x, y) => Math.abs(x) < 2 && y > 32 && y < 36, house = (x, y) => Math.abs(x - 60) < 6 && y < -34 && y > -46;
  const { after } = cut((x, y) => (tower(x, y) ? CREST : house(x, y) ? valley(x, y) + 8 : dam(x, y)), WHOLE);
  for (const p of after) {
    if (tower(p.x, p.y)) assert.ok(p.z < valley(p.x, p.y) + 0.7, `jehla: ${JSON.stringify(p)}`);
    if (house(p.x, p.y)) assert.ok(p.z > valley(p.x, p.y) + 7, `objekt: ${JSON.stringify(p)}`);
  }
});

test('průlom ve 3D: za lavičku až k patě v ose údolí, hřbet pod hrází zůstane', () => {
  // vzdušní líc: lavička na 106 m a pata 58 m od osy; 10 m za ní hřbet vysoký 8 m
  const face = (y) => (y < 18 ? CREST - (y - 3) / 2.5 : y < 43 ? 106 : 106 - (y - 43) / 2.5);
  const whole = withBody(), berm = (x, y) => (y < -3 ? Math.max(valley(x, y), face(-y), y < -68 && y > -74 ? 108 : 0) : whole(x, y));
  const { points, after } = cut(berm, TRAPEZOID, { reservoir: { ...RESERVOIR, valley: { d: 60, xy: [0, -60] } } });
  for (const p of after) if (Math.abs(p.x) < 14 && p.y > -66) assert.ok(p.z <= Math.max(100, valley(p.x, p.y)) + 0.7, JSON.stringify(p));
  assert.ok(points.every((p) => p.y > -68), 'hřbet je mimo průlom');
});
