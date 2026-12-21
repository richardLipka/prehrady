// Dopady zátopy / povodňové vlny: budovy, části obcí (obyvatelé), plocha v obcích.
// Vstupem jsou GeoJSON vrstvy v EPSG:5514 (src/data/cuzkVector.js) a rastr hloubek.
import { fillPolygon } from './rasterize.js';
import { t as tr, locale } from './i18n.js';

const polysOf = (geom) => geom.type === 'Polygon' ? [geom.coordinates] : geom.type === 'MultiPolygon' ? geom.coordinates : [];

/**
 * Budovy zasažené vodou: hloubka se vzorkuje ve všech buňkách půdorysu
 * (u malých budov alespoň v buňce těžiště).
 * @param {object} fc GeoJSON polygonů budov (EPSG:5514)
 * @param {import('./grid.js').Grid} grid
 * @param {Float32Array} depth hloubky (NaN = sucho)
 * @param {Float32Array} [arrival] čas prvního zaplavení buněk [s] (NaN = nezaplaveno) – vlna
 * @returns {{feature:object, maxDepth:number, arrival?:number|null}[]}
 */
export function floodedBuildings(fc, grid, depth, arrival = null) {
  const out = [];
  for (const f of fc.features) {
    let maxD = 0, any = false, first = Infinity;
    const hit = (i) => { const d = depth[i]; if (d > 0) { any = true; if (d > maxD) maxD = d; if (arrival && arrival[i] < first) first = arrival[i]; } };
    for (const rings of polysOf(f.geometry)) {
      fillPolygon(grid, rings, hit);
      // malé budovy (menší než buňka): vzorek v prvním vrcholu a těžišti
      const ring = rings[0];
      let cx = 0, cy = 0;
      for (const p of ring) { cx += p[0]; cy += p[1]; }
      for (const [x, y] of [[cx / ring.length, cy / ring.length], ring[0]]) {
        const i = grid.indexOf(x, y);
        if (i >= 0) hit(i);
      }
    }
    if (any) out.push({ feature: f, maxDepth: maxD, ...(arrival ? { arrival: isFinite(first) ? first : null } : {}) });
  }
  return out;
}

/** Zatopená plocha v jednotlivých obcích (RÚIAN obec, EPSG:5514); s `arrival` i čas prvního zaplavení obce. */
export function areaByMunicipality(obce, grid, depth, arrival = null) {
  const res = [];
  for (const f of obce.features) {
    let n = 0, first = Infinity;
    for (const rings of polysOf(f.geometry)) fillPolygon(grid, rings, (i) => { if (depth[i] > 0) { n++; if (arrival && arrival[i] < first) first = arrival[i]; } });
    if (n) res.push({ kod: f.properties.kod, nazev: f.properties.nazev, area: n * grid.cellArea, ...(arrival ? { arrival: isFinite(first) ? first : null } : {}) });
  }
  return res.sort((a, b) => b.area - a.area);
}

/** Kategorie hloubky / ohrožení (orientačně dle metodiky map povodňového ohrožení). */
export function depthClass(d) {
  if (!(d > 0)) return 0;
  if (d < 0.5) return 1;
  if (d < 1.5) return 2;
  if (d < 3) return 3;
  return 4;
}

/**
 * Souhrn budov: počty podle hloubky, podle způsobu využití a podle části obce.
 * Odhad obyvatel: podíl zasažených obytných budov v části obce × počet obyvatel části
 * (ZABAGED "Definiční bod části obce" má atribut poc_obyv).
 */
export function summarizeBuildings(flooded, castiObce = [], totalsByCast = {}) {
  const byDepth = [0, 0, 0, 0, 0];
  const byUse = {};
  const byCast = {};
  for (const b of flooded) {
    byDepth[depthClass(b.maxDepth)]++;
    const p = b.feature.properties ?? {};
    const use = p.zpusobvyuzitikod ?? 'neuvedeno';
    byUse[use] = (byUse[use] ?? 0) + 1;
    if (p.castobce != null) byCast[p.castobce] = (byCast[p.castobce] ?? 0) + 1;
  }
  const people = [];
  for (const [kod, n] of Object.entries(byCast)) {
    const c = castiObce.find((x) => String(x.properties?.kod_cob ?? x.properties?.kod) === String(kod));
    const total = totalsByCast[kod];
    if (c && total) people.push({ kod, nazev: c.properties.nazev, buildings: n, total, est: Math.round(c.properties.poc_obyv * Math.min(1, n / total)) });
  }
  return { count: flooded.length, byDepth, byUse, byCast, people, estPeople: people.reduce((s, p) => s + p.est, 0) };
}

/** Číselník RÚIAN – způsob využití stavebního objektu (doména pole zpusobvyuzitikod, ČÚZK 12/2026). */
export const ZPUSOB_VYUZITI = {
  1: 'průmyslový objekt', 2: 'zemědělská usedlost', 3: 'objekt k bydlení', 4: 'objekt lesního hospodářství',
  5: 'objekt občanské vybavenosti', 6: 'bytový dům', 7: 'rodinný dům', 8: 'stavba pro rodinnou rekreaci',
  9: 'stavba pro shromažďování osob', 10: 'stavba pro obchod', 11: 'stavba ubytovacího zařízení',
  12: 'stavba pro výrobu a skladování', 13: 'zemědělská stavba', 14: 'stavba pro administrativu',
  15: 'stavba občanského vybavení', 16: 'stavba technického vybavení', 17: 'stavba pro dopravu', 18: 'garáž',
  19: 'jiná stavba', 20: 'víceúčelová stavba', 21: 'skleník', 22: 'přehrada', 23: 'hráz přehrazující vodní tok',
  24: 'protipovodňová hráz', 25: 'hráz umělé nádrže', 26: 'jez', 27: 'stavba k plavebním účelům',
  28: 'vodní elektrárna', 29: 'odkaliště', 30: 'rozestavěné jednotky',
};
const ZPUSOB_VYUZITI_EN = {
  1: 'industrial building', 2: 'farmstead', 3: 'residential building', 4: 'forestry building',
  5: 'civic amenity building', 6: 'apartment building', 7: 'family house', 8: 'recreational cottage',
  9: 'assembly building', 10: 'retail building', 11: 'accommodation building',
  12: 'production and storage building', 13: 'agricultural building', 14: 'office building',
  15: 'public facility building', 16: 'technical facility', 17: 'transport building', 18: 'garage',
  19: 'other building', 20: 'multi-purpose building', 21: 'greenhouse', 22: 'dam', 23: 'dam across a stream',
  24: 'flood levee', 25: 'reservoir dam', 26: 'weir', 27: 'navigation structure',
  28: 'hydropower plant', 29: 'tailings pond', 30: 'units under construction',
};
/** Název způsobu využití v jazyce rozhraní (undefined pro neznámý kód). */
export const useName = (k) => tr(ZPUSOB_VYUZITI[k], ZPUSOB_VYUZITI_EN[k]);
export const OBYTNE = new Set([2, 3, 6, 7]);

/**
 * Odhad počtu obyvatel v zasažených budovách: Σ bytů × průměrný počet osob na byt
 * (RÚIAN pocetbytu; rodinný dům bez údaje = 1 byt). Výchozí 2,3 osoby/byt (orientačně dle SLDB 2021).
 */
export function estimatePeople(flooded, personsPerDwelling = 2.3) {
  let dwellings = 0;
  for (const b of flooded) {
    const p = b.feature.properties ?? {};
    if (!OBYTNE.has(p.zpusobvyuzitikod)) continue;
    dwellings += p.pocetbytu > 0 ? p.pocetbytu : 1;
  }
  return { dwellings, people: Math.round(dwellings * personsPerDwelling) };
}
