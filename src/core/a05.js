// Výklad údajů DIBAVOD A05 o prostorech nádrže a jejich fyzikální kontrola.
//
// A05 uvádí kóty (stálé nadržení, zásobní prostor, ovladatelná retence), objemy prostorů
// a plochy hladiny. Objemy ale nejsou zapsány jednotně – u části nádrží je zásobní prostor
// přírůstek nad stálým nadržením (obvyklý význam), u jiných už celkový objem při kótě
// zásobního prostoru; celkový objem někdy patří ke kótě zásobního prostoru, ne retence.
// Správný výklad poznáme fyzikálně: mezi dvěma kótami musí přírůstek objemu odpovídat
// ploše hladiny × rozdílu kót (plocha je mezi plochou při dolní a horní kótě):
//
//   A(L1) ≲ ΔV / ΔL ≲ A(L2)
//
// Body, které s ostatními nesouhlasí ani v nejlepším výkladu, jsou označeny jako
// nespolehlivé – nepoužijí se ke kalibraci dna ani k hodnocení modelu.

import { t as tr, num } from './i18n.js';
const pos = (v) => v != null && v > 0;

/**
 * Kóta stálého nadržení níž, než může ležet dno: hloubka pod nejvyšší kótou větší než
 * 1,5násobek výšky hráze + 5 m (Bystřička 272,4 m místo 372,4 m) – překlep v A05.
 */
export function badDeadLevel(n) {
  const top = Math.max(n.kota_zas || 0, n.kota_ovl || 0);
  return pos(n.kota_stal) && pos(n.vyska_hraze) && top > 0 && top - n.kota_stal > 1.5 * n.vyska_hraze + 5;
}

/** Kontrolní body A05 (úroveň, objem m³, plocha m²) podle výkladu. */
function points(n, hyp) {
  const st = pos(n.obj_stal) ? n.obj_stal * 1e6 : null;
  const zs = pos(n.obj_zas) ? n.obj_zas * 1e6 : n.obj_zas === 0 ? 0 : null;
  const ce = pos(n.obj_celk) ? n.obj_celk * 1e6 : null;
  const lz = pos(n.kota_zas) ? n.kota_zas : null;
  const lo = pos(n.kota_ovl) && (!lz || n.kota_ovl >= lz) ? n.kota_ovl : lz;
  const P = [];
  if (pos(n.kota_stal) && !badDeadLevel(n)) P.push({ key: 'stal', level: n.kota_stal, volume: st, area: pos(n.pl_stal) ? n.pl_stal * 1e4 : null });
  if (lz) {
    let v = null;
    if (hyp === 'inc' || hyp === 'celk=zas') v = st != null && zs != null ? st + zs : zs;
    else if (hyp === 'cum') v = zs || null;
    if (hyp === 'celk=zas' && ce != null) v = ce;
    P.push({ key: 'zas', level: lz, volume: v, area: pos(n.pl_zas) ? n.pl_zas * 1e4 : null });
  }
  if (lo && ce != null && hyp !== 'celk=zas') P.push({ key: 'ovl', level: lo, volume: ce, area: pos(n.pl_ovl) ? n.pl_ovl * 1e4 : null });
  else if (lo && lo > (lz ?? 0) + 0.05 && pos(n.pl_ovl)) P.push({ key: 'ovl', level: lo, volume: null, area: n.pl_ovl * 1e4 });
  // u nádrže bez kóty stálého nadržení nemá objem stálého nadržení úroveň – nepoužije se
  return P;
}

/** Nesoulad dvojice bodů (0 = fyzikálně možné). */
function pairPenalty(p, q) {
  if (p.volume == null || q.volume == null) return 0;
  const dL = q.level - p.level;
  if (dL < 0.05) return Math.abs(Math.log((q.volume + 1) / (p.volume + 1)));
  const s = (q.volume - p.volume) / dL;
  if (s <= 0) return 3;
  const A1 = p.area ?? q.area, A2 = q.area ?? p.area;
  if (!A1) return 0;
  const r1 = s / Math.min(A1, A2), r2 = s / Math.max(A1, A2);
  // přírůstek objemu má ležet mezi plochou při dolní a horní kótě (tolerance 25 %, 15 %)
  return Math.max(0, Math.log(0.75 / r1), Math.log(r2 / 1.15));
}

/** Nesoulad ploch: plocha nesmí s hladinou klesat. */
function areaPenalty(P) {
  let pen = 0;
  for (let i = 1; i < P.length; i++) {
    const a = P[i - 1].area, b = P[i].area;
    if (a && b && b < a * 0.97) pen += Math.log(a / b);
  }
  return pen;
}

/**
 * Objem nemůže patřit ke kótě: už vrstva vody mezi hladinou v DMR a kótou nad vodní plochou
 * by měla víc (pod hladinou v DMR by nezbylo nic).
 */
const impossible = (p, zs, polyArea) => zs != null && polyArea > 0 && p.volume != null && p.level > zs + 0.3 && polyArea * (p.level - zs) > p.volume;

/**
 * Výklad A05: vybere výklad objemů s nejmenším fyzikálním rozporem a označí nespolehlivé body.
 * @param {object} n záznam A05
 * @param {number|null} [zs] hladina v DMR a `polyArea` plocha vody při ní [m²] – vyřadí objemy,
 *   které ke své kótě patřit nemohou
 * @returns {{hyp:string, points:object[], notes:string[], penalty:number}}
 */
export function interpretA05(n, zs = null, polyArea = null) {
  const hyps = ['inc', 'cum'];
  const st = n.obj_stal ?? 0, ce = n.obj_celk;
  if (ce && pos(n.obj_zas) && Math.abs(st + n.obj_zas - ce) <= 0.02 * ce && pos(n.kota_ovl) && n.kota_ovl > (n.kota_zas ?? 0) + 0.05) hyps.push('celk=zas');
  let best = null;
  for (const h of hyps) {
    const P = points(n, h).sort((a, b) => a.level - b.level);
    let pen = 0;
    for (let i = 1; i < P.length; i++) pen += pairPenalty(P[i - 1], P[i]);
    // výklad 'cum' / 'celk=zas' jen při zřetelném zlepšení
    const bias = h === 'inc' ? 0 : 0.05;
    if (!best || pen + bias < best.penalty) best = { hyp: h, points: P, penalty: pen + bias };
  }
  const P = best.points;
  // spolehlivost objemů: největší skupina bodů, které si navzájem neodporují (rozpor > 0,3);
  // z podobně velkých ta s vyššími kótami (stálé nadržení se v A05 plete nejčastěji)
  const Q = P.filter((p) => p.volume != null && !impossible(p, zs, polyArea));
  let keep = [];
  for (let m = (1 << Q.length) - 1; m > 0; m--) {
    const S = Q.filter((_, i) => (m >> i) & 1);
    if (S.length > keep.length && S.every((p, i) => !i || pairPenalty(S[i - 1], p) <= 0.3)) keep = S;
  }
  for (const p of P) p.volumeOk = keep.includes(p);
  for (const p of P) p.areaOk = p.area != null;
  for (let i = 1; i < P.length; i++) {
    const a = P[i - 1].area, b = P[i].area;
    if (a && b && b < a * 0.97) { P[i - 1].areaOk = false; P[i].areaOk = false; }
  }
  const notes = [];
  const name = { stal: tr('stálé nadržení', 'dead storage'), zas: tr('zásobní prostor', 'conservation pool'), ovl: tr('ovladatelná retence', 'flood-control pool') };
  if (best.hyp === 'cum') notes.push(tr('objem zásobního prostoru v A05 je celkový objem při jeho kótě (ne přírůstek nad stálým nadržením)', 'the A05 conservation-pool volume is the total volume at its level (not the increment above dead storage)'));
  if (best.hyp === 'celk=zas') notes.push(tr('celkový objem v A05 patří ke kótě zásobního prostoru (= stálé + zásobní), objem retence chybí', 'the A05 total volume belongs to the conservation-pool level (= dead + conservation), the flood-control volume is missing'));
  if (badDeadLevel(n)) notes.push(tr(`kóta stálého nadržení ${num(n.kota_stal, 2)} m n. m. v A05 leží hluboko pod základem hráze – překlep, nepoužije se`, `the A05 dead-storage level ${num(n.kota_stal, 2)} m a.s.l. lies far below the dam foundation – a typo, not used`));
  for (const p of P) if (p.volume != null && !p.volumeOk) notes.push(tr(`objem ${name[p.key]} v A05 je fyzikálně v rozporu s ostatními kótami a plochami`, `the A05 volume of the ${name[p.key]} physically contradicts the other levels and areas`));
  for (const p of P) if (p.area != null && !p.areaOk) notes.push(tr(`plocha ${name[p.key]} v A05 je v rozporu s plochami při ostatních kótách`, `the A05 area of the ${name[p.key]} contradicts the areas at the other levels`));
  return { hyp: best.hyp, points: P, notes, penalty: best.penalty, areaPenalty: areaPenalty(P) };
}

/**
 * Běžná provozní hladina: kóta zásobního prostoru. Rybníky ji v A05 nemají (0 = neuvedeno);
 * u nich platí stálé nadržení, pokud k němu sedí objem, jinak kóta s referenčním objemem.
 * @param {object} n záznam A05
 * @param {{key:string, level:number, volumeOk:boolean}[]} pts body podle výkladu (interpretA05)
 * @param {{level:number}} ref referenční objem a jeho kóta
 */
export function normalLevel(n, pts, ref) {
  if (pos(n.kota_zas)) return n.kota_zas;
  return pts.find((p) => p.key === 'stal' && p.volumeOk)?.level ?? ref.level;
}

/**
 * Referenční objem pro kalibraci dna a případný druhý objem (nižší kóta).
 * @param {object} n záznam A05
 * @param {number} [zs] hladina v DMR a `polyArea` plocha vody při ní: objem, který ke své
 *   kótě patřit nemůže, se vyřadí a výklad ostatních bodů se určí bez něj
 */
export function a05Reference(n, zs = null, polyArea = null) {
  const I = interpretA05(n, zs, polyArea);
  const V = I.points.filter((p) => p.volumeOk);
  if (!V.length) return { ...I, ref: null, second: null };
  const what = { stal: tr('stálé nadržení', 'dead storage'), zas: tr('stálé nadržení + zásobní prostor', 'dead storage + conservation pool'), ovl: tr('celkový objem', 'total volume') };
  const conflict = I.hyp !== 'inc' || I.points.some((p) => p.volume != null && !p.volumeOk);
  const suffix = conflict ? tr(' (údaje A05 o prostorech si odporují – použit fyzikálně konzistentní výklad)', ' (the A05 pool data contradict each other – a physically consistent interpretation is used)') : '';
  let ref = V.find((p) => p.key === 'zas') ?? V.find((p) => p.key === 'ovl') ?? V[0];
  // celkový objem při téže kótě má přednost (údaj uváděný nejčastěji a nejspolehlivěji)
  const same = V.find((p) => p.key === 'ovl' && Math.abs(p.level - ref.level) < 0.05);
  if (same) ref = same;
  const second = V.filter((p) => p.level < ref.level - 0.3).pop() ?? null;
  return {
    ...I,
    ref: { level: ref.level, volume: ref.volume, what: (ref.key === 'zas' && I.hyp === 'cum' ? tr('objem při kótě zásobního prostoru', 'volume at the conservation-pool level') : what[ref.key]) + suffix, key: ref.key, note: ref.note },
    second: second && { level: second.level, volume: second.volume, key: second.key },
  };
}
