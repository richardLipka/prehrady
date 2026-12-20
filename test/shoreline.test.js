import test from 'node:test';
import assert from 'node:assert/strict';
import { Grid } from '../src/core/grid.js';
import { refineFlood, shorelines } from '../src/core/shoreline.js';

// kuželová prohlubeň z = r/10 (r v m); hladina 5 m → kruh o poloměru 50 m
function cone(res, n) {
  const g = new Grid({ width: n, height: n, xmin: 0, ymax: n * res, res, data: new Float32Array(n * n) });
  const c = (n * res) / 2;
  for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) {
    const x = (k + 0.5) * res, y = n * res - (r + 0.5) * res;
    g.data[r * n + k] = Math.hypot(x - c, y - c) / 10;
  }
  return g;
}
test('zpřesnění okraje: plocha a břehová čára konvergují ke kruhu', () => {
  const coarse = cone(10, 20), fine = cone(2, 100), h = 5;
  const lev = new Float32Array(coarse.data.length);
  for (let i = 0; i < lev.length; i++) lev[i] = Math.max(coarse.data[i], 0);
  const exact = Math.PI * 50 * 50;
  const rc = refineFlood(coarse, coarse, lev, h);
  const rf = refineFlood(fine, coarse, lev, h);
  assert.ok(Math.abs(rf.area / exact - 1) < Math.abs(rc.area / exact - 1) + 1e-9);
  assert.ok(Math.abs(rf.area / exact - 1) < 0.03, `plocha ${rf.area} vs ${exact}`);
  const lines = shorelines(fine, rf.depth, rf.z, h);
  assert.equal(lines.length, 1);
  const L = lines[0];
  assert.ok(Math.hypot(L[0][0] - L.at(-1)[0], L[0][1] - L.at(-1)[1]) < 1e-6, 'uzavřená');
  for (const [x, y] of L) assert.ok(Math.abs(Math.hypot(x - 100, y - 100) - 50) < 0.6);
});
test('terén nad hladinou zůstane suchý', () => {
  const fine = cone(2, 100);
  for (let i = 0; i < fine.data.length; i++) fine.data[i] = Math.max(fine.data[i], 6);
  fine.data[5 * 100 + 5] = 0;
  fine.data[50 * 100 + 50] = 0;
  const coarse = new Grid({ width: 1, height: 1, xmin: 0, ymax: 200, res: 200, data: new Float32Array([6]) });
  const lev = new Float32Array([0]);
  const rf = refineFlood(fine, coarse, lev, 5);
  assert.equal(rf.area, 2 * 4);
});
