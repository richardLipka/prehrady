// 2D model proudění pro vlnu po protržení hráze: "local inertial" aproximace rovnic
// mělké vody (Bates, Horritt & Fewtrell 2010, J. Hydrol. 387; stabilizace dle
// de Almeida et al. 2012, WRR 48) – schéma modelu LISFLOOD-FP.
//
// Na pravidelné mřížce se střídají průtoky na hranách buněk (q [m²/s]) a hloubky ve
// středech. Pro hranu mezi buňkami 1→2:
//   q⁺ = [θ·q + (1−θ)/2·(q₋ + q₊) − g·h_f·Δt·∂η/∂x] / [1 + g·Δt·n²·|q| / h_f^(7/3)]
//   h_f = max(η1, η2) − max(z1, z2)   (hloubka proudění na hraně)
// a hloubky se aktualizují rovnicí kontinuity. Explicitní schéma, časový krok podle
// CFL:  Δt = α·Δx / √(g·h_max),  α ≈ 0.7;  teče-li hluboká voda rychle, je krok kratší (WAVE_CFL).
// Konvektivní člen je zanedbán – pro rychlé nadkritické proudění v prudkých údolích
// je to zjednodušení (viz docs), pro odhad rozlivu a časů doběhu je přesnost obvyklá
// (benchmarky Environment Agency UK, Néelz & Pender 2013).
//
// Bez konvektivního členu schéma nezná kritický průtok: průlomem by pustilo až asi třikrát
// víc, než je fyzikálně možné, a v bystřinném proudění (Fr > 1) se rozkmitá. Tok hranou proto
// omezuje capFlow a kladnost hloubek hlídá poměrné zmenšení odtoků z buňky. Srovnání
// s úplnými rovnicemi mělké vody: docs/05-vlna-ohrozeni-nejistoty.md, kap. 1.
//
// Výpočet běží jen v "aktivní" obálce mokrých buněk, takže na začátku je velmi rychlý.

import { openEdges, NO_DATA } from './openEdges.js';

const g = 9.81;
/** (2/3)^1,5 – kritický průtok √g·(2/3·E)^1,5 při energetické výšce E jako násobek √g·E^1,5. */
const CRIT = (2 / 3) ** 1.5;
/** Buňka s menší hloubkou [m] vodu nevydává – zbytek po vyprázdnění by jinak klesal donekonečna. */
const DRY = 1e-9;
/**
 * Tok na stropu postupuje jako kinematická vlna rychlostí 1,5·v. Spolu s příčnou gravitační
 * vlnou je schéma stabilní pro 1,5·v·Δt/Δx + g·h·(Δt/Δx)² ≤ 1; s rezervou to splní
 * Δt ≤ 0,85·Δx/(v + √(g·h)). Rozhoduje hlavně tehdy, když nejhlubší voda už teče údolím.
 */
const WAVE_CFL = 0.85;

/**
 * Strop toku hranou [m²/s]. V ustáleném stavu má rovnice bez konvektivního členu tvar
 * ∂η/∂x = −S_f, hladina v ní tedy zastupuje čáru energie a hloubka na hraně hf energetickou
 * výšku nad dnem. Té odpovídá nejvýš kritický průtok √g·(2/3·hf)^1,5 (přepad přes širokou
 * korunu). Rychleji smí voda jen tam, kde to udrží sklon dna: do rovnoměrného průtoku
 * podle Manninga, nejvýš však Fr = 1 (nad ním je schéma nestabilní).
 * @param {number} q tok hranou
 * @param {number} hf hloubka proudění na hraně [m]
 * @param {number} S0 sklon dna ve směru toku (≤ 0 = jen kritický průtok)
 * @param {number} n2 kvadrát Manningova součinitele
 */
function capFlow(q, hf, S0, n2) {
  const c = Math.sqrt(g * hf) * hf; // Fr = 1
  let m = CRIT * c;
  if (q <= m && q >= -m) return q; // většina hran
  if (S0 > 0) {
    const qn = Math.cbrt(hf * hf) * hf * Math.sqrt(S0 / n2);
    if (qn > m) m = qn < c ? qn : c;
  }
  return q > m ? m : q < -m ? -m : q;
}

export class InertialSolver {
  /**
   * @param {object} o
   * @param {Float32Array} o.z výšky terénu (NaN = bez dat, za státní hranicí)
   * @param {number} o.width
   * @param {number} o.height
   * @param {number} o.dx velikost buňky [m]
   * @param {number|Float32Array} [o.manning=0.05] Manningův součinitel drsnosti
   * @param {Float32Array} [o.h] počáteční hloubky
   * @param {'open'|'closed'} [o.boundary='open'] open = voda odtéká přes kraj sítě a tam, kudy
   *   údolí vede do buněk bez dat (openEdges.js); closed = kraj i buňky bez dat jsou stěna
   */
  constructor(o) {
    this.W = o.width; this.H = o.height; this.dx = o.dx;
    const N = this.W * this.H;
    this.z = Float32Array.from(o.z, (v) => (Number.isNaN(v) ? NO_DATA : v));
    this.h = o.h ? Float32Array.from(o.h, (v) => (v > 0 ? v : 0)) : new Float32Array(N);
    this.qx = new Float32Array((this.W + 1) * this.H);
    this.qy = new Float32Array(this.W * (this.H + 1));
    this.n2 = typeof o.manning === 'object' ? Float32Array.from(o.manning, (v) => v * v) : null;
    this.n2c = (o.manning ?? 0.05) ** 2;
    this.alpha = o.alpha ?? 0.7;
    this.theta = o.theta ?? 0.9;
    this.hmin = o.hmin ?? 0.001;
    this.boundary = o.boundary ?? 'open';
    this.t = 0;
    this.hmax = new Float32Array(N);
    this.arrival = new Float32Array(N).fill(NaN); // čas příchodu vody > arrivalDepth
    this.arrivalDepth = o.arrivalDepth ?? 0.1;
    this.initialWet = new Uint8Array(N);
    this.fromRest = new Uint8Array(N); // nádrž a průlom: voda se rozbíhá z klidu (viz capFlow)
    // obálky pro mapu ohrožení a dynamiku vlny (jen buňky mimo počáteční vodu)
    this.vmax = new Float32Array(N);   // max. rychlost [m/s]
    this.vxAtMax = new Float32Array(N); this.vyAtMax = new Float32Array(N); // směr při max. rychlosti
    this.hvmax = new Float32Array(N);  // max. součin h·v [m²/s]
    this.tPeak = new Float32Array(N).fill(NaN); // čas max. hloubky (kulminace) [s]
    this.wetTime = new Float32Array(N); // doba zaplavení nad arrivalDepth [s]
    this.vDepth = o.vDepth ?? 0.05;     // pod touto hloubkou se rychlost nehodnotí (tenký film)
    this.vCap = o.vCap ?? 20;           // horní mez rychlosti (numerické špičky na čele vlny)
    this.edges = this.boundary === 'open' ? openEdges(this.z, this.h, this.W, this.H, this.dx) : { x: [], y: [], border: [] };
    this.outflowVolume = 0; this.massError = 0;
    this.beyond = new Map(); // voda za státní hranicí: buňka bez dat → kolik do ní nateklo [m³]
    this.breaches = []; this.sources = [];
    this.waveSpeed = 0; // max(v + √(g·h)) v hluboké vodě v minulém kroku [m/s]
    let hm = 0;
    for (let i = 0; i < N; i++) {
      if (this.h[i] > 0) { this.initialWet[i] = 1; this.fromRest[i] = 1; this.hmax[i] = this.h[i]; if (this.h[i] > hm) hm = this.h[i]; }
    }
    this.hMaxActive = hm;
    this._bbox();
  }

  /** Obálka mokrých buněk + okraj 2 buňky. */
  _bbox() {
    const { W, H, h } = this;
    let c0 = W, c1 = -1, r0 = H, r1 = -1;
    for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
      if (h[r * W + c] > 0) { if (c < c0) c0 = c; if (c > c1) c1 = c; if (r < r0) r0 = r; if (r > r1) r1 = r; }
    }
    for (const s of this.sources) { const c = s.cell % W, r = (s.cell - c) / W; c0 = Math.min(c0, c); c1 = Math.max(c1, c); r0 = Math.min(r0, r); r1 = Math.max(r1, r); }
    for (const b of this.breaches) for (const cell of b.cells) { const c = cell % W, r = (cell - c) / W; c0 = Math.min(c0, c); c1 = Math.max(c1, c); r0 = Math.min(r0, r); r1 = Math.max(r1, r); }
    this.act = c1 < 0 ? [0, -1, 0, -1] : [Math.max(0, c0 - 2), Math.min(W - 1, c1 + 2), Math.max(0, r0 - 2), Math.min(H - 1, r1 + 2)];
  }

  /**
   * Průlom: buňky hráze snižují výšku z zStart na zEnd lineárně během tf [s] od času t0.
   * @param {{cells:Int32Array|number[], zEnd:Float32Array|number[], tf:number, t0?:number}} b
   */
  addBreach(b) {
    this.breaches.push({ ...b, zStart: Float32Array.from(b.cells, (c) => this.z[c]), t0: b.t0 ?? 0 });
    for (const c of b.cells) this.fromRest[c] = 1;
    this._bbox();
  }

  /** Bodový přítok: Q(t) [m³/s]. */
  addSource(cell, Qfn) { this.sources.push({ cell, Q: Qfn }); this._bbox(); }

  /**
   * Rychlost ve středech buněk (x k východu, y k severu) [m/s] – pro snímky a šipky proudění.
   * @returns {{u: Float32Array, v: Float32Array}}
   */
  velocity() {
    const { W, H, h, qx, qy } = this;
    const u = new Float32Array(W * H), v = new Float32Array(W * H);
    for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
      const i = r * W + c, hn = h[i];
      if (hn <= this.vDepth) continue;
      const fx = r * (W + 1) + c, fy = r * W + c;
      let a = 0.5 * (qx[fx] + qx[fx + 1]) / hn, b = -0.5 * (qy[fy] + qy[fy + W]) / hn;
      const sp = Math.hypot(a, b);
      if (sp > this.vCap) { a *= this.vCap / sp; b *= this.vCap / sp; }
      u[i] = a; v[i] = b;
    }
    return { u, v };
  }

  totalVolume() {
    let v = 0; for (let i = 0; i < this.h.length; i++) v += this.h[i];
    return v * this.dx * this.dx;
  }

  /** Jeden časový krok; vrací Δt. */
  step(dtMax = 10) {
    const { W, H, dx, z, h, qx, qy, theta, hmin, fromRest } = this;
    let dt = Math.min(dtMax, this.alpha * dx / Math.sqrt(g * Math.max(this.hMaxActive, 0.01)));
    if (this.waveSpeed > 0) dt = Math.min(dt, WAVE_CFL * dx / this.waveSpeed);
    const t = this.t;
    // průlomy
    for (const b of this.breaches) {
      const f = b.tf > 0 ? Math.min(1, Math.max(0, (t + dt - b.t0) / b.tf)) : (t + dt >= b.t0 ? 1 : 0);
      for (let k = 0; k < b.cells.length; k++) z[b.cells[k]] = b.zStart[k] + f * (b.zEnd[k] - b.zStart[k]);
    }
    const [c0, c1, r0, r1] = this.act;
    if (c1 < c0) { this.t += dt; return dt; }
    const n2 = this.n2, n2c = this.n2c;
    // --- průtoky ve směru x (hrana i mezi sloupci i-1 a i)
    for (let r = r0; r <= r1; r++) {
      const row = r * W, frow = r * (W + 1);
      for (let i = c0; i <= c1 + 1; i++) {
        const f = frow + i;
        if (i === 0 || i === W) continue; // kraj sítě, viz volné okraje
        const a = row + i - 1, b = a + 1;
        const za = z[a], zb = z[b], ea = za + h[a], eb = zb + h[b];
        const hf = (ea > eb ? ea : eb) - (za > zb ? za : zb);
        if (hf <= hmin) { if (za < NO_DATA && zb < NO_DATA) qx[f] = 0; continue; }
        const q0 = qx[f];
        const qa = theta * q0 + 0.5 * (1 - theta) * (qx[f - 1] + qx[f + 1]);
        const nn = n2 ? 0.5 * (n2[a] + n2[b]) : n2c;
        const q = (qa - g * hf * dt * (eb - ea) / dx) / (1 + g * dt * nn * Math.abs(q0) / (hf * hf * Math.cbrt(hf)));
        // ze suché buňky voda neodtéká (setrvačnost toku z doby, kdy byla mokrá)
        if (!(h[q > 0 ? a : b] > DRY)) { qx[f] = 0; continue; }
        const slope = fromRest[a] | fromRest[b] ? 0 : (q > 0 ? za - zb : zb - za) / dx;
        qx[f] = capFlow(q, hf, slope, nn);
      }
    }
    // --- průtoky ve směru y (hrana j mezi řádky j-1 (sever) a j (jih)), kladně k jihu
    for (let j = r0; j <= r1 + 1; j++) {
      const frow = j * W;
      for (let c = c0; c <= c1; c++) {
        const f = frow + c;
        if (j === 0 || j === H) continue;
        const a = (j - 1) * W + c, b = a + W;
        const za = z[a], zb = z[b], ea = za + h[a], eb = zb + h[b];
        const hf = (ea > eb ? ea : eb) - (za > zb ? za : zb);
        if (hf <= hmin) { if (za < NO_DATA && zb < NO_DATA) qy[f] = 0; continue; }
        const q0 = qy[f];
        const qa = theta * q0 + 0.5 * (1 - theta) * (qy[f - W] + qy[f + W]);
        const nn = n2 ? 0.5 * (n2[a] + n2[b]) : n2c;
        const q = (qa - g * hf * dt * (eb - ea) / dx) / (1 + g * dt * nn * Math.abs(q0) / (hf * hf * Math.cbrt(hf)));
        // ze suché buňky voda neodtéká (setrvačnost toku z doby, kdy byla mokrá)
        if (!(h[q > 0 ? a : b] > DRY)) { qy[f] = 0; continue; }
        const slope = fromRest[a] | fromRest[b] ? 0 : (q > 0 ? za - zb : zb - za) / dx;
        qy[f] = capFlow(q, hf, slope, nn);
      }
    }
    // --- volné okraje: rovnoměrné proudění se sklonem údolí, nejvýš Fr = 1
    for (const [q, list] of [[qx, this.edges.x], [qy, this.edges.y]]) {
      for (const e of list) {
        const hc = h[e.cell];
        q[e.face] = hc > hmin ? e.dir * Math.min(Math.cbrt(hc * hc) * hc * Math.sqrt(e.slope / (n2 ? n2[e.cell] : n2c)), Math.sqrt(g * hc) * hc) : 0;
      }
    }
    // --- zdroje
    for (const s of this.sources) h[s.cell] += s.Q(t) * dt / (dx * dx);
    // --- kladnost hloubek: buňka za krok nevydá víc vody, než v ní je; každá hrana má jedinou
    // buňku proti proudu, takže se odtoky zmenší bez ohledu na pořadí a objem se zachová
    const k = dt / dx, hDeep = 0.15 * this.hMaxActive; // mělčí voda krok neurčí (v ≤ √(g·h) na hranu)
    let wave = 0;
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const i = r * W + c, hc = h[i];
        if (!(hc > DRY)) continue;
        const fx = r * (W + 1) + c, fy = r * W + c;
        const qw = qx[fx], qe = qx[fx + 1], qn = qy[fy], qs = qy[fy + W];
        const out = k * ((qe > 0 ? qe : 0) - (qw < 0 ? qw : 0) + (qs > 0 ? qs : 0) - (qn < 0 ? qn : 0));
        if (hc > hDeep) {
          const v = Math.min(out / hc, 1) / k + Math.sqrt(g * hc);
          if (v > wave) wave = v;
        }
        if (out <= hc) continue;
        const s = (1 - 1e-6) * hc / out; // rezerva na zaokrouhlení v jednoduché přesnosti
        if (qe > 0) qx[fx + 1] = qe * s;
        if (qw < 0) qx[fx] = qw * s;
        if (qs > 0) qy[fy + W] = qs * s;
        if (qn < 0) qy[fy] = qn * s;
      }
    }
    this.waveSpeed = wave;
    // --- kontinuita
    let hm = 0, nc0 = W, nc1 = -1, nr0 = H, nr1 = -1, out = 0, gone = 0;
    const tArr = t + dt, ad = this.arrivalDepth;
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const i = r * W + c;
        const fx = r * (W + 1) + c, fy = r * W + c;
        let hn = h[i] + k * (qx[fx] - qx[fx + 1] + qy[fy] - qy[fy + W]);
        if (hn < 0) { this.massError -= hn; hn = 0; }
        if (hn > 0 && z[i] >= NO_DATA) { // za státní hranicí je voda pryč
          this.beyond.set(i, (this.beyond.get(i) ?? 0) + hn * dx * dx);
          gone += hn; hn = 0;
        }
        h[i] = hn;
        if (hn > 0) {
          if (hn > hm) hm = hn;
          if (hn > this.hmax[i]) { this.hmax[i] = hn; if (!this.initialWet[i]) this.tPeak[i] = tArr; }
          if (hn > ad && !this.initialWet[i]) {
            if (this.arrival[i] !== this.arrival[i]) this.arrival[i] = tArr;
            this.wetTime[i] += dt;
          }
          if (hn > this.vDepth && !this.initialWet[i]) {
            // rychlost ve středu buňky z průtoků na hranách
            const ux = 0.5 * (qx[fx] + qx[fx + 1]) / hn, uy = -0.5 * (qy[fy] + qy[fy + W]) / hn; // y kladně k severu
            let sp = Math.sqrt(ux * ux + uy * uy);
            if (sp > this.vCap) sp = this.vCap;
            if (sp > this.vmax[i]) { this.vmax[i] = sp; this.vxAtMax[i] = ux; this.vyAtMax[i] = uy; }
            const hv = hn * sp;
            if (hv > this.hvmax[i]) this.hvmax[i] = hv;
          }
          if (c < nc0) nc0 = c; if (c > nc1) nc1 = c; if (r < nr0) nr0 = r; if (r > nr1) nr1 = r;
        }
      }
    }
    if (this.boundary === 'open') {
      for (let r = r0; r <= r1; r++) out += -qx[r * (W + 1)] + qx[r * (W + 1) + W];
      for (let c = c0; c <= c1; c++) out += -qy[c] + qy[H * W + c];
      this.outflowVolume += out * dx * dt + gone * dx * dx;
    }
    this.hMaxActive = hm;
    // rozšíření aktivní oblasti (o 2 buňky kolem mokra + průlomy a zdroje)
    if (nc1 >= 0) {
      this.act = [Math.max(0, Math.min(nc0 - 2, c0)), Math.min(W - 1, Math.max(nc1 + 2, c1)),
        Math.max(0, Math.min(nr0 - 2, r0)), Math.min(H - 1, Math.max(nr1 + 2, r1))];
    }
    this.t += dt;
    return dt;
  }

  /**
   * Simulace do času tEnd; onFrame(t) se volá každých frameEvery sekund simulace.
   * Vrací po krocích kontrolu (generator), aby šla běžet po částech ve workeru.
   */
  *run(tEnd, frameEvery = 300, dtMax = 10) {
    let nextFrame = this.t + frameEvery;
    while (this.t < tEnd) {
      this.step(Math.min(dtMax, nextFrame - this.t + 1e-6));
      if (this.t >= nextFrame - 1e-6) { yield this.t; nextFrame += frameEvery; }
    }
    yield this.t;
  }
}
