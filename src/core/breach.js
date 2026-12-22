// Protržení hráze: empirické parametry porušení a hydrogram výtoku z nádrže.
//
// Zdroje (viz docs/01-reserse.md):
//  * Froehlich, D. C. (2008): Embankment dam breach parameters and their uncertainties.
//    J. Hydraul. Eng. 134(12) – průměrná šířka a doba vzniku průlomu.
//  * Froehlich (1995), MacDonald & Langridge-Monopolis (1984), USBR (1988), Webby (1996)
//    – regresní vzorce kulminačního průtoku.
//  * Fread (1984, 1988) DAMBRK/BREACH – průlom jako lichoběžníkový přeliv s časově
//    rostoucími rozměry, propojený s bilancí nádrže.

import { stationing } from './rasterize.js';

const g = 9.81;

/**
 * Parametry průlomu sypané hráze dle Froehlicha (2008).
 * @param {object} o
 * @param {number} o.volume objem vody nad dnem průlomu Vw [m³]
 * @param {number} o.height výška průlomu hb [m] (≈ výška hráze)
 * @param {'overtopping'|'piping'} [o.mode='overtopping'] přelití / vnitřní eroze
 */
export function froehlich2008({ volume, height, mode = 'overtopping' }) {
  const Ko = mode === 'overtopping' ? 1.3 : 1.0;
  const B = 0.27 * Ko * volume ** 0.32 * height ** 0.04;      // průměrná šířka [m]
  const tf = 63.2 * Math.sqrt(volume / (g * height * height)); // doba vzniku [s]
  const z = mode === 'overtopping' ? 1.0 : 0.7;                // sklon bočních stěn 1:z
  const bottom = Math.max(0, B - z * height);                  // šířka ve dně
  return { avgWidth: B, bottomWidth: bottom, sideSlope: z, failureTime: tf };
}

/** Kóta dna hotového průlomu ve vzdálenosti `dist` od jeho středu: lichoběžník se stěnami 1:sideSlope. */
export const breachBottom = ({ bottomWidth, sideSlope }, zFoot, dist) => zFoot + Math.max(0, dist - bottomWidth / 2) / sideSlope;

/** Jaký díl průlomu je v čase t [s] od začátku porušení otevřený (0–1). */
export const breachOpen = ({ failureTime }, t) => (t > 0 ? Math.min(1, t / failureTime) : 0);

/**
 * Hotový průlom v existující hrázi podle staničení na její ose; střed má v patě hráze.
 * V DMR je pod osou samo těleso, původní údolí neznáme. Odhad: dno u paty a lineárně ke koruně
 * na koncích osy (zavázání do svahů) – pod něj průlom nejde.
 * @param {{zFoot:number, crestLevel:number, footXY:number[]}} reservoir
 * @param {number[][]} line osa hráze
 * @param {{bottomWidth:number, sideSlope:number}} breach
 * @returns {{at:(x:number, y:number)=>number, foot:number, floor:(s:number)=>number, bottom:(s:number)=>number}}
 *   staničení bodu a paty, kóta údolí pod hrází a kóta dna průlomu
 */
export function breachProfile({ zFoot, crestLevel, footXY }, line, breach) {
  const { at, length } = stationing(line), foot = at(...footXY);
  const floor = (s) => zFoot + (crestLevel - zFoot) * Math.min(1, Math.abs(s - foot) / ((s < foot ? foot : length - foot) || 1));
  return { at, foot, floor, bottom: (s) => Math.max(floor(s), Math.min(crestLevel, breachBottom(breach, zFoot, Math.abs(s - foot)))) };
}

/** Regresní odhady kulminačního průtoku [m³/s]. V [m³], h [m] = hloubka vody nad dnem průlomu. */
export function peakOutflowEstimates(V, h) {
  return {
    'Froehlich 1995': 0.607 * V ** 0.295 * h ** 1.24,
    'MacDonald & Langridge-Monopolis 1984': 1.154 * (V * h) ** 0.412,
    'USBR 1988': 19.1 * h ** 1.85,
    'Webby 1996': 0.0443 * Math.sqrt(g) * V ** 0.367 * h ** 1.4,
  };
}

/**
 * Hydrogram výtoku průlomem (bilance nádrže + lichoběžníkový přeliv, Fread):
 *   Q = 1.7·b·(H−zb)^1.5 + 1.35·z·(H−zb)^2.5      [m³/s; SI]
 *   dV/dt = Q_in − Q
 * Dno průlomu klesá lineárně z koruny na patu a šířka roste během doby tf.
 * @param {object} o
 * @param {{h:number[],area:number[],volume:number[]}} o.curve křivka H–A–V nádrže
 * @param {number} o.level počáteční hladina [m n. m.]
 * @param {number} o.crest kóta koruny [m n. m.]
 * @param {number} o.foot kóta paty (konečné dno průlomu) [m n. m.]
 * @param {number} o.bottomWidth konečná šířka dna průlomu [m]
 * @param {number} o.sideSlope sklon stěn 1:z
 * @param {number} o.failureTime doba vzniku průlomu [s] (≈0 pro betonovou hráz)
 * @param {number} [o.inflow=0] přítok do nádrže [m³/s]
 * @param {number} [o.duration] délka simulace [s]
 * @param {number} [o.dt=2]
 */
export function breachHydrograph(o) {
  const { curve, level, crest, foot, bottomWidth, sideSlope, failureTime } = o;
  const inflow = o.inflow ?? 0, dt = o.dt ?? 2;
  const duration = o.duration ?? Math.max(4 * 3600, 6 * failureTime);
  const Hs = curve.h, Vs = curve.volume;
  const volAt = (h) => interp(Hs, Vs, h);
  const levelAt = (v) => interp(Vs, Hs, v);
  let V = volAt(level), H = level;
  const t = [], Q = [], Hout = [];
  let peak = { t: 0, Q: 0 };
  for (let s = 0; s <= duration; s += dt) {
    const f = failureTime > 0 ? Math.min(1, s / failureTime) : 1;
    const zb = crest - f * (crest - foot);
    const b = f * bottomWidth;
    const d = Math.max(0, H - zb);
    const q = 1.7 * b * d ** 1.5 + 1.35 * sideSlope * d ** 2.5;
    const qEff = Math.min(q, V / dt + inflow);
    V = Math.max(0, V + (inflow - qEff) * dt);
    H = levelAt(V);
    if (s % 10 < dt) { t.push(s); Q.push(qEff); Hout.push(H); }
    if (qEff > peak.Q) peak = { t: s, Q: qEff };
    if (f === 1 && qEff < 0.01 * peak.Q && s > failureTime + 600) break;
  }
  return { t, Q, H: Hout, peak };
}

function interp(xs, ys, x) {
  if (x <= xs[0]) return ys[0];
  const n = xs.length;
  if (x >= xs[n - 1]) return ys[n - 1];
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m] <= x) lo = m; else hi = m; }
  const t = (x - xs[lo]) / (xs[hi] - xs[lo] || 1);
  return ys[lo] + t * (ys[hi] - ys[lo]);
}
