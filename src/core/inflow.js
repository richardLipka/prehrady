// Přítok do nádrže a doba plnění.
//
// Profil hráze obvykle není vodoměrnou stanicí, proto se průtoky přenášejí metodou
// hydrologické analogie: Q_profil = Q_stanice · (A_profil / A_stanice)
// (stejný specifický odtok q = Q/A; vhodné pro poměr ploch cca 0.5–2 a podobné povodí).
// Doba plnění se simuluje bilancí po dnech:
//   dV/dt = Q_přítok(t) − Q_odtok(t) − E(t)·A(h),
// kde Q_odtok je minimální zůstatkový průtok (MZP) a E výpar z hladiny.

/** Vzdálenost dvou bodů WGS84 [km] (haversine). */
export function distKm(lon1, lat1, lon2, lat2) {
  const R = 6371, r = Math.PI / 180;
  const a = Math.sin((lat2 - lat1) * r / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin((lon2 - lon1) * r / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/**
 * Výběr analogové stanice: blízko, podobná plocha povodí, ideálně stejný tok.
 * @param {object[]} stations položky ze stanice.json
 * @param {{lon:number,lat:number,area:number,stream?:string}} site
 */
export function pickAnalogStations(stations, site, n = 5) {
  const norm = (s) => (s ?? '').toLowerCase().trim();
  return stations
    .filter((s) => s.qa && s.plocha > 0)
    .map((s) => {
      const d = distKm(site.lon, site.lat, s.lon, s.lat);
      const areaPen = Math.abs(Math.log(s.plocha / site.area));
      const same = site.stream && norm(s.tok) === norm(site.stream);
      return { ...s, distKm: d, ratio: site.area / s.plocha, score: areaPen * 1.5 + d / 40 - (same ? 0.8 : 0) };
    })
    .sort((a, b) => a.score - b.score)
    .slice(0, n);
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

/** Hrubý odhad doby plnění [dny] z dlouhodobého průměru. */
export function fillDaysFromMean(volume, qa, release = 0) {
  const net = qa - release;
  return net > 0 ? volume / net / 86400 : Infinity;
}

/**
 * Simulace plnění po dnech od indexu start.
 * @param {object} o
 * @param {ArrayLike<number|null>} o.q denní přítok v profilu [m³/s] (null = chybí)
 * @param {number} o.start index prvního dne
 * @param {number} o.target cílový objem [m³]
 * @param {(V:number)=>number} [o.areaOf] plocha hladiny pro objem V [m²] (pro výpar)
 * @param {number} [o.release=0] požadovaný odtok (MZP) [m³/s]
 * @param {number} [o.evapMm=600] roční výpar z hladiny [mm] (ČR ~ 500–700 mm)
 * @returns {{days:number|null, V:Float64Array}} days = null, pokud se do konce řady nenaplní
 */
export function simulateFilling({ q, start, target, areaOf = () => 0, release = 0, evapMm = 600, maxDays = 365 * 30 }) {
  let V = 0;
  const trace = [];
  // sezónní rozložení výparu (duben–září ~ 80 %): jednoduchá sinusovka s maximem v červenci
  const e0 = evapMm / 1000 / 365;
  for (let d = 0; d < maxDays && start + d < q.length; d++) {
    const qin = q[start + d];
    const inflow = qin == null || Number.isNaN(qin) ? 0 : qin;
    const doy = (start + d) % 365.25;
    const ev = e0 * (1 + 0.9 * Math.sin(2 * Math.PI * (doy - 105) / 365.25)) * areaOf(V);
    const out = Math.min(release, inflow + V / 86400);
    V = Math.max(0, V + (inflow - out) * 86400 - ev);
    trace.push(V);
    if (V >= target) return { days: d + 1, V: Float64Array.from(trace) };
  }
  return { days: null, V: Float64Array.from(trace) };
}

/**
 * Statistika doby plnění pro start v každém měsíci záznamu.
 * @returns {{runs:number, filled:number, min:number, median:number, p90:number, max:number, byStart:{date:string,days:number|null}[]}}
 */
export function fillingStatistics({ series, scale = 1, target, areaOf, release, evapMm }) {
  const q = series.q.map((v) => (v == null ? null : v * scale));
  const t0 = new Date(series.start + 'T00:00:00Z');
  const byStart = [];
  for (let i = 0; i < q.length; i += 30) {
    const r = simulateFilling({ q, start: i, target, areaOf, release, evapMm });
    const left = q.length - i;
    if (r.days == null && left < 365 * 5) break; // konec řady – neúplný běh
    byStart.push({ date: new Date(t0.getTime() + i * 864e5).toISOString().slice(0, 10), days: r.days });
  }
  const ok = byStart.filter((b) => b.days != null).map((b) => b.days).sort((a, b) => a - b);
  const qn = (p) => ok.length ? ok[Math.min(ok.length - 1, Math.floor(p * ok.length))] : null;
  return { runs: byStart.length, filled: ok.length, min: ok[0] ?? null, median: qn(0.5), p90: qn(0.9), max: ok[ok.length - 1] ?? null, byStart };
}
