import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hazardClass, floodIntensity, floodIntensityEnvelope, seriesAt, describeSeries } from '../src/core/hazard.js';
import { Grid } from '../src/core/grid.js';
import { createLineTracker, addLines, lineStates } from '../src/core/lineTracker.js';
import { InertialSolver } from '../src/core/inertial.js';

test('třídy ohrožení AIDR 7-3 (tab. 2)', () => {
  assert.equal(hazardClass(0, 0), 0);
  assert.equal(hazardClass(0.2, 1), 1);    // D·V 0,2 < 0,3, D < 0,3
  assert.equal(hazardClass(0.4, 1), 2);    // D < 0,5, D·V 0,4 < 0,6
  assert.equal(hazardClass(1.0, 0.5), 3);  // D < 1,2, D·V 0,5 < 0,6
  assert.equal(hazardClass(1.5, 0.5), 4);  // D < 2,0, D·V 0,75 < 1,0
  assert.equal(hazardClass(0.2, 2.5), 5);  // V > 2 → nejméně H5
  assert.equal(hazardClass(3, 1.5), 6);    // D·V 4,5 > 4
  assert.equal(hazardClass(1, 0.5, 0.9), 4, 'obálka h·v se použije místo součinu');
});

test('intenzita povodně (VÚV TGM 2023, vztah 5.1)', () => {
  assert.equal(floodIntensity(0, 3), 0);
  assert.equal(floodIntensity(1.2, 0.8), 1.2);
  assert.equal(floodIntensity(1.2, 2), 2.4);
  assert.equal(floodIntensityEnvelope(1.2, 2.4), 2.4);
});

test('průběh v bodě: příchod, kulminace, pokles, doba', () => {
  const rec = { t: [0, 60, 120, 180, 240], idx: [], val: [], vu: [], vv: [] };
  const hs = [0, 0.5, 2.0, 0.6, 0.005];
  for (const h of hs) { rec.idx.push(Uint32Array.from(h > 0.01 ? [3, 7] : [])); rec.val.push(Uint16Array.from(h > 0.01 ? [10, Math.round(h * 100)] : [])); rec.vu.push(Int16Array.from(h > 0.01 ? [0, 300] : [])); rec.vv.push(Int16Array.from(h > 0.01 ? [0, 400] : [])); }
  const s = seriesAt(rec, 7);
  assert.deepEqual(s.h, [0, 0.5, 2, 0.6, 0]);
  assert.equal(s.v[1], 5);
  const d = describeSeries(s);
  assert.equal(d.arrival, 60); assert.equal(d.tPeak, 120); assert.equal(d.peak, 2); assert.equal(d.end, 240); assert.equal(d.duration, 180);
});

test('přerušení silnice: čas, délka a hloubka z polí buněk', () => {
  const g = new Grid({ width: 10, height: 1, xmin: 0, ymax: 10, res: 10, data: new Float32Array(10) });
  const T = createLineTracker(g);
  const fc = { features: [{ properties: { silnice: '36', typsil_p: 'silnice I. třídy' }, geometry: { type: 'LineString', coordinates: [[0, 5], [100, 5]] } }] };
  assert.equal(addLines(T, fc, 'silnice'), 1);
  assert.equal(addLines(T, fc, 'silnice'), 0);
  const hmax = new Float32Array(10), cut = new Float32Array(10).fill(NaN);
  hmax[4] = 1.5; cut[4] = 600; hmax[5] = 0.8; cut[5] = 900;
  const [r] = lineStates(T, hmax, cut);
  assert.equal(r.name, 'silnice 36'); assert.equal(r.t, 600); assert.equal(r.length, 20); assert.ok(Math.abs(r.maxD - 1.5) < 1e-6);
  assert.equal(lineStates(T, hmax, cut, null, 300).length, 0);
});

test('řešič: obálky rychlosti, kulminace a doby zaplavení', () => {
  const W = 40, H = 3, z = new Float32Array(W * H), h = new Float32Array(W * H);
  for (let r = 0; r < H; r++) for (let c = 0; c < 10; c++) h[r * W + c] = 2;
  const s = new InertialSolver({ z, width: W, height: H, dx: 5, h, boundary: 'closed' });
  while (s.t < 60) s.step(1);
  const i = 1 * W + 15;
  assert.ok(s.vmax[i] > 0.5, 'voda za čelem teče');
  assert.ok(s.vxAtMax[i] > 0, 'směr k východu');
  assert.ok(s.tPeak[i] > 0 && s.wetTime[i] > 0);
  assert.ok(s.hvmax[i] >= s.vmax[i] * 0.05);
});
