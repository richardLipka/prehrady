// Těleso nové hráze: příčný řez, tloušťka u paty, objem a hmotnost.
//
// Tři typy: sypaný val, přímá betonová zeď (tížná hráz) a betonová klenba – skořepina vyklenutá
// proti vodě. Rozměry vycházejí ze základních vzorců a z rozměrů českých hrází
// (docs/01-reserse.md, 4.6); jde o předběžný návrh, ne o statické posouzení.
//
// Příčný řez popisuje hloubka y pod korunou: do hloubky `neck` jsou líce svislé, níž se od sebe
// vzdalují o up + down metrů na metr výšky. Osa hráze, od které se počítá i zátopa, vede u sypané
// hráze středem koruny, u betonové jejím návodním lícem.

import { stationing } from './rasterize.js';

export const DAM_TYPES = ['fill', 'gravity', 'arch'];
/** Objemová hmotnost [t/m³]: hutněný násyp, prostý beton. */
export const DENSITY = { fill: 2, gravity: 2.4, arch: 2.4 };

/** Tíha vody [kN/m³]. */
const WATER = 9.81;
/** Tížná hráz: tloušťka na metr hloubky pod korunou. */
const GRAVITY_BATTER = 0.8;
/** Dovolené namáhání betonu klenby [kPa]. */
const ARCH_STRESS = 3500;
/** Vzepětí klenby k rozpětí. Parabola má ve vrcholu poloměr rozpětí/2 a do svahů se opírá pod 45°. */
const ARCH_RISE = 1 / 4;
/** Klenba se hodí do údolí nejvýš pětkrát širšího, než je hloubka; tlustší než 0,6 výšky už klenbou není. */
const ARCH_MAX_SPAN = 5, ARCH_MAX_RATIO = 0.6;

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

/** Obvyklé porušení: betonová nebo zděná hráz naráz, sypaná přelitím koruny. Typ nové hráze i podle A05. */
export const usualFailure = (type) => (/gravity|arch|beton|zdiv|oblouk|pilíř/i.test(type ?? '') ? 'instant' : 'overtopping');

/** Hloubka základové spáry pod terénem [m]: násyp leží na terénu, beton až na skále. */
export const foundation = (type, h) => (type === 'fill' || !(h > 0) ? 0 : Math.min(7, 0.4 * h));

/**
 * Příčný řez hráze.
 * @param {'fill'|'gravity'|'arch'} type
 * @param {number} H největší výška nad terénem [m]
 * @param {number} span rozpětí: vzdálenost míst, kde koruna vybíhá do svahů [m]
 * @returns {{type:string, crest:number, mid:number, neck:number, up:number, down:number}} šířka
 *   koruny, vzdálenost osy od jejího návodního okraje, hloubka svislé části [m], sklony líců
 *   (vodorovně na metr výšky)
 */
export function damSection(type, H, span) {
  if (type === 'fill') {
    // do 30 m zemní hráz s líci 1:3 a 1:2,25, od 60 m kamenitá s oběma 1:1,75, mezi tím plynule
    const rock = clamp((H - 30) / 30, 0, 1), crest = Math.max(3, 1.65 * Math.cbrt(H + 1.5));
    return { type, crest, mid: crest / 2, neck: 0, up: 3 - 1.25 * rock, down: 2.25 - 0.5 * rock };
  }
  const y = H + foundation(type, H);
  if (type === 'gravity') {
    const crest = clamp(0.14 * y, 4, 8);
    return { type, crest, mid: 0, neck: crest / GRAVITY_BATTER, up: 0, down: GRAVITY_BATTER };
  }
  // kotlový vzorec t = p·r/σ pro patu; tlustší než tížná hráz klenba být nemusí
  const crest = Math.max(4, 0.01 * (y + 1.2 * span)), r = span / (8 * ARCH_RISE);
  const base = Math.min(WATER * y * r / ARCH_STRESS, GRAVITY_BATTER * y);
  return { type, crest, mid: 0, neck: 0, up: 0, down: Math.max(0, base - crest) / y };
}

/** Vzdálenost líců od osy v hloubce y pod korunou [m]: [proti vodě, po vodě]. */
export function faces({ crest, mid, neck, up, down }, y) {
  const d = Math.max(0, y - neck);
  return [mid + up * d, crest - mid + down * d];
}

/** Plocha řezu od koruny do hloubky y [m²]. */
export const sectionArea = ({ crest, neck, up, down }, y) => (y > 0 ? crest * y + (up + down) * Math.max(0, y - neck) ** 2 / 2 : 0);

/**
 * Kolik vody pod hladinou vytlačí návodní část násypu [m³]: zátopa se počítá až k ose hráze.
 * @param {number[][]} profile terén pod osou [[staničení, kóta],…]
 */
export function displacedWater({ mid, up }, profile, crest, level) {
  let V = 0;
  for (let i = 1; i < profile.length; i++) {
    const z = (profile[i][1] + profile[i - 1][1]) / 2;
    if (z < level) V += (mid * (level - z) + up * ((crest - z) ** 2 - (crest - level) ** 2) / 2) * (profile[i][0] - profile[i - 1][0]);
  }
  return V;
}

/** Úsek hráze kolem nejnižšího místa osy, kde je terén pod korunou; konce jsou na úrovni koruny. */
function mainSpan(prof, crest) {
  let foot = -1;
  prof.forEach((p, i) => { if (p.z < crest && !(foot >= 0 && prof[foot].z <= p.z)) foot = i; });
  if (foot < 0) return null;
  const end = (dir) => {
    let i = foot;
    while (prof[i + dir]?.z < crest) i += dir;
    const a = prof[i], b = prof[i + dir];
    if (!(b?.z >= crest)) return a; // konec osy nebo dat, hráz tu není zavázaná
    const t = (crest - a.z) / (b.z - a.z);
    return { s: a.s + t * (b.s - a.s), x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
  };
  return { foot: prof[foot], from: end(-1), to: end(1) };
}

/**
 * Osa klenby: mezi svahy parabola vyklenutá proti vodě, dál do svahů osa, jak ji uživatel nakreslil.
 * @param {number[][]} line nakreslená osa [[x,y],…]
 * @param {{s:number, x:number, y:number, z:number}[]} prof terén pod ní
 * @param {number} crest kóta koruny
 * @param {1|-1} side strana nádrže, +1 = vlevo od směru osy
 */
export function archAxis(line, prof, crest, side, parts = 64) {
  const m = mainSpan(prof, crest);
  if (!m) return line;
  const { from: a, to: b } = m, dx = b.x - a.x, dy = b.y - a.y, { at } = stationing(line);
  const arc = Array.from({ length: parts + 1 }, (_, i) => {
    const t = i / parts, f = side * 4 * ARCH_RISE * t * (1 - t);
    return [a.x + t * dx - f * dy, a.y + t * dy + f * dx];
  });
  return [...line.filter((p) => at(...p) < a.s - 0.5), ...arc, ...line.filter((p) => at(...p) > b.s + 0.5)];
}

/**
 * Rozměry, objem a hmotnost hráze nad terénem pod osou.
 * @param {'fill'|'gravity'|'arch'} type
 * @param {{s:number, x:number, y:number, z:number}[]} prof terén pod osou (z = NaN bez dat)
 * @param {number} crest kóta koruny
 * @param {boolean} [drawn] osa je zatím jen nakreslená: klenba bude o prohnutí delší
 * @returns {{type, section, height, foundation, span, base, volume, mass, wide}|null}
 *   výška nad terénem a založení pod ním, rozpětí, šířka v základové spáře v nejvyšším místě [m],
 *   objem [m³], hmotnost [t]; wide = údolí je na klenbu moc široké; null = koruna je pod terénem
 */
export function damBody(type, prof, crest, drawn = false) {
  const m = mainSpan(prof, crest);
  if (!m) return null;
  const height = crest - m.foot.z, deep = foundation(type, height), span = Math.hypot(m.to.x - m.from.x, m.to.y - m.from.y);
  const section = damSection(type, height, span);
  let volume = 0;
  for (let i = 1; i < prof.length; i++) {
    const h = crest - (prof[i].z + prof[i - 1].z) / 2;
    if (!(h > 0)) continue;
    const t = ((prof[i].s + prof[i - 1].s) / 2 - m.from.s) / (m.to.s - m.from.s);
    const bend = drawn && type === 'arch' && t > 0 && t < 1 ? Math.hypot(1, 4 * ARCH_RISE * (1 - 2 * t)) : 1;
    volume += sectionArea(section, h + foundation(type, h)) * bend * (prof[i].s - prof[i - 1].s);
  }
  const [u, w] = faces(section, height + deep);
  return {
    type, section, height, foundation: deep, span, base: u + w, volume, mass: volume * DENSITY[type],
    wide: type === 'arch' && (span > ARCH_MAX_SPAN * height || u + w > ARCH_MAX_RATIO * (height + deep)),
  };
}
