// Zpřesnění okraje zátopy: hrubá zátopa (5 m, priority-flood) určí souvislost s nádrží,
// jemný DMR (DMR 5G, 2 m) průběh břehu, a břehová čára se dopočte jako izočára
// z = hladina metodou marching squares s lineární interpolací mezi středy buněk.
//
// Proč ne vrstevnice ZABAGED: jsou odvozené z DMR 5G (interval 1 m, generalizované),
// takže proti DMR 5G nenesou novou informaci a existují jen pro celé metry. Izočára
// z DMR 5G je totéž co vrstevnice, ale pro libovolnou hladinu a bez generalizace.

/**
 * Hloubky na jemné mřížce.
 * @param {import('./grid.js').Grid} fine jemná mřížka (z)
 * @param {import('./grid.js').Grid} coarse hrubá mřížka zátopy (z, případně s vyhloubeným dnem)
 * @param {Float32Array} levels hladina zatopení hrubých buněk (priority-flood)
 * @param {number} h hladina [m n. m.]
 * @param {object} [o]
 * @param {number} [o.carvedBelow] u existující nádrže: kde je hrubé z na této kótě nebo pod ní
 *   (zarovnaná hladina, syntetické dno), použije se hrubé z – jemný DMR tam má jen
 *   interpolovanou hladinu z doby skenování
 * @returns {{depth:Float32Array, area:number, z:Float32Array}} depth > 0 = voda, NaN = sucho
 */
export function refineFlood(fine, coarse, levels, h, o = {}) {
  const W = fine.width, H = fine.height, N = W * H;
  const z = new Float32Array(N);
  const core = new Uint8Array(N), cand = new Uint8Array(N);
  const cw = coarse.width, ch = coarse.height;
  for (let r = 0; r < H; r++) {
    const y = fine.ymax - (r + 0.5) * fine.res;
    const fr = (coarse.ymax - y) / coarse.res;
    const cr = Math.floor(fr);
    for (let c = 0; c < W; c++) {
      const i = r * W + c;
      const x = fine.xmin + (c + 0.5) * fine.res;
      const fc = (x - coarse.xmin) / coarse.res;
      const cc = Math.floor(fc);
      let zi = fine.data[i];
      if (o.carvedBelow != null && cc >= 0 && cr >= 0 && cc < cw && cr < ch && coarse.data[cr * cw + cc] < o.carvedBelow + 0.01) {
        const zc = coarse.sample(x, y);
        if (isFinite(zc)) zi = zc;
      }
      z[i] = zi;
      if (!(zi < h) || cc < 0 || cr < 0 || cc >= cw || cr >= ch) continue;
      if (levels[cr * cw + cc] <= h) { core[i] = 1; cand[i] = 1; continue; }
      // kandidát: pod hladinou a hrubá buňka sousedí se zatopenou (okraj hrubé zátopy)
      for (let dr = -1; dr <= 1 && !cand[i]; dr++) for (let dc = -1; dc <= 1; dc++) {
        const rr = cr + dr, c2 = cc + dc;
        if (rr >= 0 && c2 >= 0 && rr < ch && c2 < cw && levels[rr * cw + c2] <= h) { cand[i] = 1; break; }
      }
    }
  }
  // souvislost: z jádra (středy zatopených hrubých buněk) přes kandidáty, 4-okolí
  const water = new Uint8Array(N);
  const stack = [];
  for (let i = 0; i < N; i++) if (core[i]) { water[i] = 1; stack.push(i); }
  while (stack.length) {
    const i = stack.pop(), c = i % W;
    const nb = [c > 0 ? i - 1 : -1, c < W - 1 ? i + 1 : -1, i - W, i + W];
    for (const j of nb) if (j >= 0 && j < N && cand[j] && !water[j]) { water[j] = 1; stack.push(j); }
  }
  const depth = new Float32Array(N).fill(NaN);
  let n = 0;
  for (let i = 0; i < N; i++) if (water[i]) { depth[i] = h - z[i]; n++; }
  return { depth, area: n * fine.res * fine.res, z };
}

/**
 * Břehová čára (izočára hloubky 0) marching squares nad středy buněk.
 * Pole hodnot: voda → hloubka (> 0); souše → h − z (≤ 0); buňky pod hladinou,
 * které ale nejsou součástí nádrže (jiná prohlubeň) → −0,01, aby čára šla mezi nimi.
 * @returns {number[][][]} lomené čáry [[x,y],...] v souřadnicích mřížky (EPSG:5514)
 */
export function shorelines(grid, depth, z, h) {
  const W = grid.width, H = grid.height;
  const v = (i) => (depth[i] > 0 ? depth[i] : Math.min(-1e-3, h - z[i]));
  const X = (c) => grid.xmin + (c + 0.5) * grid.res, Y = (r) => grid.ymax - (r + 0.5) * grid.res;
  const segs = [];
  const lerp = (a, b) => a / (a - b);
  for (let r = 0; r + 1 < H; r++) for (let c = 0; c + 1 < W; c++) {
    const i = r * W + c;
    const a = v(i), b = v(i + 1), d = v(i + W), e = v(i + W + 1); // a b / d e (nahoře vlevo, …)
    const k = (a > 0 ? 8 : 0) | (b > 0 ? 4 : 0) | (e > 0 ? 2 : 0) | (d > 0 ? 1 : 0);
    if (k === 0 || k === 15) continue;
    if (!isFinite(a + b + d + e)) continue;
    const top = [X(c) + lerp(a, b) * grid.res, Y(r)];
    const bot = [X(c) + lerp(d, e) * grid.res, Y(r + 1)];
    const lef = [X(c), Y(r) - lerp(a, d) * grid.res];
    const rig = [X(c + 1), Y(r) - lerp(b, e) * grid.res];
    switch (k) {
      case 1: case 14: segs.push([lef, bot]); break;
      case 2: case 13: segs.push([bot, rig]); break;
      case 3: case 12: segs.push([lef, rig]); break;
      case 4: case 11: segs.push([top, rig]); break;
      case 6: case 9: segs.push([top, bot]); break;
      case 7: case 8: segs.push([lef, top]); break;
      case 5: { const m = (a + b + d + e) / 4; if (m > 0) { segs.push([lef, top]); segs.push([bot, rig]); } else { segs.push([lef, bot]); segs.push([top, rig]); } break; }
      case 10: { const m = (a + b + d + e) / 4; if (m > 0) { segs.push([lef, bot]); segs.push([top, rig]); } else { segs.push([lef, top]); segs.push([bot, rig]); } break; }
      default: break;
    }
  }
  return chain(segs);
}

/** Spojí úsečky se společnými konci do lomených čar. */
export function chain(segs) {
  const key = (p) => `${Math.round(p[0] * 100)},${Math.round(p[1] * 100)}`;
  const ends = new Map();
  segs.forEach((s, k) => {
    for (const e of [0, 1]) { const q = key(s[e]); if (!ends.has(q)) ends.set(q, []); ends.get(q).push(k); }
  });
  const used = new Uint8Array(segs.length);
  const lines = [];
  const next = (p) => (ends.get(key(p)) ?? []).find((k) => !used[k]);
  for (let s0 = 0; s0 < segs.length; s0++) {
    if (used[s0]) continue;
    used[s0] = 1;
    const line = [segs[s0][0], segs[s0][1]];
    for (const dir of [1, 0]) { // prodlužuj konec, pak začátek
      for (;;) {
        const tip = dir ? line[line.length - 1] : line[0];
        const k = next(tip);
        if (k == null) break;
        used[k] = 1;
        const s = segs[k];
        const other = key(s[0]) === key(tip) ? s[1] : s[0];
        if (dir) line.push(other); else line.unshift(other);
      }
    }
    lines.push(line);
  }
  return lines;
}
