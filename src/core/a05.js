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

import { t as tr, locale } from './i18n.js';
const pos = (v) => v != null && v > 0;

/** Kontrolní body A05 (úroveň, objem m³, plocha m²) podle výkladu. */
function points(n, hyp) {
  const st = pos(n.obj_stal) ? n.obj_stal * 1e6 : null;
  const zs = pos(n.obj_zas) ? n.obj_zas * 1e6 : n.obj_zas === 0 ? 0 : null;
  const ce = pos(n.obj_celk) ? n.obj_celk * 1e6 : null;
  const lz = pos(n.kota_zas) ? n.kota_zas : null;
  const lo = pos(n.kota_ovl) && (!lz || n.kota_ovl >= lz) ? n.kota_ovl : lz;
  const P = [];
  if (pos(n.kota_stal)) P.push({ key: 'stal', level: n.kota_stal, volume: st, area: pos(n.pl_stal) ? n.pl_stal * 1e4 : null });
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
 * Výklad A05: vybere výklad objemů s nejmenším fyzikálním rozporem a označí nespolehlivé body.
 * @returns {{hyp:string, points:object[], notes:string[], penalty:number}}
 */
export function interpretA05(n) {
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
  // spolehlivost objemů: bod, jehož všechny vazby jsou v rozporu (> 0,3), je nespolehlivý;
  // při rozporu jediné dvojice je nespolehlivý nižší bod (stálé nadržení se v A05 plete nejčastěji)
  for (const p of P) p.volumeOk = p.volume != null;
  // opakovaně: mezi zbylými spolehlivými body hledá rozpornou dvojici; nespolehlivý je bod,
  // který nesouhlasí s oběma sousedy, jinak nižší bod (stálé nadržení se v A05 plete nejčastěji)
  for (let it = 0; it < P.length; it++) {
    const Q = P.filter((p) => p.volumeOk);
    const bad = [];
    for (let i = 1; i < Q.length; i++) if (pairPenalty(Q[i - 1], Q[i]) > 0.3) bad.push(i);
    if (!bad.length) break;
    const i = bad[0];
    (bad.includes(i + 1) ? Q[i] : Q[i - 1]).volumeOk = false;
  }
  for (const p of P) p.areaOk = p.area != null;
  for (let i = 1; i < P.length; i++) {
    const a = P[i - 1].area, b = P[i].area;
    if (a && b && b < a * 0.97) { P[i - 1].areaOk = false; P[i].areaOk = false; }
  }
  const notes = [];
  const name = { stal: tr('stálé nadržení', 'dead storage'), zas: tr('zásobní prostor', 'conservation pool'), ovl: tr('ovladatelná retence', 'flood-control pool') };
  if (best.hyp === 'cum') notes.push(tr('objem zásobního prostoru v A05 je celkový objem při jeho kótě (ne přírůstek nad stálým nadržením)', 'the A05 conservation-pool volume is the total volume at its level (not the increment above dead storage)'));
  if (best.hyp === 'celk=zas') notes.push(tr('celkový objem v A05 patří ke kótě zásobního prostoru (= stálé + zásobní), objem retence chybí', 'the A05 total volume belongs to the conservation-pool level (= dead + conservation), the flood-control volume is missing'));
  for (const p of P) if (p.volume != null && !p.volumeOk) notes.push(tr(`objem ${name[p.key]} v A05 je fyzikálně v rozporu s ostatními kótami a plochami`, `the A05 volume of the ${name[p.key]} physically contradicts the other levels and areas`));
  for (const p of P) if (p.area != null && !p.areaOk) notes.push(tr(`plocha ${name[p.key]} v A05 je v rozporu s plochami při ostatních kótách`, `the A05 area of the ${name[p.key]} contradicts the areas at the other levels`));
  return { hyp: best.hyp, points: P, notes, penalty: best.penalty, areaPenalty: areaPenalty(P) };
}

/**
 * Referenční objem pro kalibraci dna a případný druhý objem (nižší kóta).
 * @param {object} n záznam A05
 * @param {number} [zs] hladina v DMR – je-li kóta vysoko nad ní (snímkováno při nízké
 *   hladině), vybere se spolehlivý bod nejblíž pod hladinou v DMR
 */
export function a05Reference(n, zs = null, polyArea = null) {
  const I = interpretA05(n);
  const V = I.points.filter((p) => p.volumeOk);
  if (!V.length) return { ...I, ref: null, second: null };
  const what = { stal: tr('stálé nadržení', 'dead storage'), zas: tr('stálé nadržení + zásobní prostor', 'dead storage + conservation pool'), ovl: tr('celkový objem', 'total volume') };
  const conflict = I.hyp !== 'inc' || I.points.some((p) => p.volume != null && !p.volumeOk);
  const suffix = conflict ? tr(' (údaje A05 o prostorech si odporují – použit fyzikálně konzistentní výklad)', ' (the A05 pool data contradict each other – a physically consistent interpretation is used)') : '';
  let ref = V.find((p) => p.key === 'zas') ?? V.find((p) => p.key === 'ovl') ?? V[0];
  // celkový objem při téže kótě má přednost (údaj uváděný nejčastěji a nejspolehlivěji)
  const same = V.find((p) => p.key === 'ovl' && Math.abs(p.level - ref.level) < 0.05);
  if (same) ref = same;
  if (zs != null && polyArea && ref.level > zs + 0.3 && polyArea * (ref.level - zs) > 1.2 * ref.volume) {
    // kóta vysoko nad hladinou v DMR, k níž objem patřit nemůže – nádrž snímkována při
    // nízké hladině: použije se nejvyšší spolehlivý bod do 0,3 m nad hladinou v DMR
    const low = V.filter((p) => p.level <= zs + 0.3).pop();
    if (low) ref = { ...low, note: tr(`kóta ${ref.level} m n. m. je vysoko nad hladinou v DMR – kalibrace na ${what[low.key]}`, `level ${ref.level} m a.s.l. is far above the DEM water level – calibrated to ${what[low.key]}`) };
  }
  const second = V.filter((p) => p.level < ref.level - 0.3).pop() ?? null;
  return {
    ...I,
    ref: { level: ref.level, volume: ref.volume, what: (ref.key === 'zas' && I.hyp === 'cum' ? tr('objem při kótě zásobního prostoru', 'volume at the conservation-pool level') : what[ref.key]) + suffix, key: ref.key, note: ref.note },
    second: second && { level: second.level, volume: second.volume, key: second.key },
  };
}
