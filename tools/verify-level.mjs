// Nezávislé ověření hladiny a objemu modelu u existujících nádrží (docs/model.md, kap. 12).
//
// Zátopu i objem spočte jinou cestou než aplikace a výsledky porovná:
//  A) zátopa: prosté šíření ze semínka po buňkách pod hladinou × priority-flood,
//  B) čára H–A–V × přímý součet ploch a hloubek přes zaplavené buňky,
//  C) čára musí s hladinou růst,
//  D) objem při kalibrační kótě × údaj A05,
//  E) plocha při hladině, k níž patří vodní plocha ZABAGED × plocha jejího polygonu,
//  F) hladina, se kterou aplikace nádrž otevře × hladina v DMR; nádrž nesmí být prázdná,
//  G) podíl vody, která po úplném otevření průlomu z nádrže neodteče (síť 20 m jako v aplikaci),
//     a kolik z ní zadrží dno a těleso hráze, ne terén pod hrází.
// Hladiny: kóty A05, hladina při skenování, maximum a střed rozsahu. A–C prověřují výpočet,
// D–G model dna, hladiny a průlomu. S kódem 1 skončí při neshodě v A–C, u prázdné nádrže
// a když dno nebo těleso hráze zadrží víc než čtvrtinu vody.
//
// Použití: node tools/verify-level.mjs [--only název nebo id,…] [--jobs N] [--out soubor.json]
//   --jobs N: souběžné procesy (výchozí 4; velké nádrže kvůli paměti nejvýš dvě najednou)

import { readFile, writeFile } from 'node:fs/promises';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DemProvider } from '../src/data/demProvider.js';
import { vectorProvider } from '../src/data/staticVector.js';
import { prepareExistingDam } from '../src/core/existingDam.js';
import { atLevel } from '../src/core/reservoir.js';
import { setupDamBreak } from '../src/core/damBreak.js';
import { drainage } from '../src/core/valley.js';
import { cachedFetchBytes } from './nodeFetch.mjs';

const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const json = async (p) => JSON.parse(await readFile(new URL(p, import.meta.url), 'utf-8'));
const nadrze = await json('../public/data/nadrze.json');
const rel = (a, b) => (b ? a / b - 1 : a ? Infinity : 0);

/** Přímý součet přes buňky s úrovní napojení nejvýš L. */
function direct(r, L) {
  let n = 0, s = 0;
  for (const i of r.order) if (r.levels[i] <= L) { n++; s += L - r.grid.data[i]; }
  return { area: n * r.grid.cellArea, volume: s * r.grid.cellArea };
}

/** Zátopa prostým šířením ze semínka po buňkách s terénem nejvýš L (hráz je bariéra). */
function spread(r, L) {
  const { width: W, height: H, data: z } = r.grid, state = new Uint8Array(W * H);
  for (const c of r.damCells) state[c] = 2;
  const start = r.order[0];
  if (!(z[start] <= L)) return { area: 0, volume: 0 };
  const stack = [start];
  state[start] = 1;
  let n = 0, s = 0;
  while (stack.length) {
    const i = stack.pop(), c = i % W, row = (i - c) / W;
    n++; s += L - z[i];
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
      const cc = c + dc, rr = row + dr, j = rr * W + cc;
      if (cc < 0 || rr < 0 || cc >= W || rr >= H || state[j] || !(z[j] <= L)) continue;
      state[j] = 1; stack.push(j);
    }
  }
  return { area: n * r.grid.cellArea, volume: s * r.grid.cellArea };
}

/**
 * Podíl objemu nádrže, který po úplném otevření průlomu zůstane za nejnižším prahem na cestě ven
 * (`kept`), a část, kterou drží práh ještě před patou hráze `toe` (`byDam`).
 */
function trapped({ grid, solver }, L, toe) {
  const z = Float32Array.from(grid.data), b = solver.breaches[0], out = new Float32Array(z.length).fill(L);
  b.cells.forEach((c, k) => { z[c] = b.zEnd[k]; });
  drainage(z, grid.width, grid.height, (i, level) => { if (level < L) out[i] = level; return level < L; });
  const below = toe ? out[grid.indexOf(...toe)] : -Infinity;
  let all = 0, kept = 0, byDam = 0;
  for (let i = 0; i < z.length; i++) {
    if (!solver.initialWet[i]) continue;
    all += L - z[i]; kept += out[i] - z[i]; byDam += Math.max(0, out[i] - Math.max(z[i], below));
  }
  return { kept: kept / all, byDam: byDam / all };
}

async function verify(id, tvar) {
  const n = nadrze.find((x) => x.id === id), t0 = performance.now();
  try {
    const vector = vectorProvider(await json(`../public/data/nadrze/${id}.json`));
    const dem = new DemProvider({ fetchBytes: cachedFetchBytes, maxTilesInMemory: 96 });
    const { r, damLine } = await prepareExistingDam(dem, { ...n, bathy: tvar[id] }, { vector });
    const e = r.existing, H = r.curve.h, inR = (L) => L >= H[0] - 1e-6 && L <= r.maxLevel + 1e-6;
    // vodní plocha ZABAGED patří k hladině v DMR, u snížené nádrže ke svému břehu
    const polyL = e.scan?.drawdown && e.scan.shore != null ? e.scan.shore : e.zs;
    const open = Math.min(e.normalLevel, r.maxLevel);
    const levels = [...e.a05.points.map((p) => p.level), e.zs + 0.01, r.maxLevel, (H[0] + r.maxLevel) / 2 + 0.111];
    const checks = levels.filter(inR).map((L) => {
      const d = direct(r, L), s = spread(r, L), c = atLevel(r.curve, L);
      return { L, spreadA: rel(s.area, d.area), spreadV: rel(s.volume, d.volume), curveA: rel(c.area, d.area), curveV: rel(c.volume, d.volume) };
    });
    const sb = await setupDamBreak(dem, r, { level: open, damLine, res: 20, downstreamKm: 2, mode: 'overtopping' });
    return {
      id, nazev: n.nazev, checks, ...trapped(sb, open, r.valley?.xy), s: (performance.now() - t0) / 1000,
      grows: H.every((_, i) => !i || (r.curve.area[i] >= r.curve.area[i - 1] && r.curve.volume[i] >= r.curve.volume[i - 1])),
      refL: e.ref.level, refV: e.ref.volume, dRef: rel(direct(r, e.ref.level).volume, e.ref.volume),
      open, depth: open - H[0], dScan: e.scan?.drawdown ? null : open - e.zs,
      polyL, polyA: e.waterPolyArea, dPoly: e.waterPolyArea && inR(polyL) ? rel(direct(r, polyL + 0.01).area, e.waterPolyArea) : null,
    };
  } catch (err) { return { id, nazev: n.nazev, error: String(err.message ?? err) }; }
}

if (process.argv.includes('--worker')) {
  const tvar = await json('../public/data/nadrze-tvar.json');
  process.on('message', async (id) => (id == null ? process.exit(0) : process.send(await verify(id, tvar))));
  process.send('ready');
  await new Promise(() => {});
}

const only = arg('--only')?.split(',');
const list = only ? nadrze.filter((n) => only.some((q) => String(n.id) === q || n.nazev.toLowerCase().includes(q.toLowerCase()))) : nadrze;
// nejdelší výpočty první (podle dávky); nádrže s velkou oblastí jen v prvních dvou procesech
const cost = new Map((await json('../data/batch/vysledky.json').catch(() => [])).map((r) => [r.id, r.attempts?.[0]?.s ?? 1]));
const queue = list.map((n) => n.id).sort((a, b) => (cost.get(b) ?? 1) - (cost.get(a) ?? 1));
const heavy = queue.filter((id) => cost.get(id) > 5), light = queue.filter((id) => !(cost.get(id) > 5));
const all = [];
await Promise.all(Array.from({ length: Math.min(+(arg('--jobs') ?? 4), list.length) }, (_, k) => new Promise((resolve, reject) => {
  const w = fork(fileURLToPath(import.meta.url), ['--worker'], { execArgv: ['--max-old-space-size=3500'] });
  w.on('message', (m) => {
    if (m !== 'ready') all.push(m);
    w.send((k < 2 && heavy.length ? heavy : light).shift() ?? null);
  });
  w.on('exit', (c) => (c ? reject(new Error(`pracovní proces skončil s kódem ${c}`)) : resolve()));
})));
if (arg('--out')) await writeFile(arg('--out'), JSON.stringify(all, null, 1));

const pc = (x, k = 2) => `${(100 * x).toFixed(k)} %`, m = (x) => `${x.toFixed(2)} m`;
const stat = (v, f = pc) => {
  const a = v.map(Math.abs).sort((p, q) => p - q), at = (p) => a[Math.floor((a.length - 1) * p)];
  return a.length ? `medián ${f(at(0.5), 3)}, 95. percentil ${f(at(0.95))}, nejvýš ${f(at(1))}` : '–';
};
const worst = (R, f, tol) => R.filter((r) => Math.abs(f(r)) > tol).sort((a, b) => Math.abs(f(b)) - Math.abs(f(a))).map((r) => `${r.nazev} ${f(r) > 0 ? '+' : ''}${pc(f(r), 1)}`).join(', ') || 'žádná';
const R = all.filter((r) => !r.error), C = R.flatMap((r) => r.checks), P = R.filter((r) => r.dPoly != null);
console.log(`${all.length} nádrží, ${C.length} hladin, chyb výpočtu ${all.length - R.length}`);
for (const r of all) if (r.error) console.log(`   ${r.nazev}: ${r.error}`);
console.log(`A) zátopa šířením po buňkách: plocha ${stat(C.map((c) => c.spreadA))}; objem ${stat(C.map((c) => c.spreadV))}`);
console.log(`B) čára H–A–V proti součtu: plocha ${stat(C.map((c) => c.curveA))}; objem ${stat(C.map((c) => c.curveV))}`);
console.log(`C) čára roste: ${R.filter((r) => r.grows).length} z ${R.length}`);
console.log(`D) objem při kalibrační kótě proti A05: ${stat(R.map((r) => r.dRef))}\n   nad 1 %: ${worst(R, (r) => r.dRef, 0.01)}`);
console.log(`E) plocha proti vodní ploše ZABAGED: ${stat(P.map((r) => r.dPoly))}\n   nad 10 %: ${worst(P, (r) => r.dPoly, 0.1)}`);
const empty = R.filter((r) => !(r.depth > 0.5)), S = R.filter((r) => r.dScan != null);
console.log(`F) hladina při otevření: prázdné nádrže ${empty.map((r) => r.nazev).join(', ') || 'žádné'}; proti hladině v DMR (${S.length} nádrží bez snížených) ${stat(S.map((r) => r.dScan), m)}`);
console.log(`G) po otevření průlomu neodteče: ${stat(R.map((r) => r.kept))}\n   nad 10 %: ${worst(R, (r) => r.kept, 0.1)}\n   z toho dno a těleso hráze zadrží: ${stat(R.map((r) => r.byDam))}\n   nad 5 %: ${worst(R, (r) => r.byDam, 0.05)}`);
console.log(`nejdelší výpočty: ${R.slice().sort((a, b) => b.s - a.s).slice(0, 5).map((r) => `${r.nazev} ${r.s.toFixed(0)} s`).join(', ')}`);
const off = (c) => Math.max(Math.abs(c.spreadA), Math.abs(c.spreadV)) > 1e-6 || Math.abs(c.curveV) > 0.005;
if (R.length < all.length || C.some(off) || R.some((r) => !r.grows || r.byDam > 0.25) || empty.length) process.exitCode = 1;
