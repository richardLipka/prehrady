// Profil terénu pod osou hráze a kontrola jejího tvaru.
// Čistá funkce bez DOM – vstupem jsou body osy v EPSG:5514 a výšky navzorkované z DMR.

import { samplePolyline } from './rasterize.js';

/**
 * Body pro vzorkování profilu: krok volí tak, aby profil měl nejvýš maxPts bodů.
 * Každý bod nese index segmentu (seg) a staničení (s).
 */
export function profilePoints(line, res, maxPts = 1500) {
  let L = 0;
  for (let i = 1; i < line.length; i++) L += Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
  const step = Math.max(res / 2, L / maxPts);
  const pts = [];
  let s0 = 0;
  for (let i = 1; i < line.length; i++) {
    const part = samplePolyline([line[i - 1], line[i]], step);
    for (let k = i === 1 ? 0 : 1; k < part.length; k++) pts.push({ x: part[k].x, y: part[k].y, s: s0 + part[k].s, seg: i - 1 });
    s0 += part[part.length - 1].s;
  }
  return pts;
}

const f = (v, d = 1) => v.toLocaleString('cs-CZ', { minimumFractionDigits: d, maximumFractionDigits: d });
const segLen = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

function segmentsIntersect(a, b, c, d) {
  const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
}

/**
 * Rozbor profilu.
 * @param {number[][]} line vrcholy osy [[x,y],...] (EPSG:5514)
 * @param {{s:number,seg:number,z:number}[]} prof navzorkovaný profil (z = NaN bez dat)
 * @param {object} o
 * @param {number} o.damHeight výška hráze nad patou (pata = nejnižší bod terénu na ose)
 * @param {number} [o.crestLevel] pevná kóta koruny (má přednost před damHeight)
 * @param {number} [o.freeboard] bezpečnostní převýšení – kreslí se max. hladina
 * @returns {{crestLevel, zFoot, zMax, maxHeight, crestLength, bodies, vertices, segments, warnings:{level:'error'|'warn'|'info', text:string}[]}}
 */
export function analyzeDamProfile(line, prof, o) {
  const warnings = [];
  const valid = prof.filter((p) => isFinite(p.z));
  if (valid.length < 2) return { warnings: [{ level: 'error', text: 'Pod osou hráze nejsou výšková data.' }], segments: [], vertices: [], bodies: [] };
  if (valid.length < prof.length) warnings.push({ level: 'warn', text: `Část osy (${Math.round(100 * (1 - valid.length / prof.length))} %) leží mimo výškový model.` });

  let zFoot = Infinity, zMax = -Infinity, iFoot = 0;
  prof.forEach((p, i) => { if (isFinite(p.z)) { if (p.z < zFoot) { zFoot = p.z; iFoot = i; } if (p.z > zMax) zMax = p.z; } });
  const crest = o.crestLevel ?? zFoot + o.damHeight;
  const H = crest - zFoot;

  // souvislá tělesa hráze (úseky, kde je terén pod korunou)
  const bodies = [];
  let cur = null;
  for (let i = 0; i < prof.length; i++) {
    const below = isFinite(prof[i].z) && prof[i].z < crest;
    if (below && !cur) cur = { i0: i, i1: i, s0: prof[i].s, s1: prof[i].s, hmax: 0 };
    if (below) { cur.i1 = i; cur.s1 = prof[i].s; cur.hmax = Math.max(cur.hmax, crest - prof[i].z); }
    if (!below && cur) { bodies.push(cur); cur = null; }
  }
  if (cur) bodies.push(cur);
  const crestLength = bodies.reduce((a, b) => a + (b.s1 - b.s0), 0);

  // konce hráze
  const first = prof.find((p) => isFinite(p.z)), last = [...prof].reverse().find((p) => isFinite(p.z));
  if (zMax < crest) {
    warnings.push({ level: 'error', text: `Koruna (${f(crest, 1)} m n. m.) je vyšší než nejvyšší bod terénu na celé ose (${f(zMax, 1)} m n. m.) o ${f(crest - zMax, 1)} m – hráz se nikde nezavazuje do svahu a voda ji obteče. Prodlužte osu do svahů nebo snižte hráz.` });
  } else {
    for (const [p, name] of [[first, 'Začátek'], [last, 'Konec']]) {
      if (p.z < crest) warnings.push({ level: 'error', text: `${name} hráze leží ${f(crest - p.z, 1)} m pod korunou (terén ${f(p.z, 1)} m n. m.) – hráz není zavázaná do svahu, prodlužte ji.` });
    }
  }

  // vrcholy a segmenty
  const vertices = line.map((v, i) => {
    let s = 0;
    for (let k = 1; k <= i; k++) s += segLen(line[k - 1], line[k]);
    return { i, s, x: v[0], y: v[1], angle: 0 };
  });
  const segments = [];
  for (let i = 0; i + 1 < line.length; i++) {
    const ps = prof.filter((p) => p.seg === i && isFinite(p.z));
    const len = segLen(line[i], line[i + 1]);
    const zmin = Math.min(...ps.map((p) => p.z)), zmax = Math.max(...ps.map((p) => p.z));
    const hmax = Math.max(0, crest - zmin);
    // podíl délky segmentu, kde je hráz vyšší než 70 % maximální výšky
    const highShare = ps.length ? ps.filter((p) => crest - p.z > 0.7 * H).length / ps.length : 0;
    const az = Math.atan2(line[i + 1][0] - line[i][0], line[i + 1][1] - line[i][1]) * 180 / Math.PI;
    segments.push({ i, len, zmin, zmax, hmax, highShare, azimuth: (az + 360) % 360, aboveCrest: zmin >= crest });
  }
  for (let i = 1; i + 1 < line.length; i++) {
    const a = line[i - 1], b = line[i], c = line[i + 1];
    const d1 = Math.atan2(b[1] - a[1], b[0] - a[0]), d2 = Math.atan2(c[1] - b[1], c[0] - b[0]);
    let ang = Math.abs(d2 - d1) * 180 / Math.PI;
    if (ang > 180) ang = 360 - ang;
    vertices[i].angle = ang;
    // výška hráze ve vrcholu
    const pv = prof.reduce((best, p) => (Math.abs(p.s - vertices[i].s) < Math.abs(best.s - vertices[i].s) ? p : best), prof[0]);
    const hv = crest - pv.z;
    vertices[i].height = hv;
    if (ang > 120) warnings.push({ level: 'error', text: `Lom ${i}: osa se stáčí o ${f(ang, 0)}° – vrací se téměř zpět, tělesa obou segmentů se překrývají.` });
    else if (ang > 25 && hv > 0) warnings.push({ level: ang > 60 ? 'warn' : 'info', text: `Lom ${i} o ${f(ang, 0)}° leží v tělese hráze (výška ${f(hv, 1)} m) – svahy se na vnitřní straně lomu překrývají a na vnější se rozevírají, kubatura je jen orientační. ${ang > 60 ? 'Ostrý lom je staticky nevhodný, zvažte oblouk nebo přímou osu.' : ''}` });
  }
  for (let i = 0; i < line.length - 1; i++) for (let j = i + 2; j < line.length - 1; j++) {
    if (segmentsIntersect(line[i], line[i + 1], line[j], line[j + 1])) warnings.push({ level: 'error', text: `Segmenty ${i + 1} a ${j + 1} se kříží.` });
  }
  segments.forEach((sg, k) => {
    const inner = k > 0 && k < segments.length - 1;
    if (sg.aboveCrest && inner) warnings.push({ level: 'info', text: `Segment ${k + 1} leží celý nad korunou – hráz se tu dělí na samostatná tělesa.` });
    if (sg.len > 150 && sg.highShare > 0.6 && segments.length > 1) warnings.push({ level: 'warn', text: `Segment ${k + 1} (${f(sg.len, 0)} m) vede z velké části v plné výšce hráze – nejspíš běží podél údolí místo napříč.` });
  });
  const main = bodies.filter((b) => b.hmax >= Math.max(1, 0.1 * H)); // mělké terénní prohlubně nepočítáme
  const minor = bodies.length - main.length;
  if (main.length > 1) {
    warnings.push({ level: 'info', text: `Hráz tvoří ${main.length} ${main.length < 5 ? 'samostatná tělesa' : 'samostatných těles'} vyšší než ${f(Math.max(1, 0.1 * H), 1)} m (mezi nimi terén nad korunou, např. sedlo nebo ostroh)${minor ? ` a ${minor} ${minor === 1 ? 'mělkou hrázku' : minor < 5 ? 'mělké hrázky' : 'mělkých hrázek'}` : ''}.` });
  } else if (minor) {
    warnings.push({ level: 'info', text: `Kromě hlavního tělesa ${minor === 1 ? 'je na ose 1 mělké místo' : minor < 5 ? `jsou na ose ${minor} mělká místa` : `je na ose ${minor} mělkých míst`} pod korunou (nižší než ${f(Math.max(1, 0.1 * H), 1)} m) – tam stačí nízký násyp.` });
  }
  if (o.freeboard != null && H <= o.freeboard) warnings.push({ level: 'error', text: 'Výška hráze je menší než bezpečnostní převýšení.' });

  return { crestLevel: crest, zFoot, zMax, iFoot, sFoot: prof[iFoot].s, maxHeight: H, crestLength, bodies, vertices, segments, warnings };
}
