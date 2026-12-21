import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Grid } from '../src/core/grid.js';
import { createTracker, addFeatures, refreshTracker, trackerSummary, affectedList } from '../src/core/buildingTracker.js';

const sq = (x, y, s) => ({ type: 'Polygon', coordinates: [[[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]]] });

test('sledování budov: dotažení po dlaždicích bez duplicit, čas a hloubka z polí buněk', () => {
  const g = new Grid({ width: 10, height: 10, xmin: 0, ymax: 100, res: 10, data: new Float32Array(100) });
  const T = createTracker(g);
  const bud = { features: [
    { properties: { kod: 1, zpusobvyuzitikod: 7, cisladomovni: 12 }, geometry: sq(12, 72, 15) },
    { properties: { kod: 2, zpusobvyuzitikod: 18 }, geometry: sq(62, 12, 15) },
  ] };
  const zab = { features: [{ properties: { druhbud: 'škola', jmeno: 'ZŠ' }, geometry: sq(14, 74, 10) }] };
  assert.equal(addFeatures(T, { bud, zab }), 2);
  assert.equal(addFeatures(T, { bud, zab }), 0, 'stejná dlaždice / překryv nic nepřidá');
  const N = 100, hmax = new Float32Array(N), first = new Float32Array(N).fill(NaN), h = new Float32Array(N);
  const i = g.indexOf(20, 80); hmax[i] = 1.2; first[i] = 300; h[i] = 0.4;
  refreshTracker(T, hmax, first, h, 600);
  const s = trackerSummary(T);
  assert.deepEqual([s.hit, s.wet, s.vyznamne], [1, 1, 1]);
  const [o] = affectedList(T);
  assert.equal(o.typ, 'škola'); assert.equal(o.name, 'ZŠ'); assert.equal(o.t, 300); assert.ok(Math.abs(o.maxD - 1.2) < 1e-6);
  assert.equal(affectedList(T, T.now, 200).length, 0, 'v čase 200 s ještě nezasažena');
});
