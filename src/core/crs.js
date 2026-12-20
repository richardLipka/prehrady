// Souřadnicové systémy. Výpočty probíhají v S-JTSK / Křovák East North (EPSG:5514),
// který je nativní pro data ČÚZK (DMR 4G/5G, RÚIAN, ZABAGED) a je metrický,
// takže plocha buňky je přesně res². Zobrazení v mapě je ve WGS84 / Web Mercator.
import proj4 from 'proj4';

export const EPSG5514 =
  '+proj=krovak +lat_0=49.5 +lon_0=24.83333333333333 +alpha=30.28813972222222 ' +
  '+k=0.9999 +x_0=0 +y_0=0 +ellps=bessel ' +
  '+towgs84=570.8,85.7,462.8,4.998,1.587,5.261,3.56 +units=m +no_defs';

proj4.defs('EPSG:5514', EPSG5514);

const fwd = proj4('EPSG:4326', 'EPSG:5514');

/** [lon, lat] -> [x, y] v EPSG:5514 (obě souřadnice záporné) */
export function toJtsk(lon, lat) {
  return fwd.forward([lon, lat]);
}

/** [x, y] EPSG:5514 -> [lon, lat] */
export function toWgs(x, y) {
  return fwd.inverse([x, y]);
}

/** Převede obálku v 5514 na obálku ve WGS84 (vezme rohy i středy hran kvůli zakřivení). */
export function bboxToWgs([xmin, ymin, xmax, ymax]) {
  let lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
  for (const fx of [0, 0.5, 1]) for (const fy of [0, 0.5, 1]) {
    const [lon, lat] = toWgs(xmin + fx * (xmax - xmin), ymin + fy * (ymax - ymin));
    lo = [Math.min(lo[0], lon), Math.min(lo[1], lat)];
    hi = [Math.max(hi[0], lon), Math.max(hi[1], lat)];
  }
  return [lo[0], lo[1], hi[0], hi[1]];
}
