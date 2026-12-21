// Dávkové zpracování všech uložených nádrží (public/data/nadrze.json): objem a plocha
// modelu proti DIBAVOD A05, hledání postupu, který vede ke spolehlivým výsledkům.
//
// Pro každou nádrž zvlášť:
//  1. základní model (dno podle středu vodní plochy, a = 1) → odchylky ploch a objemů
//     při kótách stálého nadržení, zásobního prostoru a ovladatelné retence;
//  2. nesedí-li plocha (> 10 %): hledá hladinu, při níž model dá plochu A05
//     (posun kóty), a porovná s vodní plochou ZABAGED – rozliší chybu údaje / hladiny;
//  3. nesedí-li objem a plocha sedí: problém tvaru dna – postupně zkouší varianty
//     (osa toku jako nejhlubší místo řezu, podélný tvar z objemu stálého nadržení,
//     kombinace); dno zůstává nejhlubší na toku a u hráze;
//  4. co se nepodaří vyřešit, označí jako problematické a uloží ukázku s chybou.
//
// Výstup: data/batch/vysledky.json (vše), data/batch/problemy.json (ukázky k rozboru),
//         data/batch/souhrn.md, public/data/nadrze-tvar.json (osvědčené parametry dna).
// Použití: node tools/batch-reservoirs.mjs [--only název,…] [--from N] [--limit N]

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { DemProvider } from '../src/data/demProvider.js';
import { prepareExistingDam } from '../src/core/existingDam.js';
import { atLevel } from '../src/core/reservoir.js';
import { cachedFetchBytes } from './nodeFetch.mjs';

const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const only = arg('--only')?.split(',');
const from = +(arg('--from') ?? 0), limit = +(arg('--limit') ?? 1e9);
const TOL = 0.10;
const OUT = new URL('../data/batch/', import.meta.url);
await mkdir(OUT, { recursive: true });

const nadrze = JSON.parse(await readFile(new URL('../public/data/nadrze.json', import.meta.url), 'utf-8'));
// --problems: znovu jen problematické nádrže z minulého běhu, výsledky se sloučí
const problemsOnly = process.argv.includes('--problems');
const prev = problemsOnly ? JSON.parse(await readFile(new URL('vysledky.json', OUT), 'utf-8')) : null;
const list = problemsOnly ? nadrze.filter((n) => prev.some((r) => r.id === n.id && (r.status === 'problem' || r.status === 'chyba'))) : (only ? nadrze.filter((n) => only.some((q) => n.nazev.toLowerCase().includes(q.toLowerCase()))) : nadrze).slice(from, from + limit);

const rel = (m, o) => (m != null && o ? m / o - 1 : null);
const big = (d) => d != null && Math.abs(d) > TOL;
const r2 = (x, k = 3) => (x == null || !isFinite(x) ? null : +x.toFixed(k));

/**
 * Odchylky modelu od kontrolních bodů A05 (po výkladu src/core/a05.js). Objem při kalibrační
 * kótě je vynucený; hodnotí se ostatní spolehlivé objemy a všechny spolehlivé plochy.
 * Plocha A05 v rozporu s vodní plochou ZABAGED (při vyšší hladině menší, při nižší větší
 * o víc než 5 %) je chyba údaje – hodnotí se, ale nepočítá se jako chyba modelu.
 */
function metrics(r, n) {
  const e = r.existing, inR = (L) => L >= r.curve.h[0] - 1e-6 && L <= r.maxLevel + 1e-6;
  const polyA = e.waterPolyArea ?? null;
  const pts = e.a05.points.map((p) => {
    const m = inR(p.level) ? atLevel(r.curve, p.level) : null;
    const isRef = Math.abs(p.level - e.ref.level) < 0.05 && p.volume === e.ref.volume;
    const dV = !isRef && p.volumeOk && m && p.volume ? m.volume / p.volume - 1 : null;
    // malý objem (stálé nadržení rybníka): chyba pod 2 % referenčního objemu se nehodnotí
    let dVbad = dV != null && Math.abs(dV) > TOL && Math.abs(m.volume - p.volume) > 0.02 * e.ref.volume;
    // objem mezi kalibrační kótou a touto kótou leží celý nad hladinou v DMR – je dán
    // terénem, ne tvarem dna; nesoulad je chyba údaje A05 (objem neodpovídá ploše)
    let dataV = null;
    if (dVbad && p.level >= e.zs - 0.1 && e.ref.level >= e.zs - 0.5) {
      const dA05 = (p.volume - e.ref.volume) / 1e6, dMod = (m.volume - atLevel(r.curve, e.ref.level).volume) / 1e6;
      dataV = `přírůstek objemu ${e.ref.level}→${p.level} m: A05 ${dA05.toFixed(3)}, z DMR ${dMod.toFixed(3)} mil. m³`;
      dVbad = false;
    }
    let dataA = null;
    if (p.area && polyA) {
      if (e.zs >= p.level - 0.05 && polyA < 0.95 * p.area) dataA = `plocha A05 ${(p.area / 1e4).toFixed(1)} ha je větší než vodní plocha ZABAGED ${(polyA / 1e4).toFixed(1)} ha při vyšší hladině`;
      if (e.zs <= p.level + 0.05 && polyA > 1.05 * p.area) dataA = `plocha A05 ${(p.area / 1e4).toFixed(1)} ha je menší než vodní plocha ZABAGED ${(polyA / 1e4).toFixed(1)} ha při nižší hladině`;
    }
    const dA = p.areaOk && m && p.area ? m.area / p.area - 1 : null;
    // plocha nad hladinou v DMR je dána terénem: najde se hladina, při níž ji model má
    let shift = null;
    if (dA != null && Math.abs(dA) > TOL && p.level >= e.zs - 0.1) {
      const L = levelForArea(r.curve, p.area);
      if (L != null) shift = L - p.level;
    }
    if (shift != null && Math.abs(shift) <= 1 && !dataA) dataA = `plocha A05 ${(p.area / 1e4).toFixed(1)} ha odpovídá v DMR hladině ${(p.level + shift).toFixed(2)} m (${shift >= 0 ? '+' : ''}${shift.toFixed(2)} m proti kótě) – nejistota kóty nebo plochy`;
    return { key: p.key, level: p.level, V: p.volume, A: p.area, volumeOk: p.volumeOk, areaOk: p.areaOk, isRef,
      mV: m?.volume ?? null, mA: m?.area ?? null, dV, dVbad, dataV, dA, dAbad: dA != null && Math.abs(dA) > TOL && !dataA, dataA, out: !m };
  });
  const g = (k, f) => pts.find((p) => p.key === k)?.[f] ?? null;
  return {
    zs: e.zs, bed: e.bed, maxLevel: r.maxLevel, crest: e.crest, fit: e.fit, ref: { level: e.ref.level, what: e.ref.what },
    a05: { hyp: e.a05.hyp, notes: e.a05.notes },
    polyA: polyA ? polyA / 1e4 : null, pts,
    dV_stal: g('stal', 'dV'), dV_zas: g('zas', 'dV'), dV_ovl: g('ovl', 'dV'),
    dA_stal: g('stal', 'dA'), dA_zas: g('zas', 'dA'), dA_ovl: g('ovl', 'dA'),
    outOfRange: pts.filter((p) => p.out).map((p) => p.key),
    warnings: e.warnings,
  };
}
const areaBad = (m) => m.pts.some((p) => p.dAbad);
const volBad = (m) => m.pts.some((p) => p.dVbad);
// pořadí variant: nejdřív počet chybných bodů (stejná pravidla jako stav), pak součet odchylek
const score = (m) => m.pts.reduce((s, p) => s + (p.dVbad || p.dAbad ? 10 : 0) + (p.dV != null && p.dVbad ? Math.abs(p.dV) : p.dV != null ? Math.min(Math.abs(p.dV), TOL) : 0) + (p.dA != null && !p.dataA ? Math.abs(p.dA) : 0)
  // bod mimo rozsah modelu (dno nad kótou, přeliv pod ní) je horší než jakákoli odchylka
  + (p.out && !p.isRef && (p.volumeOk || p.areaOk) ? 1 : 0)
  + (p.isRef && p.mV ? Math.abs(p.mV / p.V - 1) * 5 : 0), 0);

/** Hladina, při níž má model plochu A (hledání po čáře H–A–V). */
function levelForArea(curve, A) {
  const { h, area } = curve;
  for (let i = 1; i < h.length; i++) if (area[i] >= A) return h[i - 1] + (h[i] - h[i - 1]) * (A - area[i - 1]) / (area[i] - area[i - 1] || 1);
  return null;
}

async function run(n, bathy) {
  const dem = new DemProvider({ fetchBytes: cachedFetchBytes, maxTilesInMemory: 96 });
  const t0 = Date.now();
  const { r } = await prepareExistingDam(dem, n, { bathy });
  return { r, m: metrics(r, n), s: (Date.now() - t0) / 1000 };
}

const VARIANTS = [
  { key: 'river', bathy: { shape: 'river', a: 1 }, why: 'nejhlubší místo řezu na ose toku' },
  { key: 'river+a', bathy: { shape: 'river', a: 'fit' }, why: 'osa toku + podélný tvar z objemu při nižší kótě' },
  { key: 'river+Dd', bathy: { shape: 'river', a: 1, Dd: 'fit' }, why: 'osa toku + hloubka u hráze z objemu při nižší kótě (výška hráze od základové spáry)' },
  { key: 'shore+a', bathy: { shape: 'shore', a: 'fit' }, why: 'střed vodní plochy + podélný tvar z objemu při nižší kótě' },
  { key: 'river+aA', bathy: { shape: 'river', a: 'fitA' }, why: 'osa toku + podélný tvar z plochy A05 při nižší kótě' },
  { key: 'river+DdA', bathy: { shape: 'river', a: 1, Dd: 'fitA' }, why: 'osa toku + hloubka u hráze z plochy A05 při nižší kótě' },
  { key: 'river+a+DdA', bathy: { shape: 'river', a: 'fit', Dd: 'fitA' }, why: 'osa toku + podélný tvar z objemu a hloubka u hráze z plochy při nižší kótě' },
  { key: 'shore+a+DdA', bathy: { shape: 'shore', a: 'fit', Dd: 'fitA' }, why: 'střed plochy + podélný tvar z objemu a hloubka u hráze z plochy při nižší kótě' },
];

const results = prev ? prev.slice() : [];
for (const n of list) {
  const rec = { id: n.id, nazev: n.nazev, tok: n.tok, typ: n.typ_hraze, a05: {
    kota_stal: n.kota_stal, kota_zas: n.kota_zas, kota_ovl: n.kota_ovl, obj_stal: n.obj_stal, obj_zas: n.obj_zas, obj_celk: n.obj_celk,
    pl_stal: n.pl_stal, pl_zas: n.pl_zas, pl_ovl: n.pl_ovl, vyska_hraze: n.vyska_hraze, delka_hraze: n.delka_hraze,
  }, attempts: [] };
  process.stdout.write(`${n.nazev.padEnd(34)} `);
  try {
    const base = await run(n, { shape: 'shore', a: 1 });
    rec.attempts.push({ key: 'base', ...base.m, s: base.s });
    let best = { key: 'base', ...base.m };
    // 2. plocha: hladina, při níž sedí plocha A05; srovnání s vodní plochou ZABAGED
    if (base.m.dA_zas != null && Math.abs(base.m.dA_zas) > TOL && n.pl_zas) { // informativní
      const Lfit = levelForArea(base.r.curve, n.pl_zas * 1e4);
      rec.area = {
        Lfit: r2(Lfit, 2), shift: Lfit != null ? r2(Lfit - n.kota_zas, 2) : null,
        polyVsA05: base.m.polyA ? r2(base.m.polyA / n.pl_zas - 1) : null,
        modelAtZs: r2(atLevel(base.r.curve, Math.min(base.r.maxLevel, base.m.zs + 0.01)).area / 1e4, 1),
      };
      // diagnóza: plocha A05 neodpovídá ani vodní ploše ZABAGED → údaj A05; posun do 1,5 m → kóta/hladina
      rec.area.diag = rec.area.polyVsA05 != null && Math.abs(rec.area.polyVsA05) > TOL && Math.abs(base.m.polyA / rec.area.modelAtZs - 1) < TOL
        ? 'plocha A05 neodpovídá vodní ploše ZABAGED (model sedí na ZABAGED) – údaj A05'
        : rec.area.shift != null && Math.abs(rec.area.shift) <= 1.5 ? `plocha A05 odpovídá hladině o ${rec.area.shift} m jinde`
          : rec.area.Lfit == null ? 'plochu A05 model nedosáhne (přeliv / okraj dat)' : 'velký rozdíl hladiny – podezřelá kóta nebo vodní plocha';
    }
    // 3. tvar dna: varianty, dokud objemy nesedí (nejvýš všechny tři)
    if (volBad(base.m) || areaBad(base.m)) {
      for (const v of VARIANTS) {
        const x = await run(n, v.bathy);
        rec.attempts.push({ key: v.key, why: v.why, ...x.m, s: x.s });
        if (score(x.m) < score(best) - 1e-6) best = { key: v.key, bathy: v.bathy, ...x.m };
        if (!volBad(x.m) && !areaBad(x.m)) break;
      }
    }
    rec.best = best.key;
    // do aplikace jdou výsledné číselné parametry (bez opakovaného hledání v prohlížeči)
    rec.bathy = best.bathy ? { shape: best.fit.shape, a: +best.fit.a.toFixed(3), ...(best.fit.DdFactor && Math.abs(best.fit.DdFactor - 1) > 1e-3 ? { Dd: +best.fit.DdFactor.toFixed(3) } : {}) } : null;
    const m = best;
    rec.status = !volBad(m) && !areaBad(m) ? (best.key === 'base' ? 'ok' : 'opraveno') : 'problem';
    // rozpory v A05 (výklad prostorů, nespolehlivé body, plochy proti ZABAGED)
    rec.dataNotes = [...m.a05.notes, ...m.pts.filter((p) => p.dataA).map((p) => `${p.key}: ${p.dataA}`), ...m.pts.filter((p) => p.dataV).map((p) => `${p.key}: ${p.dataV}`)];
    const f = (d) => (d == null ? '–' : `${(d * 100).toFixed(0)}%`);
    const pt = m.pts.map((p) => `${p.key}${p.isRef ? '*' : ''} V ${f(p.dV)}${p.volumeOk || p.V == null ? '' : '?'}${p.dataV ? '!' : ''} A ${f(p.dA)}${p.dataA ? '!' : ''}`).join(' | ');
    console.log(`${rec.status.padEnd(10)} ${best.key.padEnd(10)} ${m.a05.hyp.padEnd(8)} ${pt}  (${rec.attempts.reduce((s, a) => s + a.s, 0).toFixed(0)} s)`);
  } catch (e) {
    rec.status = 'chyba'; rec.error = String(e.message ?? e);
    console.log(`chyba: ${rec.error}`);
  }
  const k = results.findIndex((x) => x.id === rec.id);
  if (k >= 0) results[k] = rec; else results.push(rec);
  await writeFile(new URL('vysledky.json', OUT), JSON.stringify(results, null, 1));
}

// výstupy
const problems = results.filter((r) => r.status === 'problem' || r.status === 'chyba');
await writeFile(new URL('problemy.json', OUT), JSON.stringify(problems, null, 1));
const tvar = Object.fromEntries(results.filter((r) => r.status === 'opraveno' && r.bathy).map((r) => [r.id, r.bathy]));
if ((!only && from === 0) || problemsOnly) await writeFile(new URL('../public/data/nadrze-tvar.json', import.meta.url), JSON.stringify(tvar));
const cnt = (s) => results.filter((r) => r.status === s).length;
const pc = (d) => (d == null ? '–' : `${(d * 100).toFixed(0)} %`);
const md = [
  `# Dávkové zpracování nádrží (${new Date().toISOString().slice(0, 10)})`, '',
  `Celkem ${results.length}: v pořádku ${cnt('ok')}, opraveno tvarem dna ${cnt('opraveno')}, problematické ${cnt('problem')}, chyba ${cnt('chyba')}.`, '',
  '| nádrž | stav | varianta | A zás. | V stálé | V celk. | poznámka |', '|---|---|---|---|---|---|---|',
  ...results.map((r) => {
    const b = r.attempts?.find((a) => a.key === r.best) ?? {};
    return `| ${r.nazev} | ${r.status} | ${r.best ?? ''} | ${pc(b.dA_zas)} | ${pc(b.dV_stal)} | ${pc(b.dV_ovl)} | ${[r.error, r.area?.diag, ...(r.dataNotes ?? [])].filter(Boolean).join('; ')} |`;
  }),
];
await writeFile(new URL('souhrn.md', OUT), md.join('\n'));
console.log(`\nHotovo: ok ${cnt('ok')}, opraveno ${cnt('opraveno')}, problem ${cnt('problem')}, chyba ${cnt('chyba')}`);
