// 2D model proudění pro vlnu po protržení hráze: "local inertial" aproximace rovnic
// mělké vody (Bates, Horritt & Fewtrell 2010, J. Hydrol. 387; stabilizace dle
// de Almeida et al. 2012, WRR 48) – schéma modelu LISFLOOD-FP.
//
// Na pravidelné mřížce se střídají průtoky na hranách buněk (q [m²/s]) a hloubky ve
// středech. Pro hranu mezi buňkami 1→2:
//   q⁺ = [θ·q + (1−θ)/2·(q₋ + q₊) − g·h_f·Δt·∂η/∂x] / [1 + g·Δt·n²·|q| / h_f^(7/3)]
//   h_f = max(η1, η2) − max(z1, z2)   (hloubka proudění na hraně)
// a hloubky se aktualizují rovnicí kontinuity. Explicitní schéma, časový krok podle
// CFL:  Δt = α·Δx / √(g·h_max),  α ≈ 0.7.
// Konvektivní člen je zanedbán – pro rychlé nadkritické proudění v prudkých údolích
// je to zjednodušení (viz docs), pro odhad rozlivu a časů doběhu je přesnost obvyklá
// (benchmarky Environment Agency UK, Néelz & Pender 2013).
//
// Výpočet běží jen v "aktivní" obálce mokrých buněk, takže na začátku je velmi rychlý.

const g = 9.81;

export class InertialSolver {
  /**
   * @param {object} o
   * @param {Float32Array} o.z výšky terénu (NaN = mimo oblast, chová se jako stěna)
   * @param {number} o.width
   * @param {number} o.height
   * @param {number} o.dx velikost buňky [m]
   * @param {number|Float32Array} [o.manning=0.05] Manningův součinitel drsnosti
   * @param {Float32Array} [o.h] počáteční hloubky
   * @param {'open'|'closed'} [o.boundary='open']
   */
  constructor(o) {
    this.W = o.width; this.H = o.height; this.dx = o.dx;
    const N = this.W * this.H;
    this.z = Float32Array.from(o.z, (v) => (Number.isNaN(v) ? 1e6 : v));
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
    // obálky pro mapu ohrožení a dynamiku vlny (jen buňky mimo počáteční vodu)
    this.vmax = new Float32Array(N);   // max. rychlost [m/s]
    this.vxAtMax = new Float32Array(N); this.vyAtMax = new Float32Array(N); // směr při max. rychlosti
    this.hvmax = new Float32Array(N);  // max. součin h·v [m²/s]
    this.tPeak = new Float32Array(N).fill(NaN); // čas max. hloubky (kulminace) [s]
    this.wetTime = new Float32Array(N); // doba zaplavení nad arrivalDepth [s]
    this.vDepth = o.vDepth ?? 0.05;     // pod touto hloubkou se rychlost nehodnotí (tenký film)
    this.vCap = o.vCap ?? 20;           // horní mez rychlosti (numerické špičky na čele vlny)
    this.outflowVolume = 0; this.massError = 0;
    this.breaches = []; this.sources = [];
    let hm = 0;
    for (let i = 0; i < N; i++) {
      if (this.h[i] > 0) { this.initialWet[i] = 1; this.hmax[i] = this.h[i]; if (this.h[i] > hm) hm = this.h[i]; }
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
    const { W, H, dx, z, h, qx, qy, theta, hmin } = this;
    const dt = Math.min(dtMax, this.alpha * dx / Math.sqrt(g * Math.max(this.hMaxActive, 0.01)));
    const t = this.t;
    // průlomy
    for (const b of this.breaches) {
      const f = b.tf > 0 ? Math.min(1, Math.max(0, (t + dt - b.t0) / b.tf)) : (t + dt >= b.t0 ? 1 : 0);
      for (let k = 0; k < b.cells.length; k++) z[b.cells[k]] = b.zStart[k] + f * (b.zEnd[k] - b.zStart[k]);
    }
    const [c0, c1, r0, r1] = this.act;
    if (c1 < c0) { this.t += dt; return dt; }
    const n2 = this.n2, n2c = this.n2c;
    const qcap = dx / (4 * dt); // omezení odtoku z buňky (kladnost hloubek)
    const S0 = 1e-3;
    // --- průtoky ve směru x (hrana i mezi sloupci i-1 a i)
    for (let r = r0; r <= r1; r++) {
      const row = r * W, frow = r * (W + 1);
      for (let i = c0; i <= c1 + 1; i++) {
        const f = frow + i;
        if (i === 0 || i === W) { // okraj oblasti
          if (this.boundary === 'open') {
            const cell = row + (i === 0 ? 0 : W - 1), hc = h[cell];
            const q = hc > hmin ? (hc ** (5 / 3)) * Math.sqrt(S0) / Math.sqrt(n2 ? n2[cell] : n2c) : 0;
            qx[f] = i === 0 ? -Math.min(q, hc * qcap) : Math.min(q, hc * qcap);
          }
          continue;
        }
        const a = row + i - 1, b = a + 1;
        const za = z[a], zb = z[b], ea = za + h[a], eb = zb + h[b];
        const hf = (ea > eb ? ea : eb) - (za > zb ? za : zb);
        if (hf <= hmin) { qx[f] = 0; continue; }
        const q0 = qx[f];
        const qa = theta * q0 + 0.5 * (1 - theta) * (qx[f - 1] + qx[f + 1]);
        const nn = n2 ? 0.5 * (n2[a] + n2[b]) : n2c;
        let q = (qa - g * hf * dt * (eb - ea) / dx) / (1 + g * dt * nn * Math.abs(q0) / (hf * hf * Math.cbrt(hf)));
        if (q > 0) { const m = h[a] * qcap; if (q > m) q = m; } else { const m = h[b] * qcap; if (-q > m) q = -m; }
        qx[f] = q;
      }
    }
    // --- průtoky ve směru y (hrana j mezi řádky j-1 (sever) a j (jih)), kladně k jihu
    for (let j = r0; j <= r1 + 1; j++) {
      const frow = j * W;
      for (let c = c0; c <= c1; c++) {
        const f = frow + c;
        if (j === 0 || j === H) {
          if (this.boundary === 'open') {
            const cell = (j === 0 ? 0 : H - 1) * W + c, hc = h[cell];
            const q = hc > hmin ? (hc ** (5 / 3)) * Math.sqrt(S0) / Math.sqrt(n2 ? n2[cell] : n2c) : 0;
            qy[f] = j === 0 ? -Math.min(q, hc * qcap) : Math.min(q, hc * qcap);
          }
          continue;
        }
        const a = (j - 1) * W + c, b = a + W;
        const za = z[a], zb = z[b], ea = za + h[a], eb = zb + h[b];
        const hf = (ea > eb ? ea : eb) - (za > zb ? za : zb);
        if (hf <= hmin) { qy[f] = 0; continue; }
        const q0 = qy[f];
        const qa = theta * q0 + 0.5 * (1 - theta) * (qy[f - W] + qy[f + W]);
        const nn = n2 ? 0.5 * (n2[a] + n2[b]) : n2c;
        let q = (qa - g * hf * dt * (eb - ea) / dx) / (1 + g * dt * nn * Math.abs(q0) / (hf * hf * Math.cbrt(hf)));
        if (q > 0) { const m = h[a] * qcap; if (q > m) q = m; } else { const m = h[b] * qcap; if (-q > m) q = -m; }
        qy[f] = q;
      }
    }
    // --- zdroje
    for (const s of this.sources) h[s.cell] += s.Q(t) * dt / (dx * dx);
    // --- kontinuita
    const k = dt / dx;
    let hm = 0, nc0 = W, nc1 = -1, nr0 = H, nr1 = -1, out = 0;
    const tArr = t + dt, ad = this.arrivalDepth;
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const i = r * W + c;
        const fx = r * (W + 1) + c, fy = r * W + c;
        let hn = h[i] + k * (qx[fx] - qx[fx + 1] + qy[fy] - qy[fy + W]);
        if (hn < 0) { this.massError -= hn; hn = 0; }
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
      this.outflowVolume += out * dx * dt;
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
