import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickDamLine, pickNamedDam, damTouchesWater, valleyFloor, DAM_WATER_GAP } from '../src/core/existingDam.js';
import { a05Reference } from '../src/core/a05.js';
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

test('hráz beze jména musí přiléhat k vodní ploše nádrže (Rožmberk: jez na jiném toku)', () => {
  const rings = square({}, 0, 0, 1000).geometry.coordinates;
  assert.equal(damTouchesWater([[-20, 400], [-20, 600]], rings), true, 'hráz u břehu');
  assert.equal(damTouchesWater([[500, -300], [500, 300]], rings), true, 'osa protíná břeh');
  assert.equal(damTouchesWater([[-DAM_WATER_GAP - 40, 400], [-DAM_WATER_GAP - 40, 600]], rings), false, 'jez opodál');
});

test('údolí pod hrází: nejnižší terén 40–120 m od osy, bez jednotlivých chybných buněk', () => {
  // údolí spádu 1 % podél y, hráz v y = 500; nad hrází voda na kótě 320, pod ní terén 300 m a níž
  const W = 60, H = 200, res = 5, data = new Float32Array(W * H);
  const g = new Grid({ width: W, height: H, xmin: 0, ymax: H * res, res, data });
  for (let i = 0; i < data.length; i++) {
    const [x, y] = g.center(i);
    data[i] = Math.abs(y - 500) < 15 ? 325 : y > 500 ? 320 : 300 - (500 - y) * 0.01 + Math.abs(x - 150) * 0.2;
  }
  const line = [[0, 500], [300, 500]];
  const z = valleyFloor(g, line);
  // osa údolí 120 m pod hrází je na 298,8 m; deset nejnižších buněk (5 řad po dvou) ještě na svahu dna
  assert.ok(z > 298.8 && z < 299.8, `dno údolí ~120 m pod hrází (${z.toFixed(2)})`);
  data[g.indexOf(150, 440)] = 250; // díra v DMR
  assert.ok(Math.abs(valleyFloor(g, line) - z) < 0.2, 'jedna chybná buňka výsledek nezmění');
  assert.equal(valleyFloor(g, [[5000, 5000], [5100, 5000]]), null, 'mimo rastr');
});

test('referenční objem: nekonzistentní prostory A05 → celkový objem', () => {
  assert.equal(a05Reference({ kota_zas: 300, obj_stal: 1, obj_zas: 2, obj_celk: 3 }).ref.volume, 3e6);
  const r = a05Reference({ kota_zas: 253, kota_ovl: 0, obj_stal: 1.29, obj_zas: 1.2, obj_celk: 1.29 }).ref;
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
