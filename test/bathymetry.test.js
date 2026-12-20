import { test } from 'node:test';
import assert from 'node:assert/strict';
import { distanceToShore, geodesicDistance, shapeFields, fitBathymetry } from '../src/core/bathymetry.js';
import { decodeNet, upstreamOf, tributarySummary, findDamSegment } from '../src/core/riverNet.js';

test('vzdálenost od břehu a geodetická vzdálenost', () => {
  const W = 50, H = 21, m = new Uint8Array(W * H);
  for (let r = 1; r < H - 1; r++) for (let c = 1; c < W - 1; c++) m[r * W + c] = 1;
  const d = distanceToShore(m, W, H);
  assert.ok(Math.abs(d[10 * W + 25] - 10) < 0.5); // střed pásu 19 buněk → ~10 od okraje
  const g = geodesicDistance(m, W, H, new Set([10 * W + 1]));
  assert.ok(Math.abs(g[10 * W + 48] - 47) < 1e-6);
  let unreached = 0; for (let i = 0; i < W * H; i++) if (m[i] && !isFinite(g[i])) unreached++;
  assert.equal(unreached, 0);
});

test('kalibrace syntetického dna na objem', () => {
  // obdélníková nádrž 200 × 40 buněk po 5 m, hráz na levém okraji
  const W = 202, H = 42, m = new Uint8Array(W * H);
  for (let r = 1; r < H - 1; r++) for (let c = 1; c < W - 1; c++) m[r * W + c] = 1;
  const dam = []; for (let r = 0; r < H; r++) dam.push(r * W);
  const f = shapeFields(m, W, H, dam);
  assert.equal(f.unreached, 0);
  const A = 25;
  const volume = (depth) => depth.reduce((a, v) => a + v, 0) * A;
  const target = 8e5; // m³ (průměrná hloubka 4 m při hloubce u hráze 20 m)
  const fit = fitBathymetry(f, { volume, target, Dd: 20 });
  assert.ok(Math.abs(fit.volume / target - 1) < 1e-3, `objem ${fit.volume}`);
  assert.ok(fit.b > 0.15 && fit.b < 4);
  // bez výšky hráze se dopočte hloubka
  const fit2 = fitBathymetry(f, { volume, target });
  assert.ok(Math.abs(fit2.volume / target - 1) < 1e-3);
});

test('říční síť: povodí nad profilem a strom přítoků', () => {
  // 0←1←2 (hlavní tok A), 3→1 (přítok B), 4→3 (přítok C do B), 5 jinde
  const N = 6;
  const buf = new ArrayBuffer(4 + N * 4 * 6);
  const dv = new DataView(buf); dv.setInt32(0, N, true);
  const put = (k, arr, f) => arr.forEach((v, i) => dv[f](4 + (k * N + i) * 4, v, true));
  put(0, [-1, 0, 1, 1, 3, -1], 'setInt32');       // next
  put(1, [0, 0, 0, 1, 2, 3], 'setInt32');         // tok
  put(2, [100, 100, 100, 100, 100, 100], 'setFloat32');
  put(3, [1, 2, 3, 4, 5, 6], 'setFloat32');       // vlastní plocha
  put(4, [0, 0, 0, 100, 200, 900], 'setInt32');
  put(5, [0, 100, 200, 150, 250, 900], 'setInt32');
  const net = decodeNet(buf, { id: [1, 2, 3, 4], n: ['A', 'B', 'C', ''], r: [-1, 0, 1, -1] });
  assert.deepEqual([...upstreamOf(net, 1)].sort(), [1, 2, 3, 4]);
  assert.equal(net.upArea[1], 2 + 3 + 4 + 5);
  assert.equal(net.strahler[1], 2); // soutok dvou toků 1. řádu (úseky 2 a 3)
  assert.equal(net.strahler[3], 1); // pokračování toku bez dalšího soutoku řád nemění
  const s = tributarySummary(net, 1);
  assert.equal(s.total, 14);
  assert.equal(s.roots[0].name, 'A');
  assert.equal(s.roots[0].children[0].name, 'B');
  assert.equal(s.roots[0].children[0].area, 9);
  assert.equal(s.roots[0].children[0].children[0].name, 'C');
  const geoms = new Map([[1, [[0, 50], [0, 150]]], [2, [[0, 150], [0, 250]]]]);
  assert.equal(findDamSegment(net, geoms, [[-50, 100], [50, 100]], [0, 100]).seg, 1);
});
