// Ověření modelu tělesa hráze (src/core/damBody.js) na skutečných hrázích (docs/model.md, kap. 6).
//
// 1. V řezech po 4 m kolmo k ose ze ZABAGED změří v DMR 5G (2 m) šířku koruny a sklon vzdušního
//    líce (návodní je pod vodou). Mediány porovná s modelem; typ hráze je z DIBAVOD A05.
// 2. U hrází se zveřejněnými rozměry spočte podle modelu šířku v patě a objem. Terén pod hrází je
//    spojnice pat vzdušního líce, svisle přenásobená na zveřejněnou výšku nad terénem.
//
// Použití: node tools/verify-dam-body.mjs [--only název,…]

import { readFile } from 'node:fs/promises';
import { DemProvider } from '../src/data/demProvider.js';
import { samplePolyline } from '../src/core/rasterize.js';
import { pickNamedDam, pickDamLine } from '../src/core/existingDam.js';
import { damBody, damSection, usualFailure } from '../src/core/damBody.js';
import { cachedFetchBytes } from './nodeFetch.mjs';

/**
 * Zveřejněné údaje (Povodí Labe, cs.wikipedia): objem tělesa [m³], výška nad terénem a nad
 * základovou spárou, šířka v patě, tětiva klenby [m]; null = neuvádí se.
 */
const PUBLISHED = {
  Vrchlice: ['arch', 33e3, 34, 40.8, 7.85, 126.7],
  Bedřichov: ['gravity', 42e3, 15.1, 23.5],
  Mšeno: ['gravity', 43e3, 15.8, 20],
  Pařížov: ['gravity', 35e3, 23.3, 31],
  Kružberk: ['gravity', 93e3, null, 34.5],
  Orlík: ['gravity', 1e6, 81.5, 91],
  Vranov: ['gravity', null, 47, 60, 41],
  Rozkoš: ['fill', 258e3, 19, 26.4],
  Šance: ['fill', 1.34e6, 65, null, 195],
  'Slezská Harta': ['fill', 2.528e6, 64.8, null, 285],
};

const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1].toLowerCase().split(',') : null;
const json = async (p) => JSON.parse(await readFile(new URL(p, import.meta.url), 'utf-8'));
const quantile = (a, p = 0.5) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(p * a.length))] ?? NaN;
const key = (s) => s.toLowerCase().replace(/^vd /, '');
const f = (v, d = 1) => (v == null || !isFinite(v) ? '–' : v.toFixed(d));

const dams = (await json('../public/data/nadrze.json'))
  .filter((n) => n.vyska_hraze >= 6 && n.typ_hraze && (!only || only.some((o) => key(n.nazev).includes(o))));

/** Řezy hrází v DMR: staničení, kóta koruny a paty vzdušního líce, šířka koruny, sklon líce. */
async function measure(n) {
  const local = await json(`../public/data/nadrze/${n.id}.json`).catch(() => null), fc = { features: local?.hraz?.features ?? [] };
  const line = (pickNamedDam(fc, n.x, n.y, n.nazev) ?? pickDamLine(fc, n.x, n.y, n.nazev))?.line;
  if (!line) return null;
  const H = n.vyska_hraze, reach = Math.min(400, 4.5 * H + 60), far = Math.min(reach - 5, 3 * H + 30);
  const xs = line.map((p) => p[0]), ys = line.map((p) => p[1]);
  const dem = new DemProvider({ fetchBytes: cachedFetchBytes, maxTilesInMemory: 64 });
  const g = await dem.getGrid([Math.min(...xs) - reach, Math.min(...ys) - reach, Math.max(...xs) + reach, Math.max(...ys) + reach], 2);
  const cuts = [];
  let s0 = 0;
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!(L > 0)) continue;
    const nx = -(b[1] - a[1]) / L, ny = (b[0] - a[0]) / L;
    for (const p of samplePolyline([a, b], 4)) cuts.push({ s: s0 + p.s, z: (d) => g.sample(p.x + nx * d, p.y + ny * d) });
    s0 += L;
  }
  // vzdušní strana je ta s níže položeným terénem
  const low = [1, -1].map((sg) => quantile(cuts.map((c) => Math.min(...[0.5, 0.65, 0.8, 1].map((k) => c.z(sg * far * k)))).filter(isFinite)));
  const side = low[0] <= low[1] ? 1 : -1, rows = [];
  for (const c of cuts) {
    const z = (d) => c.z(side * d);
    let top = -Infinity, at = 0;
    for (let d = -8; d <= 8; d++) if (z(d) > top) { top = z(d); at = d; }
    if (!isFinite(top)) continue;
    // koruna: do 0,5 m pod nejvyšším místem; pata: na dalších 12 m klesne terén o méně než 1,44 m
    let from = at, to = at;
    while (from > at - 40 && z(from - 0.5) > top - 0.5) from -= 0.5;
    while (to < at + 40 && z(to + 0.5) > top - 0.5) to += 0.5;
    let toe = to;
    while (toe < reach - 14 && !(z(toe) - z(toe + 12) < 1.44)) toe++;
    rows.push({ s: c.s, crest: top, width: to - from, h: top - z(toe), slope: (toe - to) / Math.max(0.1, z(to) - z(toe)) });
  }
  const high = quantile(rows.map((r) => r.h), 0.98), mid = rows.filter((r) => r.h > 3 && r.h >= 0.8 * high);
  const fill = usualFailure(n.typ_hraze) === 'overtopping', slope = quantile(mid.map((r) => r.slope));
  // šířka je změřená 0,5 m pod vrcholem: u násypu bez svahů (na návodní straně 1 : 2,5)
  const width = quantile(mid.map((r) => r.width)) - (fill ? 0.5 * (slope + 2.5) : 0);
  return { n, rows, fill, high, crest: quantile(mid.map((r) => r.crest)), width, slope, model: damSection(fill ? 'fill' : 'gravity', high, 0) };
}

const found = [], queue = [...dams];
await Promise.all(Array.from({ length: 4 }, async () => {
  while (queue.length) {
    const n = queue.shift();
    const m = await measure(n).catch((e) => console.error(`${n.nazev}: ${e.message}`));
    if (m && isFinite(m.slope)) found.push(m);
  }
}));

console.log('hráz               hrází   koruna [m]        vzdušní líc 1 : x\n                          DMR / model   DMR (střední polovina) / model');
for (const [name, fill, from, to] of [['sypaná do 20 m', true, 0, 20], ['sypaná 20–40 m', true, 20, 40], ['sypaná nad 40 m', true, 40, 1e3], ['betonová, zděná', false, 0, 1e3]]) {
  const m = found.filter((r) => r.fill === fill && r.high >= from && r.high < to), sl = m.map((r) => r.slope);
  const model = (k) => quantile(m.map((r) => r.model[k]));
  if (m.length) console.log(name.padEnd(18) + String(m.length).padStart(6) + `${f(quantile(m.map((r) => r.width)))} / ${f(model('crest'))}`.padStart(13)
    + `${f(quantile(sl), 2)} (${f(quantile(sl, 0.25), 2)}–${f(quantile(sl, 0.75), 2)}) / ${f(model('down'), 2)}`.padStart(28));
}

console.log('\nhráz           typ      nad terénem  nad základem      šířka v patě      objem [tis. m³]\n                          zveř. [m]  model / zveř.   model / zveř.    model / zveř.');
for (const [name, [type, volume, terrain, deep, base, chord]] of Object.entries(PUBLISHED)) {
  const m = found.find((r) => key(r.n.nazev).includes(name.toLowerCase()));
  if (!m) continue;
  // medián z pěti řezů, ať nerozhodují přelivy a budovy
  const h = m.rows.map((_, i) => quantile(m.rows.slice(Math.max(0, i - 2), i + 3).map((r) => r.h)));
  const stretch = terrain ? terrain / Math.max(...h) : 1, last = m.rows.at(-1).s, bend = chord ? chord / last : 1;
  const prof = m.rows.map(({ s }, i) => ({ s, x: s * bend, y: 0, z: m.crest - h[i] * stretch }));
  const b = damBody(type, [{ ...prof[0], s: -0.01, z: m.crest }, ...prof, { ...prof.at(-1), s: last + 0.01, z: m.crest }], m.crest);
  console.log(name.padEnd(15) + type.padEnd(8) + f(terrain).padStart(12)
    + `${f(b.height + b.foundation)} / ${f(deep)}`.padStart(15) + `${f(b.base)} / ${f(base)}`.padStart(16)
    + `${f(b.volume / 1e3, 0)} / ${f(volume && volume / 1e3, 0)}`.padStart(16) + (volume ? `  ${f((b.volume / volume - 1) * 100, 0)} %` : ''));
}
