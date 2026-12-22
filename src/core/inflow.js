// Přítok do nádrže a doba plnění.
//
// Měří-li tok nádrže vodoměrná stanice (v povodí nebo pod hrází), průtoky se přenesou poměrem
// ploch: Q_profil = Q_stanice · (A_profil / A_stanice). Jinak se Qa sečte z odtoku toků nad
// hrází (riverNet.js, addRunoff); stanice z cizího povodí se nepoužije.
// Doba plnění se simuluje bilancí po dnech:
//   dV/dt = Q_přítok(t)·(1 − A/A_povodí) − Q_odtok(t) + (P − E)·A,
// kde Q_odtok je minimální zůstatkový průtok (MZP), A plocha hladiny, P déšť a E výpar.
// Přítok přenesený plochou povodí zahrnuje i odtok z území pod hladinou; to je teď voda,
// proto se jeho podíl odečítá a místo něj se počítá déšť a výpar.

import { atLevel } from './reservoir.js';

/** Vzdálenost dvou bodů WGS84 [km] (haversine). */
export function distKm(lon1, lat1, lon2, lat2) {
  const R = 6371, r = Math.PI / 180;
  const a = Math.sin((lat2 - lat1) * r / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin((lon2 - lon1) * r / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/** Stanice smí mít povodí nejvýš tolikrát větší nebo menší než nádrž, jinak její průtoky nic neříkají. */
export const MAX_AREA_RATIO = 3;
/**
 * Stanice použitelné pro nádrž, nejpodobnější povodí první. Stanice s denní řadou mají přednost.
 * @param {object[]} stations stanice, které měří tok nádrže: v jejím povodí nebo na témže toku pod hrází
 * @param {number} area plocha povodí nádrže [km²]
 * @param {(id:string)=>boolean} [daily] má stanice denní řadu?
 */
export function usableStations(stations, area, daily = () => true) {
  const far = (s) => Math.abs(Math.log(s.plocha / area));
  return stations.filter((s) => s.qa > 0 && s.plocha > 0 && far(s) <= Math.log(MAX_AREA_RATIO))
    .sort((a, b) => (daily(b.id) - daily(a.id)) || far(a) - far(b));
}

/**
 * Průtoky v profilu ze součtu toků nad ním, když na toku žádná stanice není. Qa je z vodních útvarů ČHMÚ;
 * Q330 a Q355 v nich nejsou, proto se berou obvyklým podílem z Qa (medián 588 stanic ČHMÚ).
 */
export function streamCharacteristics(runoff, siteArea) {
  const qa = runoff * siteArea;
  return { qa, mdenni: { 330: 0.235 * qa, 355: 0.156 * qa } };
}

/** Převod charakteristik stanice na profil hráze (lineárně plochou povodí). */
export function transferCharacteristics(station, siteArea) {
  const k = siteArea / station.plocha;
  const md = {};
  for (const [m, q] of Object.entries(station.mdenni ?? {})) md[m] = q * k;
  return { qa: station.qa * k, mdenni: md, ratio: k };
}

/**
 * Minimální zůstatkový průtok podle nařízení vlády č. 401/2015 Sb. (orientačně):
 *   Q355 < 0.05 m³/s        → Q330
 *   0.05 ≤ Q355 < 0.5       → (Q330 + Q355) / 2
 *   0.5  ≤ Q355 < 5         → Q340
 *   Q355 ≥ 5                → (Q340 + Q355) / 2
 * Q340 se interpoluje mezi Q330 a Q355.
 */
export function mzp(mdenni) {
  const q330 = mdenni['330'], q355 = mdenni['355'];
  if (q330 == null || q355 == null) return 0;
  const q340 = q330 + (q355 - q330) * (10 / 25);
  if (q355 < 0.05) return q330;
  if (q355 < 0.5) return (q330 + q355) / 2;
  if (q355 < 5) return q340;
  return (q340 + q355) / 2;
}

const YEAR_S = 365.25 * 86400;
/**
 * Průměrná vodní bilance nádrže: naplní se po zvolenou hladinu, nebo se ustálí níž?
 * @param {object} o
 * @param {{h,area,volume}} o.curve čára H–A–V
 * @param {number} o.level cílová hladina
 * @param {number} o.qa průměrný přítok [m³/s], `release` MZP [m³/s], `basin` plocha povodí [m²]
 * @param {number} o.rainMm déšť a `evapMm` výpar z hladiny [mm/rok]
 * @returns {{fills:boolean, days:number|null, level:number|null, volume, area, maxArea, fullArea, supply, rain, evap, land, net}}
 *   level, volume a area = plná nádrž, nebo stav, na kterém se plnění zastaví (null = nezačne se plnit);
 *   maxArea = plocha hladiny, kterou přítok v průměru udrží (Infinity = neomezuje);
 *   supply = přítok po odečtení MZP; rain, evap, land (odtok, který už nepřijde z půdy pod hladinou)
 *   a net = zbytek; průtoky [m³/s] při ploše plné nádrže `fullArea`
 */
export function waterBalance({ curve, level, qa, release = 0, basin, rainMm = 0, evapMm = 0 }) {
  const loss = (evapMm - rainMm) / 1000 / YEAR_S + (basin > 0 ? qa / basin : 0); // úbytek na m² hladiny [m/s]
  const supply = qa - release, maxArea = supply <= 0 ? 0 : loss > 0 ? supply / loss : Infinity;
  const full = atLevel(curve, level).area;
  const at = (h, area, volume, days) => ({
    fills: days != null, days, level: h, area, volume, maxArea, fullArea: full, supply,
    rain: rainMm / 1000 / YEAR_S * full, evap: evapMm / 1000 / YEAR_S * full, land: basin > 0 ? qa / basin * full : 0, net: supply - loss * full,
  });
  if (supply <= 0) return at(null, 0, 0, null);
  let h0 = curve.h[0], a0 = curve.area[0], v0 = curve.volume[0];
  if (a0 >= maxArea) return at(null, 0, 0, null);
  let t = v0 / (supply - loss * a0 / 2);
  for (let i = 1; i < curve.h.length && h0 < level; i++) {
    const k = Math.min(1, (level - h0) / (curve.h[i] - h0 || 1));
    const h1 = h0 + k * (curve.h[i] - h0), a1 = a0 + k * (curve.area[i] - a0), v1 = v0 + k * (curve.volume[i] - v0);
    if (a1 >= maxArea) {
      const f = (maxArea - a0) / (a1 - a0);
      return at(h0 + f * (h1 - h0), maxArea, v0 + f * (v1 - v0), null);
    }
    t += (v1 - v0) / (supply - loss * (a0 + a1) / 2);
    [h0, a0, v0] = [h1, a1, v1];
  }
  return at(h0, a0, v0, t / 86400);
}

/** Rozdělení ročního úhrnu do měsíců: poměrně podle `shape`, bez ní rovnoměrně. */
export function monthly(total, shape) {
  const s = shape?.reduce((a, v) => a + v, 0);
  return Array.from({ length: 12 }, (_, m) => (s > 0 ? total * shape[m] / s : total / 12));
}
const START = [0, 31, 59.25, 90.25, 120.25, 151.25, 181.25, 212.25, 243.25, 273.25, 304.25, 334.25, 365.25];

/**
 * Simulace plnění po dnech od indexu start.
 * @param {object} o
 * @param {ArrayLike<number|null>} o.q denní přítok v profilu [m³/s] (null = chybí)
 * @param {number} o.start index prvního dne
 * @param {number} o.target cílový objem [m³]
 * @param {(V:number)=>number} [o.areaOf] plocha hladiny pro objem V [m²] (pro déšť a výpar)
 * @param {number} [o.release=0] požadovaný odtok (MZP) [m³/s]
 * @param {number[]} [o.rain] déšť a `evap` výpar z hladiny po měsících [mm]
 * @param {number} [o.basin] plocha povodí [m²]
 * @returns {{days:number|null, V:Float64Array}} days = null, pokud se do konce řady nenaplní
 */
export function simulateFilling({ q, start, target, areaOf = () => 0, release = 0, rain, evap, basin = Infinity, maxDays = 365 * 30 }) {
  let V = 0;
  const trace = [];
  // čistý zisk hladiny po měsících [m/den]; řady ČHMÚ začínají 1. ledna
  const gain = START.slice(0, 12).map((s, m) => ((rain?.[m] ?? 0) - (evap?.[m] ?? 0)) / 1000 / (START[m + 1] - s));
  for (let d = 0; d < maxDays && start + d < q.length; d++) {
    const qin = q[start + d];
    const inflow = qin == null || Number.isNaN(qin) ? 0 : qin;
    const doy = (start + d) % 365.25;
    let m = 11;
    while (doy < START[m]) m--;
    const area = areaOf(V), land = inflow * Math.min(1, area / basin); // z půdy pod hladinou už nic neodtéká
    const out = Math.min(release, inflow + V / 86400);
    V = Math.max(0, V + (inflow - land - out) * 86400 + gain[m] * area);
    trace.push(V);
    if (V >= target) return { days: d + 1, V: Float64Array.from(trace) };
  }
  return { days: null, V: Float64Array.from(trace) };
}

/**
 * Statistika doby plnění pro start v každém měsíci záznamu.
 * @returns {{runs:number, filled:number, min:number, median:number, p90:number, max:number, byStart:{date:string,days:number|null}[]}}
 */
export function fillingStatistics({ series, scale = 1, target, areaOf, release, rain, evap, basin }) {
  const q = series.q.map((v) => (v == null ? null : v * scale));
  const t0 = new Date(series.start + 'T00:00:00Z');
  const byStart = [];
  for (let i = 0; i < q.length; i += 30) {
    const r = simulateFilling({ q, start: i, target, areaOf, release, rain, evap, basin });
    const left = q.length - i;
    if (r.days == null && left < 365 * 5) break; // konec řady – neúplný běh
    byStart.push({ date: new Date(t0.getTime() + i * 864e5).toISOString().slice(0, 10), days: r.days });
  }
  const ok = byStart.filter((b) => b.days != null).map((b) => b.days).sort((a, b) => a - b);
  const qn = (p) => ok.length ? ok[Math.min(ok.length - 1, Math.floor(p * ok.length))] : null;
  return { runs: byStart.length, filled: ok.length, min: ok[0] ?? null, median: qn(0.5), p90: qn(0.9), max: ok[ok.length - 1] ?? null, byStart };
}
