import test from 'node:test';
import assert from 'node:assert/strict';
import { Grid } from '../src/core/grid.js';
import { damFromWaterBody, pickWaterBody } from '../src/core/damFromWater.js';

// Údolí klesající k jihu (y), rybník 400 × 300 m s hladinou 100 m; jižní břeh drží hráz,
// pod ní terén spadne o 6 m. Ostatní břehy jsou přirozené svahy.
function pond() {
  const g = new Grid({ width: 200, height: 200, xmin: 0, ymax: 1000, res: 5 });
  for (let r = 0; r < g.height; r++) for (let c = 0; c < g.width; c++) {
    const [x, y] = g.center(r * g.width + c);
    let z = 100 + Math.abs(x - 500) * 0.03 + (y - 500) * 0.01; // údolí, mírný sklon k jihu
    const inPond = x > 300 && x < 700 && y > 400 && y < 700;
    if (inPond) z = 100;
    else if (y <= 400 && y > 380 && x > 290 && x < 710) z = 102;                // koruna hráze
    else if (y <= 380 && x > 250 && x < 750) z = Math.min(z, 94 + (380 - y) * -0.005); // pod hrází
    else z = Math.max(z, 101);                                                  // svahy nad hladinou
    g.data[r * g.width + c] = z;
  }
  return g;
}
const ring = [[300, 400], [700, 400], [700, 700], [300, 700], [300, 400]];

test('hráz rybníka z vodní plochy: jižní břeh, hladina, pokles za hrází', () => {
  const r = damFromWaterBody(pond(), [ring]);
  assert.ok(r, 'hráz nalezena');
  assert.ok(Math.abs(r.zs - 100) < 0.01);
  assert.ok(r.drop > 5);
  for (const [x, y] of r.line) assert.ok(y < 400 && y > 375 && x > 290 && x < 710, `bod osy ${x},${y} mimo hráz`);
  assert.ok(r.length >= 350 && r.length <= 430, `délka ${r.length}`);
  // opačná orientace prstence dá stejný výsledek
  const r2 = damFromWaterBody(pond(), [[...ring].reverse()]);
  assert.ok(Math.abs(r2.length - r.length) <= 10);
});

test('výběr vodní plochy: shoda jména má přednost před velikostí', () => {
  const sq = (x, y, s) => [[[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]]];
  const fc = { features: [
    { properties: { jmeno: 'Velký rybník' }, geometry: { type: 'Polygon', coordinates: sq(0, 0, 500) } },
    { properties: { jmeno: 'Dářko' }, geometry: { type: 'Polygon', coordinates: sq(600, 0, 200) } },
  ] };
  assert.equal(pickWaterBody(fc, { nazev: 'Velké Dářko', x: 550, y: 100 })[0][0][0], 600);
  assert.equal(pickWaterBody(fc, { nazev: 'Jiný', x: 550, y: 100 })[0][0][0], 0);
});
