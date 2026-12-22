import test from 'node:test';
import assert from 'node:assert/strict';
import { Grid } from '../src/core/grid.js';
import { rasterizePolyline } from '../src/core/rasterize.js';
import { waveMap, waveSurface, waveBuffers, waveTriangles } from '../src/core/waveSurface.js';

const mk = (n, res, f) => {
  const g = new Grid({ width: Math.round(n / res), height: Math.round(n / res), xmin: 0, ymax: n, res });
  for (let i = 0; i < g.data.length; i++) g.data[i] = f(...g.center(i));
  return g;
};
/** Hladina vlny na terénu tg pro hloubky h na síti g. */
const run = (g, h, tg) => waveSurface(waveMap(g, tg), g.width, g.data, { A: h }, tg, waveBuffers(tg.data.length));
/** Body, kde hladina protne terén na hranách sítě (tam je ve 3D vidět okraj vody). */
const edge = (tg, surf) => {
  const p = [], W = tg.width;
  for (let i = 0; i < surf.length; i++) for (const j of [(i + 1) % W ? i + 1 : -1, i + W < surf.length ? i + W : -1]) {
    if (j < 0) continue;
    const z = (k) => (surf[k] === surf[k] ? surf[k] : tg.data[k] - 0.5) - tg.data[k], a = z(i), b = z(j);
    if (a > 0 === b > 0) continue;
    const [x0, y0] = tg.center(i), [x1, y1] = tg.center(j), t = a / (a - b);
    p.push([x0 + (x1 - x0) * t, y0 + (y1 - y0) * t]);
  }
  return p;
};

test('vlna ve 3D: okraj klidné vody leží ve vrstevnici, na hrubší, stejné i jemnější síti terénu', () => {
  const R = 200, L = 50, bowl = (x, y) => 40 + Math.hypot(x - 500, y - 500) / R * 10; // břeh ve výšce 50 je kruh r = 200
  const sim = mk(1000, 20, bowl), h = Float32Array.from(sim.data, (z) => Math.max(0, L - z));
  for (const res of [10, 20, 40]) {
    const tg = mk(1000, res, bowl), { surf } = run(sim, h, tg), p = edge(tg, surf);
    assert.ok(p.length > 20);
    const off = Math.max(...p.map(([x, y]) => Math.abs(Math.hypot(x - 500, y - 500) - R)));
    assert.ok(off < 1, `terén ${res} m: okraj nejvýš ${off.toFixed(2)} m od vrstevnice`);
  }
});

test('vlna ve 3D: čelo na suché rovině nepřesáhne o víc než buňku a klesá k terénu', () => {
  const sim = mk(1000, 20, () => 10), h = Float32Array.from(sim.data, (_, i) => (sim.center(i)[0] < 400 ? 2 : 0));
  const tg = mk(1000, 10, () => 10), { surf, depth } = run(sim, h, tg);
  for (let i = 0; i < surf.length; i++) {
    const x = tg.center(i)[0];
    if (x < 390) assert.ok(Math.abs(surf[i] - 12) < 1e-4 && Math.abs(depth[i] - 2) < 1e-4);
    else if (x > 410) assert.ok(!(surf[i] > 10), `sucho v x = ${x}`);
    else assert.ok(surf[i] > 10 && surf[i] < 12, 'čelo klesá');
  }
});

test('vlna ve 3D: voda za náspem nezaplaví nižší souš na druhé straně', () => {
  // koryto s hladinou 15 m, násep 17 m v jedné řadě buněk, za ním suchá louka 10 m
  const f = (x) => (x < 400 ? 10 : x < 420 ? 17 : 10);
  const sim = mk(1000, 20, f), h = Float32Array.from(sim.data, (_, i) => (sim.center(i)[0] < 400 ? 5 : 0));
  const tg = mk(1000, 10, f), { surf } = run(sim, h, tg);
  for (let i = 0; i < surf.length; i++) if (tg.center(i)[0] > 420) assert.ok(!(surf[i] > tg.data[i]), `voda za náspem v x = ${tg.center(i)[0]}`);
});

test('vlna ve 3D: u tenké hráze sahá voda až k její ose, na druhou stranu až průlomem', () => {
  // zeď užší než buňka modelu, šikmo k síti; proti proudu hladina 15 m, za ní suché dno 10 m
  const line = [[0, 260], [600, 400]], wall = rasterizePolyline(mk(600, 20, () => 0), line).cells;
  const up = (x, y) => y - 260 - x * 140 / 600; // výš než osa = nádrž
  const sim = mk(600, 20, () => 10), h = Float32Array.from(sim.data, (_, i) => (up(...sim.center(i)) > 0 ? 5 : 0)), tg = mk(600, 5, () => 10);
  for (const c of wall) { sim.data[c] = 17; h[c] = 0; }
  const wave = () => waveSurface(waveMap(sim, tg, line), sim.width, sim.data, { A: h }, tg, waveBuffers(tg.data.length)).surf;
  const near = [...tg.data.keys()].filter((i) => { const [x, y] = tg.center(i); return x > 40 && x < 560 && Math.abs(up(x, y)) < 60 && Math.abs(up(x, y)) > 1; });
  let s = wave();
  for (const i of near) {
    if (up(...tg.center(i)) > 0) assert.ok(Math.abs(s[i] - 15) < 1e-3, `nádrž v ${tg.center(i)}: ${s[i]}`);
    else assert.ok(!(s[i] > 10), `voda za hrází v ${tg.center(i)}: ${s[i]}`);
  }
  // průlom: tři buňky zdi klesly na dno a teče jimi voda
  for (const c of wall) if (Math.abs(sim.center(c)[0] - 300) < 31) { sim.data[c] = 10; h[c] = 3; }
  s = wave();
  const behind = near.filter((i) => up(...tg.center(i)) < 0 && s[i] > 10).map((i) => tg.center(i)[0]);
  assert.ok(behind.length > 20 && Math.min(...behind) > 240 && Math.max(...behind) < 360, `${behind.length}: ${Math.min(...behind)}–${Math.max(...behind)}`);
});

test('vlna ve 3D: interpolace mezi snímky a vrcholy mimo síť modelu', () => {
  const sim = mk(400, 20, () => 0), A = new Float32Array(400).fill(1), B = new Float32Array(400).fill(3);
  const tg = new Grid({ width: 60, height: 60, xmin: -100, ymax: 500, res: 10 });
  const out = waveBuffers(3600), map = waveMap(sim, tg);
  waveSurface(map, sim.width, sim.data, { A, B, f: 0.25 }, tg, out);
  assert.ok(Math.abs(out.surf[tg.indexOf(201, 201)] - 1.5) < 1e-6);
  assert.ok(Number.isNaN(out.surf[tg.indexOf(-55, 201)]));
  // opakované volání nesmí nést stopy předchozího snímku
  waveSurface(map, sim.width, sim.data, { A: new Float32Array(400) }, tg, out);
  assert.ok(out.surf.every(Number.isNaN) && out.cnt.every((v) => v === 0) && out.acc.every((v) => v === 0));
});

test('vlna ve 3D: kreslí se jen trojúhelníky s vodou nad terénem', () => {
  // voda v kruhové pánvi, kolem suché svahy: pod terénem by tam hladina na dálku prosvítala
  const bowl = (x, y) => 40 + Math.hypot(x - 500, y - 500) / 20;
  const sim = mk(1000, 20, bowl), h = Float32Array.from(sim.data, (z) => Math.max(0, 50 - z));
  const tg = mk(1000, 10, bowl), W = tg.width, H = tg.height, { surf } = run(sim, h, tg);
  const idx = new Uint32Array(6 * (W - 1) * (H - 1)), n = waveTriangles(surf, tg.data, W, H, idx);
  const drawn = new Set();
  for (let q = 0; q < n; q += 3) {
    const v = [idx[q], idx[q + 1], idx[q + 2]];
    drawn.add(v.join());
    assert.ok(v.some((i) => surf[i] > tg.data[i]), 'trojúhelník celý pod terénem');
    assert.ok(v.every((i) => Math.hypot(tg.center(i)[0] - 500, tg.center(i)[1] - 500) < 200 + 15), 'daleko od vody');
  }
  // žádný trojúhelník s vodou nad terénem nechybí
  for (let r = 0; r + 1 < H; r++) for (let c = 0; c + 1 < W; c++) {
    const a = r * W + c, d = a + W;
    for (const v of [[a, d, a + 1], [a + 1, d, d + 1]]) if (v.some((i) => surf[i] > tg.data[i])) assert.ok(drawn.has(v.join()));
  }
  assert.ok(Math.abs(n / 3 * 50 - Math.PI * 200 ** 2) < 0.12 * Math.PI * 200 ** 2, 'plocha zhruba jako hladina');
  assert.equal(waveTriangles(new Float32Array(W * H).fill(NaN), tg.data, W, H, idx), 0);
  // za hranicí dat terénu vodu nic nezakrývá, kreslí se dál
  assert.equal(waveTriangles(new Float32Array(9).fill(5), new Float32Array(9).fill(NaN), 3, 3, idx), 24);
});
