import { test } from 'node:test';
import assert from 'node:assert/strict';
import { distanceToShore, geodesicDistance, shapeFields, fitBathymetry, fitBathymetry2, riverShape, valleyShape, drainShape } from '../src/core/bathymetry.js';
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

test('u hráze je nádrž nejhlubší: líc hráze není břeh a údolnice dojde až k ní', () => {
  // nádrž 200 × 40 buněk, hráz na levém okraji, údolí ji přetíná u severního břehu (řádek 8)
  const W = 202, H = 42, m = new Uint8Array(W * H);
  for (let r = 1; r < H - 1; r++) for (let c = 1; c < W - 1; c++) m[r * W + c] = 1;
  const dam = []; for (let r = 0; r < H; r++) dam.push(r * W);
  const f0 = shapeFields(m, W, H, dam), from = 8 * W + 1;
  assert.ok(f0.s[20 * W + 1] > 0.9, `uprostřed hráze plná hloubka (${f0.s[20 * W + 1]})`);
  assert.ok(f0.s[W + 1] < 0.3 && f0.s[W + 100] < 0.1, 'u bočního břehu mělko');
  assert.ok(f0.s[20 * W + 200] < 0.3, 'na opačném konci je břeh');
  assert.ok(f0.s[from] < 0.5);
  const f = drainShape(valleyShape(f0, W, H, from), W, H);
  const { depth, Dd } = fitBathymetry(f, { volume: (d) => d.reduce((a, v) => a + v, 0) * 25, target: 8e5, Dd: 20 });
  assert.ok(depth[from] > 0.98 * Dd, `v údolí plná hloubka (${depth[from]} z ${Dd})`);
  // příčný tvar bez prohlubní: z každé buňky vede k údolí cesta, na níž s neklesne
  const seen = new Uint8Array(W * H), q = [from]; seen[from] = 1;
  while (q.length) {
    let k = 0; for (let i = 1; i < q.length; i++) if (f.s[q[i]] > f.s[q[k]]) k = i;
    const i = q.splice(k, 1)[0];
    for (const dr of [-W, 0, W]) for (const dc of [-1, 0, 1]) {
      const j = i + dr + dc;
      if (!m[j] || seen[j]) continue;
      assert.ok(f.s[j] <= f.s[i] + 1e-6 || q.some((x) => f.s[x] >= f.s[j] - 1e-6), `prohlubeň v buňce ${j}`);
      seen[j] = 1; q.push(j);
    }
  }
  // hráz kolem celé nádrže: břeh se nemá od čeho měřit, zůstane vzdálenost od okraje vody
  const ring = []; for (let i = 0; i < W * H; i++) if (!m[i]) ring.push(i);
  assert.ok(shapeFields(m, W, H, ring).delta[W + 1] <= 1.01);
});

test('dno podle osy toku a kalibrace na dva objemy', () => {
  const W = 202, H = 42, m = new Uint8Array(W * H);
  for (let r = 1; r < H - 1; r++) for (let c = 1; c < W - 1; c++) m[r * W + c] = 1;
  const dam = []; for (let r = 0; r < H; r++) dam.push(r * W);
  // tok u severního břehu (řádek 8), ne ve středu vodní plochy
  const river = new Uint8Array(W * H); for (let c = 1; c < W - 1; c++) river[8 * W + c] = 1;
  const f = riverShape(shapeFields(m, W, H, dam), m, W, H, river);
  const fit = fitBathymetry(f, { volume: (d) => d.reduce((a, v) => a + v, 0) * 25, target: 8e5, Dd: 20 });
  // v každém příčném řezu je nejhlubší místo na toku
  for (const c of [20, 100, 180]) {
    let best = -1, dm = -1;
    for (let r = 1; r < H - 1; r++) if (fit.depth[r * W + c] > dm) { dm = fit.depth[r * W + c]; best = r; }
    assert.equal(best, 8, `řez ${c}`);
  }
  // druhý objem: objem v první polovině délky (u hráze) určí podélný exponent a
  const half = (d) => { let v = 0; for (let r = 0; r < H; r++) for (let c = 0; c < 101; c++) v += d[r * W + c]; return v * 25; };
  const vol = (d) => d.reduce((a, v) => a + v, 0) * 25;
  const truth = fitBathymetry(f, { volume: vol, target: 8e5, Dd: 20, a: 2 });
  const f2 = fitBathymetry2(f, { volume: vol, target: 8e5, Dd: 20, volume2: half, target2: half(truth.depth), free: 'a' });
  assert.ok(Math.abs(f2.a - 2) < 0.1, `a = ${f2.a}`);
  assert.ok(Math.abs(f2.err2) < 0.01);
  assert.ok(Math.abs(f2.volume / 8e5 - 1) < 1e-3);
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
