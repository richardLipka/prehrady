// Předpřipravené vektory ZABAGED pro existující nádrže (public/data/nadrze/<id>.json,
// viz tools/prepare-nadrze.mjs). Pro statický web bez závislosti na živých dotazech:
// když uložená data pokrývají požadovanou obálku, vyfiltrují se lokálně (stejně jako
// dotaz ArcGIS „envelope intersects“), jinak se použije živý dotaz.
import { queryLayer } from './cuzkVector.js';

export const bboxOfCoords = (coords, b = [Infinity, Infinity, -Infinity, -Infinity]) => {
  if (typeof coords[0] === 'number') {
    if (coords[0] < b[0]) b[0] = coords[0]; if (coords[1] < b[1]) b[1] = coords[1];
    if (coords[0] > b[2]) b[2] = coords[0]; if (coords[1] > b[3]) b[3] = coords[1];
  } else for (const c of coords) bboxOfCoords(c, b);
  return b;
};
const contains = (o, i) => o[0] <= i[0] && o[1] <= i[1] && o[2] >= i[2] && o[3] >= i[3];
const intersects = (a, b) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];

/**
 * Vrátí funkci (layer, bbox, opt) → FeatureCollection. `data` = {layer: {bbox, features}}.
 * Počítadlo `stats` ukazuje, kolik dotazů se obsloužilo lokálně a kolik živě.
 */
export function vectorProvider(data, live = queryLayer) {
  const stats = { local: 0, live: 0 };
  const fn = async (layer, bbox, opt) => {
    const d = data?.[layer];
    if (d && contains(d.bbox, bbox)) {
      stats.local++;
      return { type: 'FeatureCollection', features: d.features.filter((f) => f.geometry && intersects(f.bbox ?? bboxOfCoords(f.geometry.coordinates), bbox)) };
    }
    stats.live++;
    return live(layer, bbox, opt);
  };
  fn.stats = stats;
  return fn;
}

/** Načte předpřipravená data nádrže (nebo null). `base` = absolutní adresa složky data/. */
export async function loadDamData(base, id) {
  try {
    const r = await fetch(`${base}nadrze/${id}.json`);
    return r.ok ? await r.json() : null;
  } catch { return null; }
}
