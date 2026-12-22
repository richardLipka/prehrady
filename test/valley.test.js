import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Grid } from '../src/core/grid.js';
import { valleyCrossing } from '../src/core/valley.js';

// Hráz v ose y = 0 (x −400 až 400), nádrž nad ní (y > 0), terén klesá k jihu.
const LINE = [[-400, 0], [400, 0]], LEVEL = 110;
function scene(terrain, { wet = (x, y) => y > 10 && terrain(x, y) < LEVEL, crest = 112, ...o } = {}) {
  const grid = new Grid({ width: 60, height: 50, xmin: -600, ymax: 500, res: 20 }), w = new Uint8Array(3000);
  for (let i = 0; i < 3000; i++) {
    const [x, y] = grid.center(i);
    grid.data[i] = Math.abs(y) < 10 ? crest : terrain(x, y);
    if (wet(x, y)) w[i] = 1;
  }
  return valleyCrossing(grid, LINE, w, { reach: 60, near: 400, tol: 0.5, ...o });
}
// údolí v x = 150, dál ke krajům stoupá 1:20
const valley = (x, y) => 100 + 0.05 * Math.abs(x - 150) + 0.01 * y;

test('údolí pod hrází: průlom patří tam, kde hráz přetíná údolí, ne doprostřed osy', () => {
  const v = scene(valley);
  assert.ok(Math.abs(v.s - 550) <= 20, JSON.stringify(v));
  assert.ok(v.xy[1] < 0 && v.d <= 60, 'buňka na vzdušní straně v dosahu hráze');
  assert.ok(v.level < 101 && v.level - v.low <= 0.5);
});

test('údolí pod hrází: jáma bez odtoku údolí nepředstírá', () => {
  const v = scene((x, y) => (Math.abs(x + 200) < 25 && y < -20 && y > -60 ? 80 : valley(x, y)));
  assert.ok(Math.abs(v.s - 550) <= 20, JSON.stringify(v));
});

test('údolí pod hrází: v plochém dně rozhodne nejhlubší místo nádrže, pak blízkost k hrázi', () => {
  const v = scene((x, y) => 100 + 0.001 * y, { near: 220 });
  assert.ok(Math.abs(v.s - 220) <= 10, JSON.stringify(v));
  assert.ok(v.d <= 20, 'nejbližší buňka u paty');
});

test('údolí pod hrází: nádrží ani hrází, kterou hrubá síť ztratila, se pata neodvodní', () => {
  // kotlina pod hrází: 104 m u paty, 106 m po obvodu; hladina nádrže je níž
  const v = scene((x, y) => (y > 0 ? 100 : 104 + Math.min(2, Math.hypot(x / 2, y) / 100)), { crest: 103 });
  assert.ok(v.level > 105.9, JSON.stringify(v));
});

test('údolí pod hrází: nádrž po obou stranách osy nebo bez vody → null', () => {
  assert.equal(scene(valley, { wet: (x, y) => Math.abs(y) > 10 }), null);
  assert.equal(scene(valley, { wet: () => false }), null);
});
