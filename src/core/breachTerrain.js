// Průlom v terénu 3D pohledu u existující hráze: její těleso je součástí DMR, takže se v něm
// průlom ukáže snížením bodů terénu.
//
// Místo, šířka, hloubka a sklon stěn jsou stejné jako v 2D modelu (breachProfile), liší se jen
// délka po vodě. Model na hrubé síti prohloubí i dno nádrže až do vzdálenosti trojnásobku výšky
// hráze, aby voda měla kudy odtéct (damBodyCut). Ve 3D by z toho byly jámy daleko od hráze, proto
// tu průlom končí s jejím tělesem a za patou se jeho dno zvedá zpátky k terénu. Při okamžitém
// porušení zmizí celá hráz a odkryje spojnici pat obou líců.

import { breachProfile } from './breach.js';
import { stationing } from './rasterize.js';
import { CREST_WIDTH, FACE_SLOPE } from './valley.js';

/** Pata líce: terén v okně `WINDOW` metrů klesá pozvolněji než 1:8,3 (jako v damBodyCut). */
const TOE_SLOPE = 0.12, WINDOW = 15;
/** Sklon, kterým se dno průlomu za patou vrací k terénu. */
const RUNOUT = 0.5;
/** Pata se vyhladí přes okolní stanice do této vzdálenosti [m], aby konec průlomu nebyl roztřepený. */
const SMOOTH = 10;
/** Vtoková věž, pilíř nebo zeď u paty zmizí s celou hrází, když čněl aspoň tolik metrů a je užší než 3 body. */
const THIN = 2;

/**
 * @param {import('./grid.js').Grid} grid terén s tělesem hráze a dnem nádrže
 * @param {{zFoot:number, crestLevel:number, footXY:number[], valley?:{d:number, xy:number[]}}} reservoir
 * @param {number[][]} line osa hráze
 * @param {{bottomWidth:number, sideSlope:number}} breach nekonečná šířka = zmizí celá hráz
 * @returns {{cells:number[], zEnd:number[]}} body terénu v hotovém průlomu a kóty jeho dna v nich
 */
export function terrainBreach(grid, reservoir, line, breach) {
  const { zFoot, crestLevel: crest, valley } = reservoir, axis = stationing(line), { foot, bottom } = breachProfile(reservoir, line, breach);
  const { width: W, data: z, res } = grid, whole = breach.bottomWidth === Infinity, win = Math.max(res, WINDOW) / 2;
  const step = Math.max(res, 2), n = Math.ceil(axis.length / step), station = (k) => Math.min(axis.length, k * step);
  /** Bod osy a její jednotkový směr ve staničení s. */
  const frame = (s) => {
    const p = axis.point(s), a = axis.point(Math.max(0, s - 0.5)), b = axis.point(Math.min(axis.length, s + 0.5)), l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [...p, (b[0] - a[0]) / l, (b[1] - a[1]) / l];
  };
  /** Strana osy: 0 = vlevo od jejího směru, 1 = vpravo. */
  const sideOf = (x, y, [px, py, tx, ty]) => (tx * (y - py) >= ty * (x - px) ? 0 : 1);
  const below = valley ? sideOf(...valley.xy, frame(foot)) : -1; // vzdušní strana

  /**
   * Pata líce ve staničení s: vzdálenost od osy a kóta; null = terén tu od koruny neklesá.
   * Leží aspoň v polovině hloubky průlomu: výš bývá lavička, v nádrži zbytek hladiny z DMR nebo svah,
   * který si DMR domyslil mezi korunou a vodou. Když tak hluboko terén nesahá, platí nejnižší místo.
   */
  const toe = (s, side) => {
    const [x, y, tx, ty] = frame(s), k = side ? -1 : 1, at = (d) => grid.sample(x - k * ty * d, y + k * tx * d);
    const zb = bottom(s), depth = crest - zb, far = CREST_WIDTH + FACE_SLOPE * depth;
    if (side === below && Math.abs(s - foot) <= Math.max(res, whole ? 0 : breach.bottomWidth) / 2) {
      // v ose údolí je pata známá; těleso končí tam, kde terén před ní klesne na úroveň údolí
      let low = Infinity;
      for (let d = 0; d <= valley.d; d += step) low = Math.min(low, at(d));
      for (let d = 0; d <= valley.d; d += step) if (at(d) <= low + Math.max(0.5, 0.03 * depth)) return { d, z: at(d) };
    }
    let lowest = { d: 0, z: Infinity };
    for (let d = step; d <= far; d += step) {
      const h = at(d);
      if (!(h > zb)) return { d, z: h === h ? h : zb };
      if (h < lowest.z) lowest = { d, z: h };
      if (d < CREST_WIDTH || !(h < crest - depth / 2) || !(at(d - win) - at(d + win) < TOE_SLOPE * 2 * win)) continue;
      // v místě d už je terén plochý; líc končí tam, kde od něj zpátky ke koruně začne prudčeji stoupat
      let t = d;
      while (t > CREST_WIDTH && t > d - win && at(t - 1) - h <= TOE_SLOPE * (d - t + 1)) t--;
      return { d: t, z: h };
    }
    return lowest.z < crest - Math.max(1.5, 0.1 * depth) ? lowest : null;
  };
  const toes = Array.from({ length: n + 1 }, (_, k) => {
    if (!(bottom(station(k)) < crest - 1e-3)) return null;
    const t = [0, 1].map((side) => toe(station(k), side));
    // průlom sahá i do svahu, kde hráz končí; celá hráz zmizí jen tam, kde opravdu je
    return t[0] && t[1] ? t : whole ? null : t.map((q) => q ?? { d: CREST_WIDTH + FACE_SLOPE * (crest - bottom(station(k))) });
  });
  const near = Math.ceil(SMOOTH / step), smooth = toes.map((t, k) => t && [0, 1].map((side) => {
    const around = toes.slice(Math.max(0, k - near), k + near + 1).filter(Boolean).map((q) => q[side]);
    const mean = (f) => around.reduce((a, q) => a + f(q), 0) / around.length;
    return { d: Math.max(...around.map((q) => q.d)), z: mean((q) => q.z) };
  }));

  /** Pata na straně `side` mezi stanicemi; null = tady průlom není. */
  const toeAt = (s, side) => {
    const k = Math.min(n - 1, Math.floor(s / step)), f = Math.min(1, s / step - k), a = smooth[k]?.[side], b = smooth[k + 1]?.[side];
    return a && b ? { d: a.d + (b.d - a.d) * f, z: a.z + (b.z - a.z) * f } : (f < 0.5 ? a : b) ?? null;
  };
  const open = smooth.flatMap((t, k) => (t ? [[...axis.point(station(k)), Math.max(t[0].d, t[1].d)]] : []));
  if (!open.length) return { cells: [], zEnd: [] };
  const far = Math.max(...open.map((p) => p[2])) + (whole ? 0 : (crest - zFoot) / RUNOUT);
  const xs = open.map((p) => p[0]), ys = open.map((p) => p[1]), clamp = (v, hi) => Math.max(0, Math.min(hi, Math.floor(v)));
  const c0 = clamp((Math.min(...xs) - far - grid.xmin) / res, W - 1), c1 = clamp((Math.max(...xs) + far - grid.xmin) / res, W - 1);
  const r0 = clamp((grid.ymax - Math.max(...ys) - far) / res, grid.height - 1), r1 = clamp((grid.ymax - Math.min(...ys) + far) / res, grid.height - 1);
  /** Kóta dna hotového průlomu v bodě i; NaN = bod do průlomu nepatří. */
  const floorAt = (i) => {
    if (!(z[i] > zFoot)) return NaN;
    const [x, y] = grid.center(i), s = axis.at(x, y), zb = bottom(s);
    if (!(z[i] > zb)) return NaN;
    const f = frame(s), d = Math.hypot(x - f[0], y - f[1]), side = sideOf(x, y, f), t = toeAt(s, side);
    if (!t || (whole && d > t.d)) return NaN;
    if (!whole) return zb + RUNOUT * Math.max(0, d - t.d);
    const o = toeAt(s, 1 - side);
    return Math.max(zb, t.z + (o.z - t.z) * (t.d - d) / (t.d + o.d));
  };
  // od koruny do stran: jen body souvislé s průlomem v ní, ne protější břeh pod hrází
  const cells = [], zEnd = [], seen = new Uint8Array(z.length), stack = [];
  smooth.forEach((t, k) => {
    const [x, y, tx, ty] = frame(station(k));
    for (let d = 0; t && d < CREST_WIDTH; d += res) stack.push(grid.indexOf(x - ty * d, y + tx * d), grid.indexOf(x + ty * d, y - tx * d));
  });
  while (stack.length) {
    const i = stack.pop(), c = i % W, r = (i - c) / W;
    if (!(c >= c0 && c <= c1 && r >= r0 && r <= r1) || seen[i]) continue;
    seen[i] = 1;
    const zc = floorAt(i);
    if (!(zc < z[i] - 0.01)) continue;
    cells.push(i); zEnd.push(zc);
    stack.push(i - 1, i + 1, i - W, i + W);
  }
  if (whole) {
    // tenké zbytky by po zmizení hráze čněly jako jehly: srovná je morfologické otevření 3 × 3 body
    const end = new Map(cells.map((i, k) => [i, zEnd[k]])), near = (i, r) => { const out = []; for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) out.push(i + a * W + b); return out; };
    const low = (i) => Math.min(...near(i, 1).map((j) => end.get(j) ?? z[j])), edge = new Set(cells.flatMap((j) => near(j, 2)));
    for (const i of edge) {
      const flat = end.has(i) ? NaN : Math.max(...near(i, 1).map(low));
      if (!(flat < z[i] - THIN)) continue;
      cells.push(i); zEnd.push(flat);
      for (const j of near(i, 1)) edge.add(j); // zbytek téže věže nebo zdi
    }
  }
  return { cells, zEnd };
}
