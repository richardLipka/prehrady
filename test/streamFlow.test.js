// Průtok do nádrže: součet toků nad hrází a výběr stanic, které tok nádrže opravdu měří.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { derive, decodeNet, addRunoff, downstreamOf, stationsOn, nearestSegment, tributarySummary, upstreamOf } from '../src/core/riverNet.js';
import { usableStations, streamCharacteristics } from '../src/core/inflow.js';
import { isLocalStream } from '../src/data/hydro.js';
import { toJtsk } from '../src/core/crs.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} ≠ ${b}`);
// hlavní tok 0 → 1 → 2 → 3 (A), přítok 4 → 1 (B); souběžný tok 5 (C) 2 km vedle
const small = () => derive({
  N: 6, next: Int32Array.from([1, 2, 3, -1, 1, -1]), tok: Int32Array.from([0, 0, 0, 0, 1, 2]), tokName: ['Alfa', 'Beta', 'Gama'],
  area: Float32Array.from([10, 10, 10, 100, 20, 30]), len: Float32Array.from([900, 900, 900, 900, 900, 900]),
  mx: Int32Array.from([0, 0, 0, 0, 1000, 2000]), my: Int32Array.from([3000, 2000, 1000, 0, 2500, 1500]),
});
const runoff = (q, points = []) => {
  const buf = new ArrayBuffer(8 + 2 * q.length + 8 * points.length), dv = new DataView(buf);
  dv.setInt32(0, q.length, true); q.forEach((v, i) => dv.setUint16(4 + 2 * i, v, true));
  dv.setInt32(4 + 2 * q.length, points.length, true);
  points.forEach(([i, v], k) => { dv.setInt32(8 + 2 * q.length + 8 * k, i, true); dv.setFloat32(12 + 2 * q.length + 8 * k, v, true); });
  return buf;
};

test('Qa toků je součet odtoku ze všech úseků nad nimi', () => {
  const net = addRunoff(small(), runoff([1000, 1000, 1000, 1000, 500, 800], [[2, -0.05]])); // 10 a 5 l/s/km², odběr 50 l/s
  near(net.upQ[1], 0.1 + 0.1 + 0.1, 1e-9); near(net.upQ[2], 0.35, 1e-6);
  const s = tributarySummary(net, 1);
  near(s.qa, 0.3, 1e-9); near(s.toks.get(1).qa, 0.1, 1e-9, 'přítok B');
  const ch = streamCharacteristics(s.qa / s.total, 40);
  near(ch.qa, 0.3, 1e-9); assert.ok(ch.mdenni[330] > ch.mdenni[355]);
});

test('stanice na jiném toku se nenabídne, i když je nejblíž', () => {
  const net = small(), st = [
    { id: 'cizi', tok: 'Gama', x: 2000, y: 1500, qa: 1, plocha: 40 },
    { id: 'pod', tok: 'Alfa', x: 30, y: 1000, qa: 1, plocha: 50 },
    { id: 'daleko', tok: 'Alfa', x: 0, y: 10, qa: 1, plocha: 150 },
    { id: 'pritok', tok: 'Beta', x: 1000, y: 2480, qa: 1, plocha: 20 },
  ];
  const down = downstreamOf(net, 1, 120);
  assert.deepEqual(down, [2], 'dál už je povodí moc velké');
  const on = stationsOn(net, st, [...upstreamOf(net, 1), ...down], new Map());
  assert.deepEqual(on.map((s) => s.id).sort(), ['pod', 'pritok']);
  assert.deepEqual(usableStations(on, 40).map((s) => s.id), ['pod', 'pritok']);
  assert.deepEqual(usableStations(on, 40, (id) => id === 'pritok').map((s) => s.id), ['pritok', 'pod'], 'denní řada má přednost');
  assert.deepEqual(usableStations(on, 400), []);
  assert.equal(nearestSegment(net, [1900, 1400]), 5);
});

test('plocha povodí: potok uvnitř dílčího povodí nedostane plochu velké řeky', () => {
  const ws = { a: 12, asum: 340, tok: 'Mže' };
  assert.equal(isLocalStream(ws, 1, ''), true); assert.equal(isLocalStream(ws, 5, 'Lomský potok'), true);
  assert.equal(isLocalStream(ws, 335, 'Mže'), false); assert.equal(isLocalStream(ws, 8, 'Mže'), false, 'povodí v zahraničí');
  assert.equal(isLocalStream({ a: 12, asum: 12, tok: 'Potok' }, 7, 'Potok'), true, 'pramenné povodí');
  assert.equal(isLocalStream(null, 7, 'x'), false);
});

test('součet toků souhlasí s měřenými stanicemi ČHMÚ', () => {
  const ab = (p) => { const b = readFileSync(new URL('../public/data/' + p, import.meta.url)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); };
  const json = (p) => JSON.parse(readFileSync(new URL('../public/data/' + p, import.meta.url)));
  const net = addRunoff(decodeNet(ab('toky/sit.bin'), json('toky/toky.json')), ab('toky/odtok.bin')), err = [];
  for (const s of json('stanice.json').filter((q, i) => q.qa > 0 && q.plocha > 50 && i % 4 === 0)) {
    const [x, y] = toJtsk(s.lon, s.lat);
    let best = -1, bd = 1500;
    for (let i = 0; i < net.N; i++) { const d = Math.hypot(net.mx[i] - x, net.my[i] - y); if (d < bd && Math.abs(net.upArea[i] / s.plocha - 1) < 0.1) { bd = d; best = i; } }
    if (best >= 0) err.push(Math.abs(s.plocha * net.upQ[best] / net.upArea[best] / s.qa - 1));
  }
  err.sort((a, b) => a - b);
  assert.ok(err.length > 60); assert.ok(err[err.length >> 1] < 0.08, `medián ${err[err.length >> 1]}`);
});
