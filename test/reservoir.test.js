import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Grid } from '../src/core/grid.js';
import { computeReservoir, atLevel, depthAt, levelForVolume } from '../src/core/reservoir.js';

// Syntetické údolí: dno stoupá k severu se sklonem 1 %, svahy 1:10.
//   z = 100 + 0.01·y + 0.1·|x|   (hráz v ose y = 0)
// Pro hladinu 100 + d je zátopa trojúhelník: A = 1000·d², V = 1000·d³/3.
function valley(res = 1) {
  const xmin = -400, xmax = 400, ymin = -300, ymax = 1600;
  const width = (xmax - xmin) / res, height = (ymax - ymin) / res;
  const g = new Grid({ width, height, xmin, ymax, res });
  for (let r = 0; r < height; r++) for (let c = 0; c < width; c++) {
    const x = xmin + (c + 0.5) * res, y = ymax - (r + 0.5) * res;
    g.data[r * width + c] = 100 + 0.01 * y + 0.1 * Math.abs(x);
  }
  return g;
}

test('analytické údolí: plocha a objem odpovídají A=1000d², V=1000d³/3', () => {
  const g = valley(1);
  const res = computeReservoir(g, [[-350, 0], [350, 0]], { crestLevel: 112 });
  assert.equal(res.spill, null, 'hráz zavázaná do svahů nesmí přetékat');
  assert.ok(Math.abs(res.zFoot - 100) < 0.1);
  for (const d of [4, 8, 10]) {
    const { area, volume } = atLevel(res.curve, 100 + d);
    const A = 1000 * d * d, V = (1000 * d ** 3) / 3;
    assert.ok(Math.abs(area - A) / A < 0.03, `A(${d}) = ${area} vs ${A}`);
    assert.ok(Math.abs(volume - V) / V < 0.03, `V(${d}) = ${volume} vs ${V}`);
  }
  // inverze křivky
  const h = levelForVolume(res.curve, 1000 * 8 ** 3 / 3);
  assert.ok(Math.abs(h - 108) < 0.1, `h=${h}`);
  // hloubky
  const d = depthAt(res, 110);
  assert.ok(Math.abs(d.maxDepth - 10) < 0.2);
});

test('strana nádrže se určí automaticky bez ohledu na směr kreslení hráze', () => {
  const g = valley(2);
  const a = computeReservoir(g, [[-350, 0], [350, 0]], { crestLevel: 108 });
  const b = computeReservoir(g, [[350, 0], [-350, 0]], { crestLevel: 108 });
  assert.equal(a.side, -b.side);
  const va = atLevel(a.curve, 106).volume, vb = atLevel(b.curve, 106).volume;
  assert.ok(Math.abs(va - vb) / va < 0.01);
});

test('krátká hráz: detekce obtékání (přeliv kolem zavázání)', () => {
  const g = valley(1);
  // polovina šířky údolí v ose hráze je 10·d -> hráz ±50 m přestane těsnit při d ≈ 5 m
  const res = computeReservoir(g, [[-50, 0], [50, 0]], { crestLevel: 112 });
  assert.ok(res.spill, 'musí být detekován přeliv');
  assert.ok(Math.abs(res.spill.level - 105) < 0.3, `přeliv na ${res.spill.level}`);
  assert.ok(res.maxLevel <= res.spill.level + 1e-6);
  assert.equal(res.dam.leftTied, false);
});

test('geometrie hráze: délka v koruně a max. výška', () => {
  const g = valley(1);
  const res = computeReservoir(g, [[-350, 0], [350, 0]], { crestLevel: 110 });
  // v ose y=0: z = 100 + 0.1|x| < 110  <=>  |x| < 100
  assert.ok(Math.abs(res.dam.crestLength - 200) < 3, `${res.dam.crestLength}`);
  assert.ok(Math.abs(res.dam.maxHeight - 10) < 0.2);
  assert.ok(res.dam.leftTied && res.dam.rightTied);
});
