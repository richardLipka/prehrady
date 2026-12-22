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

/** Koryto o jednom řádku mezi stěnami – 1D úloha ve 2D řešiči. */
function channel(z, h, o) {
  const W = z.length, Z = new Float32Array(3 * W).fill(NaN), D = new Float32Array(3 * W);
  Z.set(z, W); D.set(h, W);
  const s = new InertialSolver({ z: Z, h: D, width: W, height: 3, ...o });
  return { s, h: s.h.subarray(W, 2 * W), q: (i) => s.qx[W + 1 + i] };
}

test('2D inertial: z nádrže přepadá nejvýš kritický průtok, ať je jakkoli hluboká', () => {
  const H = 8, sill = 60, W = 110;
  for (const deep of [5, 60]) {
    const z = Float32Array.from({ length: W }, (_, i) => (i < sill ? -deep : i < sill + 3 ? 0 : -deep - 30));
    const { s, h, q } = channel(z, z.map((v, i) => (i < sill ? H - v : 0)), { dx: 20, manning: 0.03 });
    let Q = 0, E = 0, n = 0;
    while (s.t < 900) {
      s.step(2);
      for (let i = 0; i < 30; i++) h[i] = H + deep; // vzdálená část nádrže drží hladinu
      if (s.t > 600) { Q += q(sill); E += h[sill - 1] - deep; n++; }
    }
    const c = Q / n / (Math.sqrt(9.81) * (E / n) ** 1.5); // teorie (2/3)^1,5 = 0,544
    assert.ok(c > 0.48 && c < 0.56, `nádrž ${deep} m pod korunou: q = ${c.toFixed(3)}·√g·H^1,5`);
  }
});

test('2D inertial: členitý suchý terén – hloubky nezáporné bez ořezávání, objem zachován', () => {
  const W = 90, H = 50, dx = 20, dam = 30;
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const z = new Float32Array(W * H), h = new Float32Array(W * H);
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
    const i = r * W + c, side = Math.abs(r - 25) * 1.5;
    if (c < dam) { z[i] = 100 + side; h[i] = Math.max(0, 125 - z[i]); } // nádrž hluboká 25 m
    else z[i] = c === dam ? 130 : 100 - (c - dam) * 1.2 + side + 10 * rnd(); // údolí 6 % se skoky až 10 m
  }
  const s = new InertialSolver({ z, width: W, height: H, dx, h, boundary: 'closed', manning: 0.045 });
  s.addBreach({ cells: [23, 24, 25, 26, 27].map((r) => r * W + dam), zEnd: [101, 100, 100, 100, 101], tf: 60 });
  const V0 = s.totalVolume();
  let min = 0;
  while (s.t < 1800) { s.step(); for (const v of s.h) if (v < min) min = v; }
  assert.equal(min, 0);
  assert.equal(s.massError, 0, 'záporná hloubka se musela oříznout');
  assert.ok(Math.abs(s.totalVolume() - V0) / V0 < 1e-5, `objem ${V0} -> ${s.totalVolume()}`);
  assert.ok(s.h.subarray(25 * W + 80, 25 * W + 90).some((v) => v > 0.5), 'voda došla na konec údolí');
});

test('2D inertial: čelo vlny na suchu nekmitá', () => {
  const W = 400, mid = 200; // nádrž 2 km: vlna odražená od jejího konce se do 240 s k hrázi nevrátí
  const { s, h } = channel(new Float32Array(W), Float32Array.from({ length: W }, (_, i) => (i < mid ? 10 : 0)), { dx: 10, manning: 0.045, boundary: 'closed' });
  const wet = new Uint8Array(W);
  while (s.t < 240) {
    s.step();
    for (let i = mid; i < W; i++) {
      assert.ok(h[i] <= h[i - 1] + 1e-3, `t ${s.t.toFixed(0)} s: hloubka k čelu roste (${h[i - 1].toFixed(3)} → ${h[i].toFixed(3)} m)`);
      if (h[i] > 0.01) wet[i] = 1; else assert.ok(!wet[i], `t ${s.t.toFixed(0)} s: buňka ${i} za čelem vyschla`);
    }
  }
  assert.ok(wet[mid + 80], 'čelo došlo aspoň 800 m od hráze');
});

test('2D inertial: bystřinné koryto se ustálí a nekmitá', () => {
  // nejhorší případ pro stabilitu: krok určuje sama voda ve strmém korytě (nádrž už je prázdná)
  const W = 200, H = 5, dx = 20, S = 0.02, n = 0.03, q0 = 40;
  const hn = (q0 * n / Math.sqrt(S)) ** 0.6; // normálová hloubka, Fr = 1,9
  const z = new Float32Array(W * H);
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
    z[r * W + c] = r === 0 || r === H - 1 || c === 0 ? NaN : (W - c) * dx * S + 0.1 * Math.sin(2.1 * c + r);
  }
  const s = new InertialSolver({ z, width: W, height: H, dx, manning: n });
  for (const r of [1, 2, 3]) s.addSource(r * W + 1, () => q0 * dx);
  const cells = [60, 100, 140].map((c) => 2 * W + c), sum = [0, 0, 0], sq = [0, 0, 0];
  let k = 0;
  while (s.t < 1500) {
    s.step();
    if (s.t > 1200) { cells.forEach((i, j) => { sum[j] += s.h[i]; sq[j] += s.h[i] ** 2; }); k++; }
  }
  for (let j = 0; j < 3; j++) {
    const m = sum[j] / k, sd = Math.sqrt(Math.max(0, sq[j] / k - m * m));
    assert.ok(sd < 0.01 * m, `hloubka kolísá o ${(100 * sd / m).toFixed(1)} %`);
    assert.ok(m > hn && m < 1.8 * hn, `hloubka ${m.toFixed(2)} m, normálová ${hn.toFixed(2)} m`);
  }
});

test('2D inertial: volný okraj vodu nevzdouvá, odtéká se sklonem údolí', () => {
  const W = 100, dx = 10, n = 0.045, q0 = 7;
  for (const S of [0.01, 0.03]) { // říční a bystřinné proudění
    const { s, h } = channel(Float32Array.from({ length: W }, (_, i) => (i ? (W - i) * dx * S : NaN)), new Float32Array(W), { dx, manning: n });
    s.addSource(W + 1, () => q0 * dx);
    while (s.t < 1500) s.step();
    const hn = Math.max((q0 * n / Math.sqrt(S)) ** 0.6, (q0 / Math.sqrt(9.81)) ** (2 / 3)); // rovnoměrné proudění, nejvýš Fr = 1
    for (const i of [W - 1, W - 2, W - 5, W - 30]) assert.ok(Math.abs(h[i] / hn - 1) < 0.05, `sklon ${S}, ${W - i} buněk od okraje: ${h[i].toFixed(2)} m, rovnoměrné proudění ${hn.toFixed(2)} m`);
  }
});

/** Údolí k východu (spád 1 %, svahy 10 %), řeka v řádku 10; kde je abroad(c, r), výšky chybí. */
function valleyAtBorder(abroad, o) {
  const W = 120, H = 21, dx = 20, z = new Float32Array(W * H), h = new Float32Array(W * H);
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
    const i = r * W + c;
    z[i] = abroad(c, r) ? NaN : 100 - 0.01 * c * dx + 0.1 * Math.abs(r - 10) * dx;
    if (c < 20) h[i] = Math.max(0, 108 - z[i]) || 0;
  }
  const s = new InertialSolver({ z, h, width: W, height: H, dx, ...o }), V0 = s.totalVolume();
  while (s.t < 3600) s.step();
  let beyond = 0;
  for (const V of s.beyond.values()) beyond += V;
  assert.ok(Math.abs(V0 - s.totalVolume() - s.outflowVolume) < 1e-5 * V0, `bilance ${V0} = ${s.totalVolume()} + ${s.outflowVolume}`);
  return { left: s.totalVolume() / V0, beyond: beyond / V0, deep: Math.max(...[60, 65, 69].map((c) => s.hmax[10 * W + c])) };
}

test('2D inertial: státní hranice není hráz – údolím, které vede přes ni, voda odteče', () => {
  const open = valleyAtBorder((c) => c >= 70), wall = valleyAtBorder((c) => c >= 70, { boundary: 'closed' });
  assert.ok(open.beyond > 0.8 && open.left < 0.2, JSON.stringify(open));
  assert.ok(wall.beyond === 0 && wall.left > 0.9999, JSON.stringify(wall));
  assert.ok(open.deep < 0.7 * wall.deep, `hloubka u hranice ${open.deep.toFixed(1)} m, u stěny ${wall.deep.toFixed(1)} m`);
});

test('2D inertial: řeka podél státní hranice zůstává v údolí, chybí jen protější svah', () => {
  const along = valleyAtBorder((c, r) => r > 11 && c > 30);
  assert.equal(along.beyond, 0);
  assert.ok(along.left < 0.2, JSON.stringify(along)); // odteče údolím přes kraj sítě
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
