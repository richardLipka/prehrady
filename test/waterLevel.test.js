import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flattenWater, shoreLevel, planarMask } from '../src/core/waterLevel.js';
import { applyPatch } from '../src/data/demProvider.js';
import { Grid } from '../src/core/grid.js';
import { computeReservoir } from '../src/core/reservoir.js';

test('zarovnání hladiny: medián, nízký blok zvednut, vysoký snížen', () => {
  const W = 10, H = 4, z = new Float32Array(W * H).fill(100), inside = new Uint8Array(W * H);
  for (let r = 1; r < 3; r++) for (let c = 1; c < 9; c++) { inside[r * W + c] = 1; z[r * W + c] = c < 3 ? 95 : c > 7 ? 103 : 99.8; }
  const fw = flattenWater(z, inside);
  assert.ok(Math.abs(fw.zs - 99.8) < 1e-5);
  assert.equal(fw.n, 16); assert.equal(fw.low, 4); assert.equal(fw.high, 2);
  const g = new Grid({ width: W, height: H, xmin: 0, ymax: H, res: 1, data: z.slice() });
  applyPatch(g, { grid: new Grid({ width: W, height: H, xmin: 0, ymax: H, res: 1, data: fw.depth }), zs: fw.zs, set: true });
  for (let i = 0; i < W * H; i++) if (inside[i]) assert.ok(Math.abs(g.data[i] - (fw.zs - 1e-3)) < 1e-4, 'voda přesně na hladině');
  assert.equal(g.data[0], 100, 'břeh nad hladinou se nemění');
});

test('zarovnání: pás hráze a část polygonu za ní zůstanou', () => {
  const W = 9, H = 3, z = new Float32Array(W * H).fill(50), inside = new Uint8Array(W * H), barrier = new Uint8Array(W * H);
  for (let r = 0; r < H; r++) { for (let c = 0; c < W; c++) inside[r * W + c] = 1; barrier[r * W + 4] = 1; }
  const fw = flattenWater(z, inside, { barrier, width: W, seed: W + 1 });
  assert.equal(fw.n, 12, 'jen 4 sloupce před hrází');
  assert.equal(fw.depth[W + 6], 0);
});

test('smíšené buňky břehu na hrubé mřížce se zvednou na hladinu', () => {
  const fine = new Grid({ width: 8, height: 8, xmin: 0, ymax: 8, res: 1, data: new Float32Array(64) });
  for (let r = 0; r < 8; r++) for (let c = 0; c < 4; c++) fine.data[r * 8 + c] = 1e-3; // voda v levé půlce
  const coarse = new Grid({ width: 4, height: 4, xmin: 0, ymax: 8, res: 2, data: new Float32Array(16).fill(20) });
  coarse.data[2] = 5; coarse.data[3] = 5; // pod hladinou (převzorkování z nižší vody), [2] sousedí s vodou
  applyPatch(coarse, { grid: fine, zs: 10, set: true });
  assert.ok(Math.abs(coarse.data[0] - (10 - 1e-3)) < 1e-4);
  assert.equal(coarse.data[2], 10, 'soused vody pod hladinou → hladina');
  assert.equal(coarse.data[3], 5, 'dál od vody beze změny');
  assert.equal(coarse.data[6], 20, 'břeh nad hladinou beze změny');
});

test('uzavřená prohlubeň (lom) se zaplaví, únik na okraj je přeliv', () => {
  // údolí V→Z, hráz ve sloupci 10, pod hrází (východ) terén o 8 m níž až k okraji
  const W = 21, H = 9, z = new Float32Array(W * H);
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) z[r * W + c] = (r === 0 || r === H - 1 ? 30 : 10) + (c > 10 ? -8 : 0);
  // lom v nádrži: dno 0 m (pod patou 10 − 1), obklopený terénem 10 m
  for (let r = 3; r <= 5; r++) for (let c = 3; c <= 5; c++) z[r * W + c] = 0;
  const g = new Grid({ width: W, height: H, xmin: 0, ymax: H * 5, res: 5, data: z });
  const dam = [[52.5, 0], [52.5, 45]];
  const a = computeReservoir(g, dam, { crestLevel: 25, seedXY: [7.5, 22.5], spillBelow: 9 });
  assert.equal(a.spill, null, 'lom není přeliv');
  assert.equal(a.maxLevel, 25);
  const at12 = a.curve.volume[a.curve.h.findIndex((h) => h >= 12)];
  assert.ok(at12 >= 9 * 25 * 12, 'objem obsahuje vodu v lomu');
  // sedlo do údolí pod hrází: řádek 0 snížen na 12 m kolem západního konce hráze → únik
  const z2 = z.slice();
  for (let c = 6; c < W; c++) z2[0 * W + c] = c > 10 ? 1 : 12;
  for (let c = 6; c <= 10; c++) z2[1 * W + c] = 12;
  const b = computeReservoir(new Grid({ width: W, height: H, xmin: 0, ymax: H * 5, res: 5, data: z2 }), [[52.5, 0.5], [52.5, 39.5]], { crestLevel: 25, seedXY: [7.5, 22.5], spillBelow: 9 });
  assert.ok(b.spill && b.spill.level <= 12.01, 'únik sedlem pod hráz je přeliv');
});

// Údolí snímkované za snížené hladiny: dno stoupá od osy (řádek 10) ke břehu, voda při
// snímkování je rovinná na 96 m, polygon ZABAGED sahá k vrstevnici 99 m.
function drawdownValley({ W = 40, H = 21, level = 96, sill = null } = {}) {
  const z = new Float32Array(W * H), inside = new Uint8Array(W * H);
  let h = 12345;
  const noise = () => { h = (h * 1103515245 + 12345) % 2147483648; return (h / 2147483648 - 0.5) * 0.12; };
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
    const i = r * W + c;
    let t = 94 + 0.6 * Math.abs(r - 10) + 0.03 * c + noise();
    if (sill && c === sill.col && Math.abs(r - 10) <= 3) t = Math.max(t, sill.z + noise() * 0.2);
    z[i] = t < level && !(sill && c === sill.col) ? level - (sill && c > sill.col ? 0.1 : 0) : t;
    if (t < 99) inside[i] = 1;
  }
  return { z, inside, W, H };
}

test('snížená hladina: voda při snímkování na hladině, obnažené dno zůstane', () => {
  const { z, inside, W } = drawdownValley();
  const zMed = [...z].filter((_, i) => inside[i]).sort((a, b) => a - b)[Math.floor(inside.reduce((a, b) => a + b) / 2)];
  assert.ok(zMed > 96.5, `medián polygonu leží na obnaženém dně (${zMed})`);
  const fw = flattenWater(z, inside, { width: W, seed: 10 * W + 2, shore: { p25: 99, med: 99 } });
  assert.equal(fw.drawdown, true);
  assert.ok(Math.abs(fw.zs - 96) < 0.03, `hladina ${fw.zs}`);
  let wet = 0, keptHigh = 0, flatHigh = 0;
  for (let i = 0; i < z.length; i++) {
    if (!inside[i]) continue;
    if (Math.abs(z[i] - 96) < 1e-6) { wet++; assert.ok(fw.depth[i] > 0, 'voda se zarovná'); }
    if (z[i] > 96.6) { if (fw.keep[i]) keptHigh++; if (fw.depth[i] > 0) flatHigh++; }
  }
  assert.ok(wet > 20 && fw.n >= wet);
  assert.equal(flatHigh, 0, 'obnažené dno nad hladinou se nezarovná');
  assert.ok(keptHigh > 100, 'obnažené dno zůstane terénem');
});

test('snížená hladina: rampa DMR mezi vodou a korunou hráze je voda, strmý líc a dno ne', () => {
  // hráz ve sloupcích 0–2, u ní v ose údolí 5 m vysoký svah k hrázi dlouhý `len` buněk
  const run = (len, barrier = true) => {
    const { z, inside, W, H } = drawdownValley(), bar = new Uint8Array(W * H), ramp = [];
    for (let r = 0; r < H; r++) for (let c = 0; c < 3 + len; c++) {
      if (c < 3) bar[r * W + c] = 1;
      if (Math.abs(r - 10) > 7) continue;
      // drsnost: dokonale rovný svah by se poznal jako rovinná voda
      z[r * W + c] = 96 + 5 * Math.min(1, (3 + len - c) / len) + 0.06 * Math.sin(37 * r + 53 * c); inside[r * W + c] = 1;
      if (c >= 5 && Math.abs(r - 10) <= 4 && z[r * W + c] > 97.1) ramp.push(r * W + c);
    }
    const fw = flattenWater(z, inside, { width: W, seed: 10 * W + 25, shore: { p25: 99, med: 99 }, res: 5, ...(barrier ? { barrier: bar } : {}) });
    const bed = []; for (let r = 0; r < H; r++) for (let c = 15; c < W; c++) if (inside[r * W + c] && z[r * W + c] > 97.1) bed.push(r * W + c);
    return { wet: ramp.filter((i) => fw.depth[i] > 0).length / ramp.length, bed: bed.filter((i) => fw.keep[i]).length / bed.length };
  };
  const ramp = run(10); // 5 m na 50 m
  assert.ok(ramp.wet > 0.9, `rampa zarovnaná na hladinu (${ramp.wet})`);
  assert.equal(ramp.bed, 1, 'obnažené dno zůstane terénem');
  assert.equal(run(4).wet, 0, 'líc 1:4 zůstane');
  assert.equal(run(10, false).wet, 0, 'bez polohy hráze se rampa nepozná');
});

test('plná nádrž (břeh u mediánu): zarovnání na medián jako dřív', () => {
  const W = 10, H = 4, z = new Float32Array(W * H).fill(100), inside = new Uint8Array(W * H);
  for (let r = 1; r < 3; r++) for (let c = 1; c < 9; c++) { inside[r * W + c] = 1; z[r * W + c] = c < 3 ? 95 : c > 7 ? 103 : 99.8; }
  const fw = flattenWater(z, inside, { width: W, shore: { p25: 100, med: 100.2 } });
  assert.ok(!fw.drawdown);
  assert.ok(Math.abs(fw.zs - 99.8) < 1e-5);
});

test('snížená hladina: nízký práh mezi částmi vody se překročí, obě části se zarovnají', () => {
  const { z, inside, W } = drawdownValley({ sill: { col: 20, z: 96.4 } });
  const fw = flattenWater(z, inside, { width: W, seed: 10 * W + 2, shore: { p25: 99, med: 99 } });
  assert.equal(fw.drawdown, true);
  // voda za prahem (sloupce > 20, 95,9 m) je zarovnaná na hladinu u hráze
  let far = 0;
  for (let r = 8; r <= 12; r++) for (let c = 25; c < 30; c++) if (Math.abs(z[r * W + c] - 95.9) < 1e-3) { far++; assert.ok(fw.depth[r * W + c] > 0); }
  assert.ok(far > 5);
  assert.ok(fw.tau >= 0.25 && fw.tau <= 1);
});

test('prázdná nádrž: bez rovinné vody hladina u dna, dno zůstane terénem', () => {
  const { z, inside, W } = drawdownValley({ level: -Infinity });
  const fw = flattenWater(z, inside, { width: W, seed: 10 * W + 2, shore: { p25: 99, med: 99 } });
  assert.equal(fw.drawdown, true);
  assert.equal(fw.empty, true);
  assert.ok(fw.bed > fw.n * 5);
});

test('břehová izočára: DMR na hranici polygonu bez pásu hráze', () => {
  const W = 20, H = 20, g = new Grid({ width: W, height: H, xmin: 0, ymax: 100, res: 5, data: new Float32Array(W * H) });
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) g.data[r * W + c] = 90 + 0.5 * Math.hypot(c - 9.5, r - 9.5);
  const ring = [[25, 25], [75, 25], [75, 75], [25, 75], [25, 25]];
  const s = shoreLevel(g, [ring]);
  assert.ok(s && s.med > 92 && s.med < 95, `medián ${s?.med}`);
  assert.ok(Math.abs(planarMask(g.data, new Uint8Array(W * H).fill(1), W).reduce((a, b) => a + b) - 0) < W * H, 'rovinnost se spočte');
});

test('snížená hladina s pevnou hladinou (ne float32): voda za drsným pásem pod hladinou se zarovná celá', () => {
  // dvě rovné vodní plochy (96 a 95,9 m) oddělené drsným pásem pod hladinou; hladina 96,004
  // není v float32 přesně – klíč haldy nad uloženou hodnotou dřív zastavil šíření
  const W = 30, H = 11, z = new Float32Array(W * H), inside = new Uint8Array(W * H);
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
    const i = r * W + c;
    if (r === 0 || r === H - 1) { z[i] = 110; continue; }
    inside[i] = 1;
    z[i] = c < 14 ? 96 : c === 14 ? 95.5 + 0.05 * (r % 2) : 95.9;
  }
  const fw = flattenWater(z, inside, { width: W, seed: 5 * W + 2, zs: 96.004, drawdown: true });
  assert.equal(fw.zs, 96.004);
  for (let c = 1; c < W - 1; c++) assert.ok(fw.depth[5 * W + c] > 0, `sloupec ${c}`);
});
