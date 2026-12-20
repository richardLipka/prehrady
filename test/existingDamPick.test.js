import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickDamLine, pickNamedDam, referenceVolume } from '../src/core/existingDam.js';
import { pickWaterBody } from '../src/core/damFromWater.js';
import { applyPatch } from '../src/data/demProvider.js';
import { Grid } from '../src/core/grid.js';

const line = (props, pts) => ({ type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: pts } });
const square = (props, x0, y0, s) => ({ type: 'Feature', properties: props, geometry: { type: 'Polygon', coordinates: [[[x0, y0], [x0 + s, y0], [x0 + s, y0 + s], [x0, y0 + s], [x0, y0]]] } });

test('hráz se jménem nádrže má přednost před bližším jezem', () => {
  const fc = { features: [
    line({ jmeno: null, typvod_p: 'jez' }, [[0, 0], [60, 0]]),
    line({ jmeno: 'Nýrsko', typvod_p: 'přehradní hráz' }, [[0, 2700], [300, 2700]]),
  ] };
  assert.equal(pickDamLine(fc, 0, 0).line[0][1], 0);
  const d = pickDamLine(fc, 0, 0, 'VD Nýrsko');
  assert.equal(d.line[0][1], 2700);
  assert.ok(d.named);
  assert.equal(pickNamedDam({ features: [fc.features[0]] }, 0, 0, 'Nýrsko'), null);
});

test('referenční objem: nekonzistentní prostory A05 → celkový objem', () => {
  assert.equal(referenceVolume({ kota_zas: 300, obj_stal: 1, obj_zas: 2, obj_celk: 3 }).volume, 3e6);
  const r = referenceVolume({ kota_zas: 253, kota_ovl: 0, obj_stal: 1.29, obj_zas: 1.2, obj_celk: 1.29 });
  assert.equal(r.volume, 1.29e6);
  assert.equal(r.level, 253);
  assert.match(r.what, /odporují/);
});

test('vodní plocha: jméno platí i 2 km od bodu A05, koryto řeky má nižší přednost', () => {
  const fc = { features: [
    square({ jmeno: null, typ_vp_p: 'ostatní vodní plocha' }, -50, -50, 1000),
    square({ jmeno: 'Nýrsko', typ_vp_p: 'přehradní nádrž' }, 0, 2000, 500),
  ] };
  assert.equal(pickWaterBody(fc, { nazev: 'Nýrsko', x: 0, y: 0 })[0][0][1], 2000);
  const fc2 = { features: [square({ jmeno: null, typ_vp_p: 'ostatní vodní plocha' }, -50, -50, 1000), square({ jmeno: null, typ_vp_p: 'rybník' }, 100, 100, 100)] };
  assert.equal(pickWaterBody(fc2, { nazev: 'X', x: 150, y: 150 })[0][0][0], 100);
});

test('záplata raise zvedá terén, nezahlubuje', () => {
  const g = new Grid({ width: 2, height: 1, xmin: 0, ymax: 5, res: 5, data: Float32Array.from([250, 260]) });
  const p = new Grid({ width: 2, height: 1, xmin: 0, ymax: 5, res: 5, data: Float32Array.from([253, 253]) });
  applyPatch(g, { grid: p, zs: 0, raise: true });
  assert.deepEqual([...g.data], [253, 260]);
});
