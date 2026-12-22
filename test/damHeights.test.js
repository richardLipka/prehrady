// Volba výšky hráze a komunikace v trvalé zátopě.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Grid } from '../src/core/grid.js';
import { computeReservoir, atLevel } from '../src/core/reservoir.js';
import { tiedCrest, heightOption, heightOptions } from '../src/core/damHeights.js';
import { floodedLines } from '../src/core/lineTracker.js';

/** Údolí tvaru V (svahy 1 : 2) stoupající k severu 1 : 50; hráz napříč v y = 0. */
function valley() {
  const g = new Grid({ width: 160, height: 300, xmin: -400, ymax: 1300, res: 5 });
  for (let i = 0; i < g.data.length; i++) { const [x, y] = g.center(i); g.data[i] = 100 + Math.abs(x) / 2 + y / 50; }
  return g;
}
const LINE = [[-300, 0], [300, 0]];

test('nejvyšší koruna, která ještě sahá do svahů na obou stranách', () => {
  const prof = [30, 12, 0, 8, 20, 18].map((z, i) => ({ s: i * 10, z }));
  assert.equal(tiedCrest(prof), 20);
  assert.equal(tiedCrest([{ s: 0, z: NaN }, ...prof]), 20);
  assert.ok(Number.isNaN(tiedCrest([{ s: 0, z: NaN }])));
});

for (const type of ['fill', 'gravity', 'arch']) test(`porovnání výšek souhlasí se samostatným výpočtem (${type})`, () => {
  const grid = valley(), opt = { damHeight: 40, side: 1 };
  const big = computeReservoir(grid, LINE, opt);
  for (const h of [12, 25]) {
    const own = computeReservoir(grid, LINE, { ...opt, damType: type, damHeight: h });
    const o = heightOption({ curve: big.curve, prof: big.dam.profile, line: LINE, side: big.side, grid, type, zFoot: big.zFoot }, h, 2);
    const at = atLevel(own.curve, own.crestLevel - 2), near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol * b, `${type} ${h} m ${what}: ${a} × ${b}`);
    near(o.volume, at.volume, 0.02, 'objem nádrže');
    near(o.area, at.area, 0.02, 'plocha');
    near(o.crestLength, own.dam.crestLength, 0.01, 'délka koruny');
    near(o.dam, own.dam.body.volume, 0.01, 'objem hráze');
  }
});

test('řada výšek: roste objem i plocha, končí nejvyšší možnou hrází', () => {
  const grid = valley(), r = computeReservoir(grid, LINE, { damHeight: 40, side: 1 });
  const out = heightOptions({ curve: r.curve, prof: r.dam.profile, line: LINE, side: r.side, grid, type: 'fill', zFoot: r.zFoot }, 37.3, 1.5);
  assert.equal(out[0].h, 2); assert.equal(out.at(-1).h, 37.3);
  for (let i = 1; i < out.length; i++) assert.ok(out[i].volume > out[i - 1].volume && out[i].area > out[i - 1].area && out[i].dam > out[i - 1].dam);
});

test('silnice v zátopě: délka, hloubka, most a tunel', () => {
  // koryto 40 m široké uprostřed, hladina 10; břehy ve výšce 12
  const g = new Grid({ width: 40, height: 40, xmin: 0, ymax: 200, res: 5 }), depth = new Float32Array(1600).fill(NaN);
  for (let i = 0; i < 1600; i++) { const [x] = g.center(i); g.data[i] = x > 80 && x < 120 ? 4 : 12; if (g.data[i] < 10) depth[i] = 6; }
  const fc = (...items) => ({ features: items.map(([p, y, x0 = 0, x1 = 200]) => ({ properties: p, geometry: { type: 'LineString', coordinates: [[x0, y], [x1, y]] } })) });
  const roads = fc([{ silnice: '1' }, 20], [{ silnice: '2' }, 60], [{ silnice: '3' }, 100]);
  const run = (o) => floodedLines({ silnice: roads, zeleznice: fc(), ...o }, g, depth, 10);
  const all = run({}).roads;
  assert.equal(all.length, 3);
  assert.ok(all.every((r) => Math.abs(r.length - 40) <= 6 && Math.abs(r.maxD - 6) < 1e-6), JSON.stringify(all));
  assert.ok(all[0].x >= 75 && all[0].x <= 90, 'bod v mapě je na začátku zaplaveného úseku');
  // most s konci na březích je suchý, most začínající pod hladinou ne; tunel je suchý vždy
  assert.deepEqual(run({ most: fc([{}, 20, 70, 130], [{}, 60, 90, 130]), tunel: fc([{}, 100, 85, 115]) }).roads.map((r) => r.id), ['silnice:silnice 2']);
});
