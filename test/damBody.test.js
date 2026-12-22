// Těleso nové hráze: rozměry, hmotnost, osa klenby a tvar v terénu.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Grid } from '../src/core/grid.js';
import { samplePolyline, stationing } from '../src/core/rasterize.js';
import { DAM_TYPES, DENSITY, damSection, damBody, faces, foundation, sectionArea, archAxis, displacedWater, usualFailure } from '../src/core/damBody.js';
import { damParts, damOutline, damMesh } from '../src/core/damShape.js';
import { breachBottom } from '../src/core/breach.js';
import { computeReservoir, atLevel } from '../src/core/reservoir.js';
import { analyzeDamProfile, profilePoints } from '../src/core/damProfile.js';

const near = (a, b, tol, what = '') => assert.ok(Math.abs(a - b) <= tol, `${what} ${a} ≠ ${b} ± ${tol}`);

/** Šířka v základové spáře. */
const baseOf = (type, H, span) => { const [u, w] = faces(damSection(type, H, span), H + foundation(type, H)); return u + w; };

test('příčný řez: rozměry podle vzorců a skutečných hrází', () => {
  // sypaná hráz: do 30 m líce 1:3 a 1:2,25, od 60 m oba 1:1,75; koruna aspoň 3 m
  const earth = damSection('fill', 20), rock = damSection('fill', 80);
  assert.deepEqual([earth.up, earth.down, rock.up, rock.down], [3, 2.25, 1.75, 1.75]);
  assert.equal(damSection('fill', 2).crest, 3);
  near(baseOf('fill', 20), 4.6 + 5.25 * 20, 0.05);
  near(damSection('fill', 65).crest, 6, 1); // Šance 6 m
  // tížná hráz: návodní líc svislý, u paty 0,8 výšky nad základovou spárou; výška 30 m podle vzorců
  // pro trojúhelníkový řez 25,4 m (bez tahu) až 28,6 m (posunutí)
  assert.equal(damSection('gravity', 23).up, 0);
  near(baseOf('gravity', 23), 24, 1e-9);
  // Vranov: 47 m nad terénem, 60 m nad základovou spárou, u paty 41 m
  near(baseOf('gravity', 47), 41, 3);
  // klenba Vrchlice: 34 m nad terénem, tětiva 127 m, u paty 7,85 m, koruna 5 m
  near(baseOf('arch', 34, 126.7), 7.85, 0.8);
  near(damSection('arch', 34, 126.7).crest, 5, 1.01);
  // klenba nikdy není tlustší než tížná hráz téže výšky
  for (const span of [50, 200, 2000]) assert.ok(baseOf('arch', 25, span) <= Math.max(baseOf('gravity', 25), damSection('arch', 25, span).crest) + 1e-9);
});

test('příčný řez: plocha odpovídá vzdálenosti líců', () => {
  for (const type of DAM_TYPES) {
    const s = damSection(type, 25, 120);
    let A = 0;
    for (let y = 0.05; y < 25; y += 0.1) { const [u, w] = faces(s, y); A += (u + w) * 0.1; }
    near(sectionArea(s, 25), A, A * 1e-3, type);
    assert.equal(sectionArea(s, -1), 0);
  }
});

// údolí tvaru V podél osy x: z = 100 + |x| / 10, koruna 120 → rozpětí 400 m
const profile = (line, z) => samplePolyline(line, 1).map((p) => ({ ...p, z: z(p.x, p.y) }));
const LINE = [[-300, 0], [300, 0]], VEE = (x) => 100 + Math.abs(x) / 10;

test('objem a hmotnost hráze v údolí tvaru V', () => {
  const b = damBody('fill', profile(LINE, VEE), 120);
  near(b.height, 20, 1e-6); near(b.span, 400, 1e-6);
  // ∫ (koruna · h + 2,625 h²) ds, h = 20 − |s| / 10
  near(b.volume, 20 * (b.section.crest * 200 + 2.625 * 8000 / 3), 200, 'objem násypu');
  assert.equal(b.mass, b.volume * 2);
  // beton stojí na skále pod terénem a je těžší než násyp
  const g = damBody('gravity', profile(LINE, VEE), 120);
  assert.equal(g.foundation, 7);
  assert.equal(g.mass, g.volume * DENSITY.gravity);
  assert.ok(g.volume > sectionArea(g.section, 20) * 100 && g.volume < b.volume);
  // rozpětí 400 m na výšku 20 m je na klenbu moc, 80 m ne
  assert.equal(damBody('arch', profile(LINE, VEE), 120).wide, true);
  assert.equal(damBody('arch', profile(LINE, (x) => 100 + Math.abs(x) / 2), 120).wide, false);
  assert.equal(damBody('fill', profile(LINE, () => 130), 120), null, 'koruna pod terénem');
  assert.equal(damBody('fill', profile(LINE, () => NaN), 120), null, 'bez dat');
});

test('voda vytlačená návodní částí násypu', () => {
  // vodorovné dno 100 m, koruna 120, hladina 118: plocha mezi osou a návodním lícem pod hladinou
  const s = damSection('fill', 20);
  let A = 0;
  for (let y = 2.005; y < 20; y += 0.01) A += faces(s, y)[0] * 0.01;
  near(displacedWater(s, [[0, 100], [50, 100]], 120, 118), 50 * A, 50 * A * 1e-3);
  assert.equal(displacedWater(s, [[0, 119], [50, 119]], 120, 118), 0);
});

test('osa klenby: parabola proti vodě mezi místy, kde koruna vybíhá do svahů', () => {
  const steep = (x) => 100 + Math.abs(x) / 2, crest = 120; // rozpětí 80 m
  for (const side of [1, -1]) {
    const axis = archAxis(LINE, profile(LINE, steep), crest, side), ys = axis.map((p) => p[1]);
    assert.deepEqual([axis[0], axis.at(-1)], LINE, 'dál do svahů zůstává nakreslená osa');
    near(side > 0 ? Math.max(...ys) : -Math.min(...ys), 20, 1e-9, 'vzepětí čtvrtina rozpětí');
    assert.ok(axis.every(([x, y]) => (Math.abs(x) < 40 ? side * y > 0 : Math.abs(y) < 1e-9)));
    // odhad objemu před vyklenutím odpovídá objemu podél skutečné osy (terén tu závisí jen na x)
    const drawn = damBody('arch', profile(LINE, steep), crest, true), bent = damBody('arch', profile(axis, steep), crest);
    near(drawn.volume / bent.volume, 1, 0.02);
  }
});

/** Objem sítě a počet hran, které nemají protějšek; normály musejí souhlasit s trojúhelníky. */
function inspect({ position: p, normal: n, index, groups, uv }) {
  const at = (i) => [p[3 * i], p[3 * i + 1], p[3 * i + 2]], key = (i) => at(i).map((v) => Math.round(v * 1000)).join();
  const edges = new Map(), add = (a, b) => edges.set(`${a}|${b}`, (edges.get(`${a}|${b}`) ?? 0) + 1);
  let volume = 0, wrong = 0;
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [at(index[i]), at(index[i + 1]), at(index[i + 2])], u = b.map((v, k) => v - a[k]), w = c.map((v, k) => v - a[k]);
    const cr = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], L = Math.hypot(...cr);
    volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    if (L > 0.01 && cr.reduce((s, v, k) => s + v * n[3 * index[i] + k], 0) <= 0) wrong++;
    const k = [key(index[i]), key(index[i + 1]), key(index[i + 2])];
    for (let e = 0; e < 3; e++) if (k[e] !== k[(e + 1) % 3]) add(k[e], k[(e + 1) % 3]);
  }
  const open = [...edges].filter(([e, v]) => edges.get(e.split('|').reverse().join('|')) !== v).length;
  assert.equal(groups.at(-1)[0] + groups.at(-1)[1], index.length);
  assert.equal(uv.length / 2, p.length / 3);
  return { volume, open, wrong };
}

test('těleso ve 3D: uzavřená síť na obě strany, i v lomu osy a s průlomem', () => {
  const ground = (x) => 100 + Math.max(0, Math.abs(x) - 20) / 3, crest = 125, bent = [[-150, 0], [0, 40], [150, 0]];
  for (const type of DAM_TYPES) for (const side of [1, -1]) for (const line of [[[-150, 0], [150, 0]], bent]) {
    const axis = type === 'arch' ? archAxis(line, profile(line, ground), crest, side) : line;
    const b = damBody(type, profile(axis, ground), crest), parts = damParts(axis, side, b, crest, ground);
    const mesh = (cut) => inspect(damMesh(parts, side, b, crest, [10, -20, 90], cut)), whole = mesh();
    assert.equal(whole.open, 0, `${type} ${side}`);
    // na vnitřní straně ostrého lomu se plochy vějíře obracejí, leží ale uvnitř obou úseků
    if (line !== bent || type === 'arch') assert.equal(whole.wrong, 0, `${type} ${side}`);
    // beton má v síti celý objem, násyp o 1,5 m pod terénem víc
    if (type !== 'fill') near(whole.volume / b.volume, 1, line === bent ? 0.05 : 0.01, type);
    else assert.ok(whole.volume > b.volume && whole.volume < 1.2 * b.volume);
    const [cx, cy] = stationing(axis).point(stationing(axis).length / 2);
    for (const breach of [{ bottomWidth: 20, sideSlope: 1 }, { bottomWidth: Infinity, sideSlope: 1e-6 }]) {
      const cut = mesh((s) => crest - breachBottom(breach, 100, Math.hypot(s.x - cx, s.y - cy)));
      assert.equal(cut.open, 0, `průlom ${type} ${side}`);
      assert.ok(cut.volume < 0.95 * whole.volume);
    }
  }
});

test('půdorys: paty líců v terénu', () => {
  const flat = (x) => (Math.abs(x) < 50 ? 100 : 130), axis = [[-80, 0], [80, 0]], crest = 120;
  const b = damBody('fill', profile(axis, flat), crest), parts = damParts(axis, 1, b, crest, flat);
  assert.equal(parts.length, 1);
  const [ring] = damOutline(axis, parts, b.section), ys = ring.map((p) => p[1]);
  near(Math.max(...ys), b.section.mid + 3 * 20, 0.1, 'návodní pata'); near(Math.min(...ys), -(b.section.mid + 2.25 * 20), 0.1, 'vzdušní pata');
  assert.ok(ring.every(([x]) => Math.abs(x) <= 54));
  // dvě údolí na jedné ose: dvě oddělená tělesa
  const two = (x) => (Math.abs(x) > 20 && Math.abs(x) < 60 ? 100 : 130);
  assert.equal(damParts(axis, 1, b, crest, two).length, 2);
});

test('zátopa: nová hráz má těleso, klenba se vyklene na stranu nádrže', () => {
  const g = new Grid({ width: 160, height: 300, xmin: -400, ymax: 1300, res: 5 });
  for (let i = 0; i < g.data.length; i++) { const [x, y] = g.center(i); g.data[i] = 100 + 0.01 * y + 0.4 * Math.abs(x); }
  const line = [[-100, 0], [100, 0]], opt = { crestLevel: 112 };
  const plain = computeReservoir(g, line, opt), wall = computeReservoir(g, line, { ...opt, damType: 'gravity' });
  assert.equal(plain.dam.body, null);
  assert.equal(wall.dam.body.type, 'gravity');
  assert.deepEqual(wall.damLine, line);
  assert.equal(atLevel(wall.curve, 110).volume, atLevel(plain.curve, 110).volume, 'typ přímé hráze zátopu nemění');
  for (const l of [line, [...line].reverse()]) {
    const arch = computeReservoir(g, l, { ...opt, damType: 'arch' }), ys = arch.damLine.map((p) => p[1]);
    near(Math.max(...ys), 60 / 4, 1, 'vzepětí'); near(Math.min(...ys), 0, 1e-9);
    assert.equal(arch.spill, null);
    assert.equal(arch.crestLevel, 112);
    const V = atLevel(arch.curve, 110).volume / atLevel(plain.curve, 110).volume;
    assert.ok(V > 0.9 && V < 1, `klenba ubere nádrži jen vypuklinu: ${V}`);
  }
});

test('profil: u klenby se na lomy nakreslené osy neupozorňuje', () => {
  const line = [[-300, 0], [0, 150], [300, 0]], prof = profilePoints(line, 5).map((p) => ({ ...p, z: VEE(p.x) }));
  const bends = (o) => analyzeDamProfile(line, prof, { damHeight: 20, ...o }).warnings.filter((w) => /Lom/.test(w.text)).length;
  assert.deepEqual([bends({}), bends({ arch: true })], [1, 0]);
});

test('obvyklé porušení podle typu hráze', () => {
  assert.deepEqual(['fill', 'gravity', 'arch', 'zemní', 'kamenitá', 'tížná betonová', 'oblouková', 'pilířová', 'tížná z lomového zdiva', '', undefined].map(usualFailure),
    ['overtopping', 'instant', 'instant', 'overtopping', 'overtopping', 'instant', 'instant', 'instant', 'instant', 'overtopping', 'overtopping']);
});
