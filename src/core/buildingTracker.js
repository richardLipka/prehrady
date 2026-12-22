// Sledování zasažených objektů během simulace protržení hráze.
// Budovy se do sledování přidávají průběžně (podle zaplaveného území, viz engine.js).
// Každá budova RÚIAN má seznam buněk 2D sítě (půdorys, u malých budov těžiště a vrchol);
// její stav se počítá z polí po buňkách – průběžné maximální hloubky a času prvního zaplavení –
// takže i budova dotažená později má správný čas zasažení a maximum. Budovy ZABAGED se známým
// druhem (škola, hasičská zbrojnice, zdravotnické zařízení…) se přiřadí k budově RÚIAN, ve které
// leží jejich těžiště; samostatně se sledují jen ty, pro které budova RÚIAN chybí.
import { fillPolygon } from './rasterize.js';
import { OBYTNE } from './impacts.js';
import { buildingKind, buildingUse } from './codeLists.js';

const polysOf = (g) => (!g ? [] : g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []);

export function centroid(rings) {
  const r = rings[0];
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const f = r[j][0] * r[i][1] - r[i][0] * r[j][1];
    a += f; cx += (r[j][0] + r[i][0]) * f; cy += (r[j][1] + r[i][1]) * f;
  }
  if (Math.abs(a) < 1e-9) { let x = 0, y = 0; for (const p of r) { x += p[0]; y += p[1]; } return [x / r.length, y / r.length]; }
  return [cx / (3 * a), cy / (3 * a)];
}
function inRing(x, y, r) {
  let ins = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    if ((r[i][1] > y) !== (r[j][1] > y) && x < (r[j][0] - r[i][0]) * (y - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) ins = !ins;
  }
  return ins;
}
const inPolys = (x, y, polys) => polys.some((rings) => inRing(x, y, rings[0]) && !rings.slice(1).some((h) => inRing(x, y, h)));

/** Druhy budov ZABAGED, které se v seznamu zvýrazní jako významné (veřejné, kritická infrastruktura). */
export const VYZNAMNE = /škol|nemoc|zdravot|sociál|hasič|polic|kostel|modlit|kaple|pošt|správní|soud|úřad|rozvodn|transformovn|čerpací stanice|vodojem|úpravn|čistírn|elektrárn|nádraž|divadl|muze|knihovn|sport|hotel|domov/i;
const VYZNAMNE_RUIAN = new Set([5, 9, 11, 14, 15, 16, 17, 28]);
const B = 200; // velikost buňky pomocného indexu pro přiřazení ZABAGED → RÚIAN [m]

/**
 * Prázdné sledování pro 2D síť.
 * @param {import('./grid.js').Grid} grid
 * @param {Uint8Array} [exclude] buňky, které se nepočítají (nádrž)
 */
export function createTracker(grid, exclude = null) {
  return { grid, exclude, items: [], seen: new Set(), bucket: new Map(), obce: { type: 'FeatureCollection', features: [] }, obecKod: new Set(),
    first: new Float64Array(0), maxD: new Float32Array(0), now: new Float32Array(0), tNow: 0 };
}

/**
 * Přidá stažené prvky (opakované – z dlaždic, které se překrývají – se přeskočí).
 * @returns {number} počet nově přidaných objektů
 */
export function addFeatures(T, { bud, obce, zab }) {
  const { grid, exclude } = T;
  const n0 = T.items.length;
  for (const f of obce?.features ?? []) {
    const k = f.properties?.kod ?? f.properties?.nazev;
    if (T.obecKod.has(k)) continue;
    T.obecKod.add(k); T.obce.features.push(f);
  }
  const cellsOf = (polys) => {
    const set = new Set();
    for (const rings of polys) {
      fillPolygon(grid, rings, (i) => set.add(i));
      for (const [x, y] of [centroid(rings), rings[0][0]]) { const i = grid.indexOf(x, y); if (i >= 0) set.add(i); }
    }
    return Int32Array.from([...set].filter((i) => !exclude?.[i]));
  };
  const key = (x, y) => `${Math.floor(x / B)},${Math.floor(y / B)}`;
  for (const f of bud?.features ?? []) {
    const p = f.properties ?? {};
    const polys = polysOf(f.geometry);
    if (!polys.length) continue;
    const [x, y] = centroid(polys[0]);
    const id = `R${p.kod ?? `${x.toFixed(1)},${y.toFixed(1)}`}`;
    if (T.seen.has(id)) continue;
    T.seen.add(id);
    const cells = cellsOf(polys);
    if (!cells.length) continue;
    const it = {
      id, src: 'RÚIAN', polys, cells, x, y,
      use: p.zpusobvyuzitikod ?? null,
      cp: p.cisladomovni ?? null, byty: p.pocetbytu ?? null, obytna: OBYTNE.has(p.zpusobvyuzitikod),
      kind: null, name: null, obec: null, feature: f, vyznamna: VYZNAMNE_RUIAN.has(p.zpusobvyuzitikod),
    };
    T.items.push(it);
    const k = key(x, y);
    if (!T.bucket.has(k)) T.bucket.set(k, []);
    T.bucket.get(k).push(it);
  }
  for (const f of zab?.features ?? []) {
    const p = f.properties ?? {};
    const polys = polysOf(f.geometry);
    if (!polys.length) continue;
    const [x, y] = centroid(polys[0]);
    const id = `Z${x.toFixed(1)},${y.toFixed(1)}`;
    if (T.seen.has(id)) continue;
    T.seen.add(id);
    let host = null;
    for (let dx = -1; dx <= 1 && !host; dx++) for (let dy = -1; dy <= 1 && !host; dy++) {
      for (const it of T.bucket.get(`${Math.floor(x / B) + dx},${Math.floor(y / B) + dy}`) ?? []) if (inPolys(x, y, it.polys)) { host = it; break; }
    }
    if (host) { host.kind = p.druhbud ?? null; host.name = p.jmeno ?? null; host.vyznamna ||= VYZNAMNE.test(p.druhbud ?? ''); continue; }
    const cells = cellsOf(polys);
    if (!cells.length) continue;
    T.items.push({ id, src: 'ZABAGED', polys, cells, x, y, use: null, kind: p.druhbud ?? null, name: p.jmeno ?? null, obec: null, obytna: false, vyznamna: VYZNAMNE.test(p.druhbud ?? ''), feature: f });
  }
  // obec podle těžiště (i u dřívějších objektů – obec mohla přibýt s novou dlaždicí)
  const obecPolys = T.obce.features.map((f) => ({ nazev: f.properties?.nazev, polys: polysOf(f.geometry) }));
  for (const it of T.items) if (!it.obec) it.obec = obecPolys.find((o) => inPolys(it.x, it.y, o.polys))?.nazev ?? null;
  const n = T.items.length;
  if (n !== n0) {
    const grow = (a, C, fill) => { const b = new C(n); if (fill != null) b.fill(fill); b.set(a); return b; };
    T.first = grow(T.first, Float64Array, NaN); T.maxD = grow(T.maxD, Float32Array); T.now = grow(T.now, Float32Array);
  }
  return n - n0;
}

/**
 * Přepočte stav objektů z polí po buňkách.
 * @param {Float32Array} hmax průběžná max. hloubka buněk
 * @param {Float32Array} first čas prvního zaplavení buněk [s] (NaN = dosud suchá)
 * @param {Float32Array} h hloubky v čase t
 */
export function refreshTracker(T, hmax, first, h, t) {
  const { items } = T;
  for (let j = 0; j < items.length; j++) {
    const c = items[j].cells;
    let m = 0, a = Infinity, d = 0;
    for (let k = 0; k < c.length; k++) {
      const i = c[k];
      if (hmax[i] > m) m = hmax[i];
      if (first[i] < a) a = first[i];
      if (h && h[i] > d) d = h[i];
    }
    T.maxD[j] = m; T.first[j] = isFinite(a) ? a : NaN; T.now[j] = d;
  }
  T.tNow = t;
}

/** Druh objektu v jazyce rozhraní: podle ZABAGED (škola, kostel…), jinak využití podle RÚIAN. */
export const objectType = (it) => (it.kind ? buildingKind(it.kind) : buildingUse(it.use));

/** Současná hloubka všech objektů pro libovolné pole hloubek (přehrávání). */
export function depthsAt(T, h, out = new Float32Array(T.items.length)) {
  for (let j = 0; j < T.items.length; j++) {
    const c = T.items[j].cells;
    let d = 0;
    for (let k = 0; k < c.length; k++) if (h[c[k]] > d) d = h[c[k]];
    out[j] = d;
  }
  return out;
}

/** Souhrn: počty zasažených (do času t, je-li zadán) a pod vodou právě teď. */
export function trackerSummary(T, now = T.now, t = null, minDepth = 0.05) {
  let hit = 0, wet = 0, vyz = 0;
  T.items.forEach((it, j) => {
    const was = T.maxD[j] > minDepth && (t == null || T.first[j] <= t + 1e-6);
    if (was) { if (it.src === 'RÚIAN') hit++; if (it.vyznamna) vyz++; }
    if (now[j] > minDepth && it.src === 'RÚIAN') wet++;
  });
  return { hit, wet, vyznamne: vyz };
}

/** Seznam zasažených objektů (do času t, je-li zadán) seřazený podle času prvního zaplavení. */
export function affectedList(T, now = T.now, t = null, minDepth = 0.05) {
  const out = [];
  T.items.forEach((it, j) => {
    if (!(T.maxD[j] > minDepth) || (t != null && !(T.first[j] <= t + 1e-6))) return;
    out.push({
      j, id: it.id, src: it.src, typ: objectType(it), name: it.name, cp: it.cp, obec: it.obec,
      t: T.first[j] === T.first[j] ? T.first[j] : null, maxD: T.maxD[j], now: now[j],
      obytna: it.obytna, vyznamna: !!it.vyznamna, byty: it.byty, x: it.x, y: it.y,
    });
  });
  return out.sort((a, b) => (a.t ?? Infinity) - (b.t ?? Infinity) || b.maxD - a.maxD);
}
