import test from 'node:test';
import assert from 'node:assert/strict';
import { Grid } from '../src/core/grid.js';
import { refineFlood, fineBed, shorelines, waterMesh, shoreBand, damSide } from '../src/core/shoreline.js';

// kuželová prohlubeň z = r/10 (r v m); hladina 5 m → kruh o poloměru 50 m
function cone(res, n) {
  const g = new Grid({ width: n, height: n, xmin: 0, ymax: n * res, res, data: new Float32Array(n * n) });
  const c = (n * res) / 2;
  for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) {
    const x = (k + 0.5) * res, y = n * res - (r + 0.5) * res;
    g.data[r * n + k] = Math.hypot(x - c, y - c) / 10;
  }
  return g;
}
test('zpřesnění okraje: plocha a břehová čára konvergují ke kruhu', () => {
  const coarse = cone(10, 20), fine = cone(2, 100), h = 5;
  const lev = new Float32Array(coarse.data.length);
  for (let i = 0; i < lev.length; i++) lev[i] = Math.max(coarse.data[i], 0);
  const exact = Math.PI * 50 * 50;
  const rc = refineFlood(coarse, coarse, lev, h);
  const rf = refineFlood(fine, coarse, lev, h);
  assert.ok(Math.abs(rf.area / exact - 1) < Math.abs(rc.area / exact - 1) + 1e-9);
  assert.ok(Math.abs(rf.area / exact - 1) < 0.03, `plocha ${rf.area} vs ${exact}`);
  const lines = shorelines(fine, rf.depth, rf.z, h);
  assert.equal(lines.length, 1);
  const L = lines[0];
  assert.ok(Math.hypot(L[0][0] - L.at(-1)[0], L[0][1] - L.at(-1)[1]) < 1e-6, 'uzavřená');
  for (const [x, y] of L) assert.ok(Math.abs(Math.hypot(x - 100, y - 100) - 50) < 0.6);
});
test('terén nad hladinou zůstane suchý', () => {
  const fine = cone(2, 100);
  for (let i = 0; i < fine.data.length; i++) fine.data[i] = Math.max(fine.data[i], 6);
  fine.data[5 * 100 + 5] = 0;
  fine.data[50 * 100 + 50] = 0;
  const coarse = new Grid({ width: 1, height: 1, xmin: 0, ymax: 200, res: 200, data: new Float32Array([6]) });
  const lev = new Float32Array([0]);
  const rf = refineFlood(fine, coarse, lev, 5);
  assert.equal(rf.area, 2 * 4);
});

/** Hrany sítě, které patří jedinému trojúhelníku, tj. obrys (a trhliny, kdyby v ní byly). */
function outline(m) {
  const cnt = new Map();
  let area = 0;
  for (let t = 0; t < m.idx.length; t += 3) {
    const [a, b, c] = [m.idx[t], m.idx[t + 1], m.idx[t + 2]], P = (i) => [m.pos[2 * i], m.pos[2 * i + 1]];
    const [p, q, r] = [P(a), P(b), P(c)], s = ((q[0] - p[0]) * (r[1] - p[1]) - (r[0] - p[0]) * (q[1] - p[1])) / 2;
    assert.ok(s > -1e-6, 'orientace proti směru hodin');
    area += s;
    for (const [u, v] of [[a, b], [b, c], [c, a]]) { const k = u < v ? `${u}/${v}` : `${v}/${u}`; cnt.set(k, (cnt.get(k) ?? 0) + 1); }
  }
  const once = [];
  for (const [k, n] of cnt) { assert.ok(n <= 2, 'hrana ve více než dvou trojúhelnících'); if (n === 1) once.push(k.split('/').map((i) => [m.pos[2 * i], m.pos[2 * i + 1]])); }
  return { area, once };
}
/** Členitý terén s ostrovy, sedly a prohlubněmi (pseudonáhodné vlny). */
function hilly(res, n) {
  const g = new Grid({ width: n, height: n, xmin: -700000, ymax: -1000000, res });
  for (let i = 0; i < g.data.length; i++) {
    const [x, y] = g.center(i).map((q, k) => q + (k ? 1000000 : 700000));
    g.data[i] = 100 + 4 * Math.sin(x / 37) * Math.cos(y / 29) + 3 * Math.sin((x + 2 * y) / 53) + 2 * Math.cos((3 * x - y) / 19);
  }
  return g;
}

test('síť hladiny: bez trhlin a její obrys je právě břehová čára', () => {
  const g = hilly(2, 180), h = 100.5, origin = [-699800, -1000200];
  const lev = Float32Array.from(g.data);
  const { depth, z } = refineFlood(g, g, lev, h);
  const m = waterMesh(g, depth, z, h, { origin });
  const { area, once } = outline(m);
  // úseky břehové čáry (celá mřížka, takže obrys tvoří ještě okraj výřezu)
  const key = (p, q) => [p, q].map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).sort().join(' ');
  const segs = new Set(), near = [];
  for (const l of shorelines(g, depth, z, h)) for (let k = 1; k < l.length; k++) {
    const p = l[k - 1].map((v, i) => v - origin[i]), q = l[k].map((v, i) => v - origin[i]);
    if (Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.05) near.push([p, q]);
    segs.add(key(p, q));
  }
  const x0 = g.xmin + 1 - origin[0], x1 = g.xmax - 1 - origin[0], y0 = g.ymin + 1 - origin[1], y1 = g.ymax - 1 - origin[1];
  const border = ([p, q]) => [0, 1].some((i) => [[x0, x1], [y0, y1]][i].some((b) => Math.abs(p[i] - b) < 1e-3 && Math.abs(q[i] - b) < 1e-3));
  const inner = once.filter((e) => !border(e) && Math.hypot(e[0][0] - e[1][0], e[0][1] - e[1][1]) > 0.05);
  assert.ok(near.length > 1000, `členitý břeh (${near.length} úseků)`);
  assert.equal(inner.length, near.length, 'stejný počet úseků obrysu a břehové čáry');
  const eps = (p, q) => near.some(([a, b]) => (Math.hypot(a[0] - p[0], a[1] - p[1]) < 0.03 && Math.hypot(b[0] - q[0], b[1] - q[1]) < 0.03) || (Math.hypot(a[0] - q[0], a[1] - q[1]) < 0.03 && Math.hypot(b[0] - p[0], b[1] - p[1]) < 0.03));
  for (const [p, q] of inner.filter((_, i) => i % 7 === 0)) assert.ok(eps(p, q), `úsek obrysu ${p} – ${q} není na břehové čáře`);
  // plocha sítě odpovídá buňkám pod hladinou; trojúhelníků je řádově méně než buněk
  const wet = depth.reduce((n, d) => n + (d > 0 ? 1 : 0), 0) * 4;
  assert.ok(Math.abs(area / wet - 1) < 0.02, `plocha ${area} proti ${wet}`);
  assert.ok(m.idx.length / 3 < 3 * near.length + 8 * g.height, `${m.idx.length / 3} trojúhelníků na ${near.length} úseků břehu`);
});

test('síť hladiny: výřez se drží v obálce a uvnitř dává stejnou plochu', () => {
  const g = hilly(2, 180), h = 100.5;
  const { depth, z } = refineFlood(g, g, Float32Array.from(g.data), h);
  const mid = (g.xmin + g.xmax) / 2, bb = [g.xmin, g.ymin, g.xmax, g.ymax], o = { origin: [g.xmin, g.ymin] };
  const area = (bbox) => { const m = waterMesh(g, depth, z, h, { ...o, bbox }); for (let i = 0; i < m.pos.length; i += 2) assert.ok(m.pos[i] >= bbox[0] - g.xmin - 1e-3 && m.pos[i] <= bbox[2] - g.xmin + 1e-3); return outline(m).area; };
  const whole = area(bb), left = area([bb[0], bb[1], mid + 1, bb[3]]), right = area([mid + 1, bb[1], bb[2], bb[3]]);
  assert.ok(Math.abs((left + right) / whole - 1) < 1e-6, `${left} + ${right} = ${whole}`);
});

test('nakreslená hráz: voda i břehová čára končí přesně na ose', () => {
  // koryto spádu 1 % k jihu, šikmá hráz; hrubá zátopa 10 m, jemná 2 m
  const val = (x, y) => 100 + y * 0.01 + Math.abs(x) * 0.15;
  const mk = (res, n) => { const g = new Grid({ width: n, height: n, xmin: -n * res / 2, ymax: n * res / 2, res }); for (let i = 0; i < g.data.length; i++) g.data[i] = val(...g.center(i)); return g; };
  const coarse = mk(10, 60), fine = mk(2, 300), h = 110, line = [[-120, -40], [0, 5], [130, 20]];
  const lev = new Float32Array(coarse.data.length).fill(NaN);
  const across = damSide(line, 1, 1e4); // +1 = vlevo od osy jdoucí na východ = sever (proti proudu)
  for (let i = 0; i < lev.length; i++) { const [x, y] = coarse.center(i); if (across(x, y) > 8) lev[i] = coarse.data[i]; }
  const dam = damSide(line, 1, 30);
  assert.ok(dam(0, 15) > 0 && dam(0, -5) < 0);
  assert.equal(dam(0, 60), null, 'dál než dosah');
  assert.equal(dam(-140, -45), null, 'za koncem osy');
  const free = refineFlood(fine, coarse, lev, h), cut = refineFlood(fine, coarse, lev, h, { dam });
  assert.ok(free.area > cut.area + 500, 'bez osy voda přeteče do buněk hráze');
  const m = waterMesh(fine, cut.depth, cut.z, h, { dam });
  let onAxis = 0;
  for (let i = 0; i < m.pos.length; i += 2) {
    const s = dam(m.pos[i], m.pos[i + 1]);
    if (s == null) continue;
    assert.ok(s > -0.15, `voda ${s.toFixed(2)} m za osou`); // v lomu osy není vzdálenost lineární
    if (Math.abs(s) < 0.05) onAxis++;
  }
  assert.ok(onAxis > 60, `${onAxis} vrcholů na ose`);
  const far = shorelines(fine, cut.depth, cut.z, h, { dam }).flat().filter((p) => p[1] < 60).map((p) => dam(...p)).filter((s) => s != null && s < 5);
  assert.ok(far.length > 60 && far.every((s) => s > -0.15));
});

test('terén 3D u břehu: zjemněná síť navazuje na hrubou a protíná hladinu v břehové čáře', () => {
  const fine = hilly(2, 200), h = 100.5, R = 10, n = 40;
  const terrain = new Grid({ width: n, height: n, xmin: fine.xmin, ymax: fine.ymax, res: R });
  for (let i = 0; i < terrain.data.length; i++) terrain.data[i] = fine.sample(...terrain.center(i)) + (i % 17 === 0 ? 1.5 : 0); // hrubý DMR se místy liší
  const { depth, z } = refineFlood(fine, fine, Float32Array.from(fine.data), h);
  const { edge } = waterMesh(fine, depth, z, h);
  const origin = [fine.xmin, fine.ymin, 90];
  const b = shoreBand(terrain, fine, depth, z, h, edge, { origin });
  assert.equal(b.sub, 5);
  const quads = b.mask.reduce((s, v) => s + (v > 0), 0);
  assert.equal(b.pos.length, quads * 36 * 3);
  assert.equal(b.idx.length, quads * 25 * 6);
  const G = new Grid({ width: fine.width, height: fine.height, xmin: fine.xmin, ymax: fine.ymax, res: 2, data: z });
  const at = (c, r) => (c >= 0 && r >= 0 && c < n - 1 && r < n - 1 ? b.mask[r * n + c] : 0);
  let fixed = 0, free = 0, ring = 0;
  for (let i = 0; i < b.pos.length; i += 3) {
    const x = b.pos[i] + origin[0], y = b.pos[i + 1] + origin[1], zv = b.pos[i + 2] + origin[2];
    const fc = (x - terrain.xmin) / R - 0.5, fr = (terrain.ymax - y) / R - 0.5;
    // vrchol na hraně s hrubým terénem: přesně jeho lineární průběh
    const near = [];
    for (const c of new Set([Math.floor(fc + 1e-3), Math.floor(fc - 1e-3)])) for (const r of new Set([Math.floor(fr + 1e-3), Math.floor(fr - 1e-3)])) near.push(at(c, r));
    const coarse = terrain.sample(x, y), dmr = G.sample(x, y);
    if (near.includes(2)) { free++; assert.ok(Math.abs(zv - dmr) < 1e-3, 'u břehu jemný DMR'); }
    else if (near.includes(0) && fc > 1e-3 && fr > 1e-3 && fc < n - 1.001 && fr < n - 1.001) { fixed++; assert.ok(Math.abs(zv - coarse) < 1e-3, `trhlina ${(zv - coarse).toFixed(3)} m`); }
    else { ring++; assert.ok(zv > Math.min(coarse, dmr) - 1e-3 && zv < Math.max(coarse, dmr) + 1e-3, 've věnci přechod'); }
  }
  assert.ok(fixed > 200 && free > 1000 && ring > 200, `${fixed} vázaných, ${free} jemných, ${ring} přechodových vrcholů`);
  // břehová čára leží jen v nahrazených čtvercích a hrubý vrchol nad vodou v nenahrazeném nezůstal
  for (const [x, y] of shorelines(fine, depth, z, h).flat()) {
    const c = Math.floor((x - terrain.xmin) / R - 0.5), r = Math.floor((terrain.ymax - y) / R - 0.5);
    if (c >= 0 && r >= 0 && c < n - 1 && r < n - 1) assert.equal(at(c, r), 2, `čtverec ${c}, ${r}`);
  }
  for (let i = 0; i < terrain.data.length; i++) {
    const c = i % n, r = (i - c) / n;
    if (depth[fine.indexOf(...terrain.center(i))] > 0 && terrain.data[i] > h && c && r && c < n - 1 && r < n - 1) assert.ok(at(c, r) === 2 && at(c - 1, r - 1) === 2);
  }
  assert.equal(shoreBand(fine, fine, depth, z, h, edge), null, 'stejně podrobný terén se nemění');
  const few = shoreBand(terrain, fine, depth, z, h, edge, { maxTriangles: 2e4 });
  assert.ok(few.sub >= 2 && few.sub < 5 && few.idx.length / 3 <= 2e4, `${few.idx.length / 3} trojúhelníků`);
});

test('existující nádrž: břeh vede po hranici vodní plochy ZABAGED, ne po hrubých buňkách', () => {
  // kruhová nádrž (r = 150 m) s hladinou 200 m v DMR, strmý břeh 1:1, dno na síti zátopy 10 m
  const zs = 200, R = 150, d = (x, y) => Math.hypot(x - 200, y - 200) - R;
  const mk = (res, f) => { const g = new Grid({ width: 400 / res, height: 400 / res, xmin: 0, ymax: 400, res }); for (let i = 0; i < g.data.length; i++) g.data[i] = f(...g.center(i)); return g; };
  const dmr = (x, y) => (d(x, y) < 0 ? zs : zs + d(x, y) + 0.05);
  const wall = (x, y) => Math.abs(x - 60) < 11 && d(x, y) < 0; // těleso hráze, přes které polygon přesahuje
  const fine = mk(2, (x, y) => (wall(x, y) ? 210 : dmr(x, y)));
  const coarse = mk(10, (x, y) => (wall(x, y) ? 210 : d(x, y) < 0 ? zs - 0.001 - Math.min(8, -d(x, y) / 8) : dmr(x, y)));
  const ring = Array.from({ length: 181 }, (_, k) => [200 + R * Math.cos(k * Math.PI / 90), 200 + R * Math.sin(k * Math.PI / 90)]);
  const lev = Float32Array.from(coarse.data, (z, i) => (coarse.center(i)[0] > 60 ? z : NaN)); // voda jen za hrází
  // největší odchylka břehu od hranice polygonu (mimo okolí hráze) při hladině skenování a výš
  const off = (bed, h, want) => {
    const { depth, z } = refineFlood(fine, coarse, lev, h, { bed });
    let m = 0;
    for (const [x, y] of shorelines(fine, depth, z, h).flat()) if (x > 90) m = Math.max(m, Math.abs(d(x, y) - want));
    return m;
  };
  const bed = fineBed(fine, coarse, { carvedBelow: zs, water: [[ring]] }), cells = fineBed(fine, coarse, { carvedBelow: zs });
  assert.ok(off(bed, zs, 0) < 2, `hladina skenování: ${off(bed, zs, 0).toFixed(2)} m od hranice`);
  assert.ok(off(bed, zs + 3, 2.95) < 1, `o 3 m výš: ${off(bed, zs + 3, 2.95).toFixed(2)} m od vrstevnice`);
  assert.ok(off(cells, zs, 0) > 2 * off(bed, zs, 0), `podle hrubých buněk to bylo ${off(cells, zs, 0).toFixed(2)} m`);
  // dno uvnitř odpovídá hrubé síti, hráz uvnitř polygonu zůstala terénem
  assert.ok(Math.abs(bed[fine.indexOf(201, 201)] - coarse.sample(201, 201)) < 0.01);
  assert.equal(bed[fine.indexOf(61, 201)], 210);
  assert.equal(fine.data[fine.indexOf(201, 201)], zs, 'vstupní DMR se nemění');
});
