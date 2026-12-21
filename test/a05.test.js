import { test } from 'node:test';
import assert from 'node:assert/strict';
import { interpretA05, a05Reference } from '../src/core/a05.js';
import { exposedBed, flattenWater } from '../src/core/waterLevel.js';

test('A05: obvyklý výklad (zásobní = přírůstek nad stálým nadržením)', () => {
  // 50 ha při 300 m, 60 ha při 302 m: přírůstek 1,1 mil. m³ odpovídá ploše
  const I = a05Reference({ kota_stal: 300, kota_zas: 302, kota_ovl: 303, obj_stal: 2, obj_zas: 1.1, obj_celk: 3.75, pl_stal: 50, pl_zas: 60, pl_ovl: 70 });
  assert.equal(I.hyp, 'inc');
  assert.equal(I.ref.level, 302);
  assert.ok(Math.abs(I.ref.volume - 3.1e6) < 1);
  assert.equal(I.second.key, 'stal');
  assert.equal(I.notes.length, 0);
});

test('A05: zásobní prostor uvedený jako celkový objem při své kótě (Hostivař)', () => {
  const I = interpretA05({ kota_stal: 246.6, kota_zas: 248.6, kota_ovl: 248.6, obj_stal: 1.31, obj_zas: 2.15, obj_celk: 2.15, pl_stal: 34.9, pl_zas: 43.8, pl_ovl: 46.8 });
  assert.equal(I.hyp, 'cum');
  assert.ok(I.points.every((p) => p.volumeOk || p.volume == null));
});

test('A05: celkový objem patří ke kótě zásobního prostoru (Brno)', () => {
  const R = a05Reference({ kota_stal: 224, kota_zas: 230, kota_ovl: 231, obj_stal: 7.6, obj_zas: 10.8, obj_celk: 18.4, pl_ovl: 259 });
  assert.equal(R.hyp, 'celk=zas');
  assert.ok(!R.points.some((p) => p.key === 'ovl' && p.volume != null), 'objem retence není znám');
});

test('A05: fyzikálně nemožný objem je nespolehlivý (Bezdrev)', () => {
  // 5,63 mil. při 381,7 m a 5,75 mil. při 382,9 m s plochou 380–520 ha nejde dohromady
  const I = interpretA05({ kota_stal: 381.7, kota_zas: 382.9, kota_ovl: 382.9, obj_stal: 5.63, obj_zas: 5.75, obj_celk: 5.75, pl_stal: 383.5, pl_zas: 524.5, pl_ovl: 524 });
  const st = I.points.find((p) => p.key === 'stal');
  assert.equal(st.volumeOk, false);
  assert.ok(I.notes.some((n) => /stálé nadržení/.test(n)));
});

test('A05: nádrž snímkovaná při nízké hladině → kalibrace na stálé nadržení (Plumlov)', () => {
  const n = { kota_stal: 266.8, kota_zas: 274, kota_ovl: 276.9, obj_stal: 0.35, obj_zas: 2.73, obj_celk: 4.712, pl_ovl: 68 };
  assert.equal(a05Reference(n).ref.level, 274);
  const R = a05Reference(n, 267.04, 55.7e4);
  assert.equal(R.ref.level, 266.8);
  assert.ok(Math.abs(R.ref.volume - 0.35e6) < 1);
});

test('obnažené dno stoupá od vody, blok jiné hladiny je vodorovný', () => {
  const W = 60, H = 30, z = new Float32Array(W * H).fill(100), sel = new Uint8Array(W * H).fill(1);
  // vlevo voda 100 m; vpravo nahoře blok vody o 1,6 m výš; vpravo dole obnažené dno (svah)
  for (let r = 0; r < 15; r++) for (let c = 30; c < W; c++) z[r * W + c] = 101.6 + ((r * 7 + c * 13) % 5) * 0.05;
  for (let r = 15; r < H; r++) for (let c = 30; c < W; c++) z[r * W + c] = 100 + (c - 29) * 0.25;
  for (let c = 30; c < W; c++) sel[14 * W + c] = 0; // oddělené (např. ostrov / mimo polygon)
  const bed = exposedBed(z, sel, W, 100, 1);
  assert.ok(bed, 'obnažené dno nalezeno');
  assert.equal(bed[5 * W + 50], 0, 'blok vody se zarovná');
  assert.equal(bed[25 * W + 55], 1, 'svah zůstane terénem');
  const fw = flattenWater(z, sel, { width: W, zs: 100 });
  assert.ok(fw.bed > 0 && fw.depth[25 * W + 55] === 0 && fw.depth[5 * W + 50] > 0);
  assert.equal(flattenWater(z, sel, { width: W, zs: 100, keepBed: false }).bed, 0);
});
