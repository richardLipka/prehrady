// Ohrožení povodňovou vlnou z hloubky a rychlosti proudění.
//
// 1) Třídy ohrožení H1–H6 podle Australian Disaster Resilience Guideline 7-3 (AIDR 2017,
//    tab. 1–2; Smith, Davey & Cox 2014): kombinace hloubky D, rychlosti V a součinu D·V.
// 2) Intenzita povodně IP podle Metodiky tvorby map povodňového nebezpečí a povodňových
//    rizik (VÚV TGM 2023, vztah 5.1): IP = h pro v ≤ 1 m/s, IP = h·v pro v > 1 m/s.
//    Ohrožení podle metodiky (Ri = (0,3 + 1,35·IP)·p) váží pravděpodobností N-letého
//    průtoku – pro protržení hráze se nepoužije, uvádí se jen intenzita.
// Obálky v čase: max(h·v) a max(h) nevznikají nutně současně, třída z obálek je proto
// konzervativní (horní odhad), jak se u map ohrožení z výsledků modelů běžně postupuje.

import { t as tr, locale } from './i18n.js';
/** Mezní hodnoty tříd H1–H5 (H6 je vše nad H5): [D·V m²/s, D m, V m/s]. */
export const AIDR_LIMITS = [
  [0.3, 0.3, 2.0],
  [0.6, 0.5, 2.0],
  [0.6, 1.2, 2.0],
  [1.0, 2.0, 2.0],
  [4.0, 4.0, 4.0],
];

export const HAZARD_CLASSES = [
  { k: 'H1', color: '#9ecae1', text: () => tr('obecně bezpečné pro vozidla, osoby i budovy', 'generally safe for vehicles, people and buildings') },
  { k: 'H2', color: '#fee391', text: () => tr('nebezpečné pro malá vozidla', 'unsafe for small vehicles') },
  { k: 'H3', color: '#fdae61', text: () => tr('nebezpečné pro vozidla, děti a seniory', 'unsafe for vehicles, children and the elderly') },
  { k: 'H4', color: '#f46d43', text: () => tr('nebezpečné pro vozidla a osoby', 'unsafe for vehicles and people') },
  { k: 'H5', color: '#d73027', text: () => tr('nebezpečné pro osoby; budovy mohou být poškozeny', 'unsafe for people; buildings may be damaged') },
  { k: 'H6', color: '#67001f', text: () => tr('nebezpečné pro osoby; hrozí zřícení budov', 'unsafe for people; buildings may collapse') },
];

/**
 * Třída ohrožení (1–6, 0 = sucho).
 * @param {number} d hloubka [m]
 * @param {number} v rychlost [m/s]
 * @param {number} [dv] součin h·v (u obálek max(h·v)); výchozí d·v
 */
export function hazardClass(d, v, dv = d * v) {
  if (!(d > 0)) return 0;
  for (let k = 0; k < AIDR_LIMITS.length; k++) {
    const [lDV, lD, lV] = AIDR_LIMITS[k];
    if (dv < lDV && d < lD && v < lV) return k + 1;
  }
  return 6;
}

/** Intenzita povodně IP (VÚV TGM 2023, vztah 5.1). */
export const floodIntensity = (h, v) => (!(h > 0) ? 0 : v > 1 ? h * v : h);

/** Max. intenzita z obálek: max v čase z max(h, h·v) = max(hmax, hvmax). */
export const floodIntensityEnvelope = (hmax, hvmax) => (!(hmax > 0) ? 0 : Math.max(hmax, hvmax));

/**
 * Průběh v jedné buňce ze zaznamenaných snímků (řídké pole idx seřazené vzestupně).
 * @param {{t:number[], idx:Uint32Array[], val:Uint16Array[], vu?:Int16Array[], vv?:Int16Array[]}} rec
 * @returns {{t:number[], h:number[], v:number[]}}
 */
export function seriesAt(rec, i) {
  const t = [], h = [], v = [];
  for (let k = 0; k < rec.t.length; k++) {
    const idx = rec.idx[k];
    let lo = 0, hi = idx.length - 1, m = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (idx[mid] === i) { m = mid; break; } if (idx[mid] < i) lo = mid + 1; else hi = mid - 1; }
    t.push(rec.t[k]);
    if (m < 0) { h.push(0); v.push(0); continue; }
    h.push(rec.val[k][m] / 100);
    v.push(rec.vu ? Math.hypot(rec.vu[k][m], rec.vv[k][m]) / 100 : 0);
  }
  return { t, h, v };
}

/**
 * Charakteristiky průběhu v bodě: příchod, kulminace, začátek poklesu, konec zaplavení a doba.
 * @param {{t:number[], h:number[], v:number[]}} s
 * @param {number} [thr=0.1] hloubka, od které se bod považuje za zaplavený [m]
 */
export function describeSeries(s, thr = 0.1) {
  let arrival = null, end = null, peak = 0, tPeak = null, vmax = 0, dur = 0;
  for (let k = 0; k < s.t.length; k++) {
    const h = s.h[k];
    if (h > thr) {
      if (arrival == null) arrival = s.t[k];
      end = null;
      if (k > 0) dur += s.t[k] - s.t[k - 1];
    } else if (arrival != null && end == null) end = s.t[k];
    if (h > peak) { peak = h; tPeak = s.t[k]; }
    if (s.v[k] > vmax) vmax = s.v[k];
  }
  return { arrival, tPeak, peak, end, stillWet: arrival != null && end == null, duration: dur, vmax };
}
