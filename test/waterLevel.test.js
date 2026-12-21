import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flattenWater } from '../src/core/waterLevel.js';
import { applyPatch } from '../src/data/demProvider.js';
import { Grid } from '../src/core/grid.js';
import { computeReservoir } from '../src/core/reservoir.js';

test('zarovnání hladiny: medián, nízký blok zvednut, vysoký snížen', () => {
  const W = 10, H = 4, z = new Float32Array(W * H).fill(100), inside = new Uint8Array(W * H);
  for (let r = 1; r < 3; r++) for (let c = 1; c < 9; c++) { inside[r * W + c] = 1; z[r * W + c] = c < 3 ? 95 : c > 7 ? 103 : 99.8; }
  const fw = flattenWater(z, inside);
  assert.ok(Math.abs(fw.zs - 99.8) < 1e-5);
  assert.equal(fw.n, 16); assert.equal(fw.low, 4); assert.equal(fw.high, 2);
  const g = new Grid({ width: W, height: H, xmin: 0, ymax: H, res: 1, data: z.slice() });
  applyPatch(g, { grid: new Grid({ width: W, height: H, xmin: 0, ymax: H, res: 1, data: fw.depth }), zs: fw.zs, set: true });
  for (let i = 0; i < W * H; i++) if (inside[i]) assert.ok(Math.abs(g.data[i] - (fw.zs - 1e-3)) < 1e-4, 'voda přesně na hladině');
  assert.equal(g.data[0], 100, 'břeh nad hladinou se nemění');
});

test('zarovnání: pás hráze a část polygonu za ní zůstanou', () => {
  const W = 9, H = 3, z = new Float32Array(W * H).fill(50), inside = new Uint8Array(W * H), barrier = new Uint8Array(W * H);
  for (let r = 0; r < H; r++) { for (let c = 0; c < W; c++) inside[r * W + c] = 1; barrier[r * W + 4] = 1; }
  const fw = flattenWater(z, inside, { barrier, width: W, seed: W + 1 });
  assert.equal(fw.n, 12, 'jen 4 sloupce před hrází');
  assert.equal(fw.depth[W + 6], 0);
});

test('smíšené buňky břehu na hrubé mřížce se zvednou na hladinu', () => {
  const fine = new Grid({ width: 8, height: 8, xmin: 0, ymax: 8, res: 1, data: new Float32Array(64) });
  for (let r = 0; r < 8; r++) for (let c = 0; c < 4; c++) fine.data[r * 8 + c] = 1e-3; // voda v levé půlce
  const coarse = new Grid({ width: 4, height: 4, xmin: 0, ymax: 8, res: 2, data: new Float32Array(16).fill(20) });
  coarse.data[2] = 5; coarse.data[3] = 5; // pod hladinou (převzorkování z nižší vody), [2] sousedí s vodou
  applyPatch(coarse, { grid: fine, zs: 10, set: true });
  assert.ok(Math.abs(coarse.data[0] - (10 - 1e-3)) < 1e-4);
  assert.equal(coarse.data[2], 10, 'soused vody pod hladinou → hladina');
  assert.equal(coarse.data[3], 5, 'dál od vody beze změny');
  assert.equal(coarse.data[6], 20, 'břeh nad hladinou beze změny');
});

test('uzavřená prohlubeň (lom) se zaplaví, únik na okraj je přeliv', () => {
  // údolí V→Z, hráz ve sloupci 10, pod hrází (východ) terén o 8 m níž až k okraji
  const W = 21, H = 9, z = new Float32Array(W * H);
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) z[r * W + c] = (r === 0 || r === H - 1 ? 30 : 10) + (c > 10 ? -8 : 0);
  // lom v nádrži: dno 0 m (pod patou 10 − 1), obklopený terénem 10 m
  for (let r = 3; r <= 5; r++) for (let c = 3; c <= 5; c++) z[r * W + c] = 0;
  const g = new Grid({ width: W, height: H, xmin: 0, ymax: H * 5, res: 5, data: z });
  const dam = [[52.5, 0], [52.5, 45]];
  const a = computeReservoir(g, dam, { crestLevel: 25, seedXY: [7.5, 22.5], spillBelow: 9 });
  assert.equal(a.spill, null, 'lom není přeliv');
  assert.equal(a.maxLevel, 25);
  const at12 = a.curve.volume[a.curve.h.findIndex((h) => h >= 12)];
  assert.ok(at12 >= 9 * 25 * 12, 'objem obsahuje vodu v lomu');
  // sedlo do údolí pod hrází: řádek 0 snížen na 12 m kolem západního konce hráze → únik
  const z2 = z.slice();
  for (let c = 6; c < W; c++) z2[0 * W + c] = c > 10 ? 1 : 12;
  for (let c = 6; c <= 10; c++) z2[1 * W + c] = 12;
  const b = computeReservoir(new Grid({ width: W, height: H, xmin: 0, ymax: H * 5, res: 5, data: z2 }), [[52.5, 0.5], [52.5, 39.5]], { crestLevel: 25, seedXY: [7.5, 22.5], spillBelow: 9 });
  assert.ok(b.spill && b.spill.level <= 12.01, 'únik sedlem pod hráz je přeliv');
});
