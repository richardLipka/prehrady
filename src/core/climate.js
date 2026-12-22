// Průměrné srážky a výpar z vodní hladiny v místě nádrže z normálů stanic ČHMÚ (public/data/klima.json,
// tools/prepare_klima.py). Srážky i teplota rostou nebo klesají s nadmořskou výškou, proto se
// z okolních stanic skládá místní přímka hodnota × výška vážená vzdáleností.
import { distKm } from './inflow.js';

export const MONTH_DAYS = [31, 28.25, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
/** Průměr stanic ČHMÚ, když podklad pro místo chybí: déšť a výpar po měsících [mm]. */
export const TYPICAL = {
  rain: [45, 38, 48, 40, 72, 84, 92, 79, 61, 50, 46, 47],
  evap: [4, 8, 24, 52, 75, 89, 100, 91, 56, 30, 11, 5],
};
const sum = (a) => a.reduce((s, v) => s + v, 0);

/**
 * Hodnoty v místě z okolních stanic: vážená regrese na výšce, sklon přitažený k obvyklému.
 * @param {Array} stations [[jméno, lon, lat, výška, [12 hodnot]], …]
 * @param {{lon,lat,alt}} site
 * @param {{n:number, slope:(m:number,mean:number)=>number, trust:number}} o počet stanic, obvyklý sklon
 *   na metr výšky pro měsíc a kolik „metrů² rozptylu“ výšky má jeho váha
 */
export function interpolate(stations, site, { n, slope, trust }) {
  const near = stations.map((s) => ({ s, d: distKm(site.lon, site.lat, s[1], s[2]) })).sort((a, b) => a.d - b.d).slice(0, n);
  const w = near.map(({ d }) => 1 / (d * d + 9)), W = sum(w);
  const mean = (f) => near.reduce((a, { s }, i) => a + w[i] * f(s), 0) / W;
  const z = mean((s) => s[3]), zz = mean((s) => (s[3] - z) ** 2);
  return {
    near: near.map(({ s, d }) => ({ name: s[0], alt: s[3], km: d })),
    months: MONTH_DAYS.map((_, m) => {
      const v = mean((s) => s[4][m]), zv = mean((s) => (s[3] - z) * (s[4][m] - v));
      const k = (zv + trust * slope(m, v)) / (zz + trust);
      return v + k * (site.alt - z);
    }),
  };
}

/** Záření na hranici atmosféry [MJ/m²/den] uprostřed měsíce (FAO-56, rovnice 21). */
export function skyRadiation(lat, month) {
  const J = 30.4375 * month + 15.2, f = lat * Math.PI / 180, a = 2 * Math.PI * J / 365;
  const dr = 1 + 0.033 * Math.cos(a), dec = 0.409 * Math.sin(a - 1.39), ws = Math.acos(-Math.tan(f) * Math.tan(dec));
  return 37.586 * dr * (ws * Math.sin(f) * Math.sin(dec) + Math.cos(f) * Math.cos(dec) * Math.sin(ws));
}
/** Potenciální výpar z teploty vzduchu [mm/měsíc] (Oudin et al. 2005). */
export const oudin = (lat, month, t) => Math.max(0, skyRadiation(lat, month) / 2.45 * (t + 5) / 100) * MONTH_DAYS[month];

/**
 * Výpar z vodní hladiny = tento násobek Oudinova vzorce: mediány poměrů k měření výparoměry ČHMÚ
 * (28 stanic, duben–říjen). V listopadu až březnu se neměří, tam zůstává vzorec beze změny.
 */
export const PAN_FACTOR = [1, 1, 1, 0.97, 0.84, 0.80, 0.84, 0.92, 0.98, 1.06, 1, 1];
const RAIN = { n: 10, trust: 2e4, slope: (_, v) => 0.0007 * v }; // s výškou přibývá asi 7 % na 100 m
const TEMP = { n: 10, trust: 2e4, slope: () => -0.0058 }; // a ubývá 0,58 °C

/**
 * Průměrné klima v místě nádrže.
 * @param {{srazky:Array, teploty:Array}} data public/data/klima.json
 * @param {{lon,lat,alt}} site alt = nadmořská výška hladiny
 * @returns {{rain:number[], evap:number[], rainMm:number, evapMm:number, near:{name,alt,km}[]}} po měsících a za rok [mm]
 */
export function climateAt(data, site) {
  const p = interpolate(data.srazky, site, RAIN), t = interpolate(data.teploty, site, TEMP);
  const rain = p.months.map((v) => Math.max(0, v)), evap = t.months.map((v, m) => PAN_FACTOR[m] * oudin(site.lat, m, v));
  return { rain, evap, rainMm: sum(rain), evapMm: sum(evap), near: p.near };
}
