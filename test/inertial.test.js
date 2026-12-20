import { test } from 'node:test';
import assert from 'node:assert/strict';
import { InertialSolver } from '../src/core/inertial.js';
import { froehlich2008, peakOutflowEstimates, breachHydrograph } from '../src/core/breach.js';
import { mzp, simulateFilling, fillDaysFromMean } from '../src/core/inflow.js';

test('2D inertial: zachování hmoty v uzavřené oblasti (protržení na rovině)', () => {
  const W = 200, H = 60, dx = 5;
  const z = new Float32Array(W * H);
  const h = new Float32Array(W * H);
  for (let r = 0; r < H; r++) for (let c = 0; c < 50; c++) h[r * W + c] = 10;
  const s = new InertialSolver({ z, width: W, height: H, dx, h, boundary: 'closed', manning: 0.03 });
  const V0 = s.totalVolume();
  for (const _ of s.run(120, 60)) { /* simulace */ }
  const V1 = s.totalVolume();
  assert.ok(Math.abs(V1 - V0) / V0 < 1e-4, `objem ${V0} -> ${V1}`);
  // čelo vlny postoupilo: Ritterovo řešení (bez tření) dává čelo 2·√(g·h0)·t ≈ 2380 m,
  // s třením a bez konvektivního členu méně – ověřujeme řádově
  let front = 0;
  for (let c = 0; c < W; c++) if (s.h[30 * W + c] > 0.01) front = c;
  const dist = (front - 50) * dx;
  assert.ok(dist > 300 && dist < 2500, `čelo ${dist} m`);
  // symetrie napříč (řádky shodné)
  assert.ok(Math.abs(s.h[10 * W + 80] - s.h[50 * W + 80]) < 1e-4);
});

test('2D inertial: otevřená hranice odvádí vodu ze svahu', () => {
  const W = 100, H = 20, dx = 10;
  const z = new Float32Array(W * H);
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) z[r * W + c] = 10 - 0.01 * c * dx;
  const h = new Float32Array(W * H);
  for (let r = 5; r < 15; r++) for (let c = 0; c < 20; c++) h[r * W + c] = 2;
  const s = new InertialSolver({ z, width: W, height: H, dx, h, boundary: 'open' });
  const V0 = s.totalVolume();
  for (const _ of s.run(3600, 600)) { /* */ }
  const V1 = s.totalVolume();
  assert.ok(s.outflowVolume > 0.3 * V0);
  assert.ok(Math.abs(V0 - V1 - s.outflowVolume) / V0 < 0.02, `bilance ${V0} ${V1} ${s.outflowVolume}`);
});

test('Froehlich 2008 a regresní kulminace dávají řádově shodné hodnoty', () => {
  const p = froehlich2008({ volume: 10e6, height: 25 });
  assert.ok(p.avgWidth > 50 && p.avgWidth < 200, `B=${p.avgWidth}`);
  assert.ok(p.failureTime > 600 && p.failureTime < 4 * 3600, `tf=${p.failureTime}`);
  const est = Object.values(peakOutflowEstimates(10e6, 25));
  const mx = Math.max(...est), mn = Math.min(...est);
  assert.ok(mn > 1000 && mx < 20000 && mx / mn < 5, est.join(', '));
});

test('hydrogram průlomu: kulminace v rozsahu regresí, objem se vyprázdní', () => {
  // prizmatická nádrž: A = 1 km² konstantní, hladina 125, pata 100
  const h = [], area = [], volume = [];
  for (let x = 100; x <= 126; x += 0.5) { h.push(x); area.push(1e6); volume.push((x - 100) * 1e6); }
  const curve = { h, area, volume };
  const p = froehlich2008({ volume: 25e6, height: 25 });
  const hg = breachHydrograph({ curve, level: 125, crest: 126, foot: 100, ...p, bottomWidth: p.bottomWidth, sideSlope: p.sideSlope, failureTime: p.failureTime, duration: 12 * 3600 });
  const est = peakOutflowEstimates(25e6, 25);
  assert.ok(hg.peak.Q > 0.3 * est['Froehlich 1995'] && hg.peak.Q < 3 * est['Froehlich 1995'], `Qp=${hg.peak.Q} vs ${est['Froehlich 1995']}`);
  assert.ok(hg.H[hg.H.length - 1] < 105);
});

test('plnění nádrže a MZP', () => {
  const md = { 330: 0.2, 355: 0.1, 364: 0.05 };
  assert.ok(Math.abs(mzp(md) - 0.15) < 1e-9);
  const q = new Array(2000).fill(1); // 1 m³/s
  const r = simulateFilling({ q, start: 0, target: 86400 * 100, release: 0, evapMm: 0 });
  assert.equal(r.days, 100);
  assert.ok(Math.abs(fillDaysFromMean(86400 * 100, 1) - 100) < 1e-9);
});
