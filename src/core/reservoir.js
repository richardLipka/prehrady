// Výpočet zátopy nádrže za hrází nad digitálním modelem reliéfu.
//
// Algoritmus: "minimax priority-flood" (varianta Priority-Flood, Barnes et al. 2014,
// původně Soille & Gratin 1994 / Planchon & Darboux 2002).
// Ze semínka těsně nad hrází se voda šíří prioritní frontou podle "úrovně napojení":
//     L(n) = max(z(n), L(c))     pro souseda n buňky c,
// tj. nejnižší hladina, při které je buňka n hydraulicky spojena se semínkem
// (minimum přes cesty z maxima výšek na cestě). Buňky hráze jsou nepřekročitelná bariéra.
// Fronta vybírá buňky v neklesajícím pořadí L, takže jediný průchod dá:
//   * zátopu pro LIBOVOLNOU hladinu h: {c : L(c) <= h},
//   * celou čáru zatopených ploch a objemů (křivku H–A–V) prefixovými součty:
//       A(h) = n(h)·a,   V(h) = (n(h)·h − Σz)·a,   a = plocha buňky,
//   * přelivnou úroveň: první L, při které voda dosáhne terénu níže než pata hráze
//     (obtékání hráze kolem zavázání nebo přeliv sedlem do jiného údolí).
// Složitost O(N log N), paměť ~9 B na buňku.

import { MinHeap } from './heap.js';
import { rasterizePolyline, samplePolyline, polylineLength } from './rasterize.js';
import { damBody, archAxis } from './damBody.js';
import { t as tr, fail } from './i18n.js';

// stav buňky: 0 = nenavštíveno, SEEN = semínko, DAM = bariéra, FROM + k = zaplaveno ze směru k
const DAM = 2, SEEN = 1, FROM = 8;

/**
 * Šíření ze semínka. Vrací pořadí buněk, jejich úrovně napojení a diagnostiku.
 * @param {import('./grid.js').Grid} grid
 * @param {Uint8Array} state 0 = nenavštíveno, DAM = bariéra (pole se mění!)
 * @param {number[]} seeds indexy buněk
 * @param {object} o
 * @param {number} o.limit maximální zkoumaná hladina
 * @param {number} o.spillBelow přeliv = dosažení buňky s z < spillBelow, z níž oblast pod
 *   spillBelow vede na okraj dat (údolí pod hrází, jiné povodí). Uzavřená prohlubeň (lom,
 *   tůň, blok DMR skenovaný při nižší hladině) přeliv není – voda ji zaplaví.
 * @param {boolean} [o.stopAtSpill=true]
 * @param {Float32Array} [o.levels] výstupní pole úrovní (NaN = nedosaženo)
 * @returns {{order:Int32Array, count:number, spill:{level:number, cell:number, saddle:number}|null, edge:object}}
 *   spill.cell = první nízká buňka za přelivem, spill.saddle = sedlo: první buňka cesty od
 *   nádrže k ní, na níž voda vystoupala na přelivnou hladinu (tam se odtok dá uzavřít);
 *   určí se jen s `o.levels`
 */
export function priorityFlood(grid, state, seeds, o) {
  const { width: W, height: H, data: z } = grid;
  const levels = o.levels;
  const heap = new MinHeap(4096);
  let order = new Int32Array(1 << 16), n = 0;
  let spill = null;
  const edge = { level: Infinity, sides: { N: Infinity, S: Infinity, W: Infinity, E: Infinity } };
  for (const s of seeds) {
    if (state[s]) continue;
    state[s] = SEEN;
    heap.push(z[s], s);
  }
  const DC = [-1, 0, 1, -1, 1, -1, 0, 1], DR = [-1, -1, -1, 0, 0, 1, 1, 1];
  // uzavřené prohlubně pod spillBelow: oblast (8-okolí, bez hráze) nedosáhne okraje ani NaN
  let pitOk = null;
  const pitCap = Math.max(1e5, (W * H) >> 2);
  const closedPit = (c0) => {
    const reg = [c0], mark = new Set([c0]);
    for (let k = 0; k < reg.length; k++) {
      const c = reg[k], col = c % W, row = (c - col) / W;
      for (let q = 0; q < 8; q++) {
        const cc = col + DC[q], rr = row + DR[q];
        if (cc < 0 || rr < 0 || cc >= W || rr >= H) return false;
        const nb = rr * W + cc;
        if (mark.has(nb) || state[nb] === DAM) continue;
        const zn = z[nb];
        if (zn !== zn) return false;
        if (zn < o.spillBelow) {
          if (reg.length >= pitCap) return false;
          mark.add(nb); reg.push(nb);
        }
      }
    }
    pitOk ??= new Uint8Array(W * H);
    for (const c of reg) pitOk[c] = 1;
    o.pits && o.pits.push({ cell: c0, cells: reg.length });
    return true;
  };
  // Zpět po cestě vody z buňky c, dokud předchozí buňka leží taky na hladině L. (Poslední buňka,
  // na níž hladina stoupla, nestačí: stejně vysokých buněk je v rastru víc a mohou být jinde.)
  const saddleOf = (c, L) => {
    while (levels && state[c] >= FROM) {
      const k = state[c] - FROM, p = c - DR[k] * W - DC[k];
      if (levels[p] < L) break;
      c = p;
    }
    return c;
  };
  while (heap.size) {
    const c = heap.pop();
    const L = heap.lastKey;
    if (L > o.limit) break;
    if (n === order.length) { const t = new Int32Array(n * 2); t.set(order); order = t; }
    order[n++] = c;
    if (levels) levels[c] = L;
    if (!spill && z[c] < o.spillBelow && !(o.spillIgnore && o.spillIgnore[c]) && !(pitOk && pitOk[c]) && !closedPit(c)) {
      spill = { level: L, cell: c, saddle: saddleOf(c, L) };
      if (o.stopAtSpill !== false) break;
    }
    const col = c % W, row = (c - col) / W;
    for (let k = 0; k < 8; k++) {
      const cc = col + DC[k], rr = row + DR[k];
      if (cc < 0 || rr < 0 || cc >= W || rr >= H) {
        // voda dosáhla okraje výpočetní oblasti -> oblast je třeba zvětšit
        if (L < edge.level) edge.level = L;
        const side = rr < 0 ? 'N' : rr >= H ? 'S' : cc < 0 ? 'W' : 'E';
        if (L < edge.sides[side]) edge.sides[side] = L;
        continue;
      }
      const nb = rr * W + cc;
      if (state[nb]) continue;
      const zn = z[nb];
      if (zn !== zn) { // NaN: mimo data (zahraničí) – chová se jako okraj
        if (L < edge.level) edge.level = L;
        continue;
      }
      state[nb] = FROM + k;
      heap.push(zn > L ? zn : L, nb);
    }
  }
  return { order: order.subarray(0, n), count: n, spill, edge };
}

/**
 * Hlavní funkce: z hráze (lomené čáry) a výšky koruny spočte zátopu a křivku H–A–V.
 *
 * @param {import('./grid.js').Grid} grid DMR v EPSG:5514
 * @param {number[][]} damLine body osy hráze [[x,y],...] v EPSG:5514
 * @param {object} opt
 * @param {number} [opt.crestLevel] kóta koruny hráze [m n. m.]
 * @param {number} [opt.damHeight] alternativně výška hráze nad patou [m]
 * @param {number} [opt.spillTol=1] tolerance [m] pro detekci přelivu pod úroveň paty
 * @param {number} [opt.levelStep=0.25] krok křivky H–A–V [m]
 * @param {1|-1|'auto'} [opt.side='auto'] strana nádrže vzhledem k ose hráze (normála vlevo = +1)
 * @param {{up:number[], down:number[]}} [opt.flow] směr toku přes hráz (DIBAVOD) – pro 'auto'
 * @param {number[]} [opt.seedXY] explicitní bod uvnitř nádrže (pak se strana neurčuje)
 * @param {number} [opt.spillBelow] explicitní kóta pro detekci přelivu (výchozí pata − spillTol)
 * @param {'fill'|'gravity'|'arch'} [opt.damType] typ nové hráze: spočte se její těleso a klenba se
 *   vyklene proti vodě (existující hráz má těleso v DMR)
 * @param {boolean} [opt.bent] `damLine` už je osa vyklenuté klenby
 * @returns {object} mj. `damLine` = osa, od které se zátopa počítala, a `dam` (damGeometry)
 */
export function computeReservoir(grid, damLine, opt = {}) {
  const t0 = performance.now();
  const { width: W, height: H, data: z } = grid;
  const N = W * H;
  const spillTol = opt.spillTol ?? 1;
  const step = opt.levelStep ?? 0.25;

  // 1) hráz do rastru
  const { cells: damCells, seg } = rasterizePolyline(grid, damLine);
  if (damCells.length < 2) throw fail(() => tr('Hráz leží mimo výpočetní oblast.', 'The dam lies outside the computation area.'));
  let foot = -1, zFoot = Infinity, footSeg = 0;
  damCells.forEach((c, k) => { if (z[c] < zFoot) { zFoot = z[c]; foot = c; footSeg = seg[k]; } });
  if (!isFinite(zFoot)) throw fail(() => tr('Pod hrází nejsou výšková data.', 'There are no elevation data under the dam.'));
  const crestLevel = opt.crestLevel ?? zFoot + (opt.damHeight ?? 20);
  const spillBelow = opt.spillBelow ?? zFoot - spillTol;
  if (crestLevel <= zFoot && !opt.seedXY) throw fail(() => tr('Koruna hráze musí být nad patou.', 'The dam crest must be above the toe.'));

  const state = new Uint8Array(N);
  for (const c of damCells) state[c] = DAM;

  // 2) semínka po obou stranách hráze kolmo na úsek s nejnižším bodem (koryto)
  const [ax, ay] = damLine[footSeg], [bx, by] = damLine[footSeg + 1];
  const len = Math.hypot(bx - ax, by - ay);
  const nx = -(by - ay) / len, ny = (bx - ax) / len; // normála vlevo od směru kreslení
  const [fx, fy] = grid.center(foot);
  const seedFor = (sign) => {
    for (let k = 1; k <= 8; k++) {
      const i = grid.indexOf(fx + sign * nx * k * grid.res * 0.75, fy + sign * ny * k * grid.res * 0.75);
      if (i >= 0 && state[i] !== DAM && z[i] === z[i]) return i;
    }
    return -1;
  };
  const seeds = { 1: seedFor(1), [-1]: seedFor(-1) };

  // 3) určení strany nádrže: na straně pod hrází voda "uteče" pod úroveň paty hned,
  //    na straně nádrže až při vysoké hladině (nebo vůbec).
  let side = opt.side;
  const sideTest = {};
  if (opt.seedXY) {
    seeds[0] = grid.indexOf(...opt.seedXY);
    side = 0;
  } else if ((side !== 1 && side !== -1) && opt.flow && seeds[1] >= 0 && seeds[-1] >= 0) {
    // a) směr toku z říční sítě: nádrž je na straně, odkud řeka přitéká
    const score = (s) => {
      const [x, y] = grid.center(seeds[s]);
      return Math.hypot(x - opt.flow.up[0], y - opt.flow.up[1]) - Math.hypot(x - opt.flow.down[0], y - opt.flow.down[1]);
    };
    side = score(1) <= score(-1) ? 1 : -1;
    sideTest.method = 'flow';
  } else if (side !== 1 && side !== -1) {
    // b) z terénu: na straně pod hrází voda "uteče" pod úroveň paty hned
    const cap = zFoot + Math.min(3, (crestLevel - zFoot) / 2);
    for (const s of [1, -1]) {
      if (seeds[s] < 0) { sideTest[s] = -Infinity; continue; }
      const st = state.slice();
      const r = priorityFlood(grid, st, [seeds[s]], { limit: cap, spillBelow });
      sideTest[s] = r.spill ? r.spill.level : Infinity;
    }
    if (sideTest[1] === sideTest[-1]) {
      // nerozhodně (velmi plochá řeka, chybějící data za hranicí): výše položený terén
      // podél normály 100–400 m od paty je proti proudu
      const mean = (s) => {
        let sum = 0, n = 0;
        for (let d = 100; d <= 400; d += 25) {
          const i = grid.indexOf(fx + s * nx * d, fy + s * ny * d);
          if (i >= 0 && z[i] === z[i] && state[i] !== DAM) { sum += Math.min(z[i], crestLevel); n++; }
        }
        return n ? sum / n : -Infinity;
      };
      sideTest[1] = mean(1); sideTest[-1] = mean(-1);
      sideTest.method = 'terrain-tie';
    } else sideTest.method = 'spill';
    side = sideTest[1] >= sideTest[-1] ? 1 : -1;
  }
  if (opt.damType === 'arch' && !opt.bent) {
    const axis = archAxis(damLine, groundUnder(grid, damLine), crestLevel, side);
    return { ...computeReservoir(grid, axis, { ...opt, bent: true, crestLevel, side }), sideTest, ms: performance.now() - t0 };
  }
  const seed = seeds[side];
  if (seed < 0 || state[seed]) throw fail(() => tr('Nelze umístit semínko nádrže vedle hráze.', 'Cannot place the reservoir seed next to the dam.'));
  const zSeed = z[seed];

  // 4) hlavní šíření až po korunu hráze
  const levels = new Float32Array(N).fill(NaN);
  // pás u osy hráze: prohlubně těsně před osou (vzdušní líc, když osa ZABAGED neleží přesně
  // na koruně, hrubá síť) nejsou přeliv – za osu se voda stejně nedostane
  let spillIgnore = null;
  if (opt.spillIgnoreRadius > 0) {
    spillIgnore = new Uint8Array(N);
    const k = Math.ceil(opt.spillIgnoreRadius / grid.res);
    for (const c of damCells) {
      const cc = c % W, rr = (c - cc) / W;
      for (let dr = -k; dr <= k; dr++) for (let dc = -k; dc <= k; dc++) {
        const c2 = cc + dc, r2 = rr + dr;
        if (c2 >= 0 && r2 >= 0 && c2 < W && r2 < H && dr * dr + dc * dc <= k * k) spillIgnore[r2 * W + c2] = 1;
      }
    }
  }
  const fl = priorityFlood(grid, state, [seed], { limit: crestLevel, spillBelow, levels, spillIgnore });

  // maximální využitelná hladina: koruna, přeliv, nebo okraj dat (pak je výsledek neúplný)
  const spillLevel = fl.spill ? fl.spill.level : Infinity;
  // buňky s úrovní rovnou přelivné hladině už mohou ležet za hrází -> hladina těsně pod přelivem
  const maxLevel = Math.min(crestLevel, spillLevel - 0.01);

  // 5) křivka H–A–V z prefixových součtů (order je seřazené podle úrovně)
  const h0 = Math.ceil(Math.min(zFoot, zSeed) / step) * step;
  const curve = buildCurve(levels, fl.order, z, grid.cellArea, h0, maxLevel, step);

  // 6) geometrie hráze při koruně
  const dam = damGeometry(grid, damLine, crestLevel, opt.damType);

  return {
    grid, levels, order: fl.order, damLine, damCells, side, sideTest,
    zFoot, zSeed, footXY: [fx, fy], crestLevel, maxLevel,
    spill: fl.spill ? { level: spillLevel, xy: grid.center(fl.spill.cell), saddle: grid.center(fl.spill.saddle) } : null,
    edge: fl.edge,
    curve,
    dam,
    ms: performance.now() - t0,
  };
}

/** Úrovně jsou Float32: buňka na hladině zadané v cm smí být o zaokrouhlení výš. */
const LEVEL_EPS = 1e-4;

/**
 * Křivka H–A–V: plocha a objem v uzlech jsou přesné součty přes buňky. Uzly jsou po `step`,
 * poslední na maximální hladině. Kde plocha v kroku vzroste o víc než 1 %, krok se půlí až
 * na 1 cm: vodní plocha existující nádrže je v DMR rovina, takže celá přibude v jediném
 * centimetru a přímka mezi uzly po 0,25 m by plochu i objem kolem hladiny zkreslila.
 * @param {Float32Array} levels úrovně napojení
 * @param {Int32Array} order buňky seřazené podle úrovně
 */
export function buildCurve(levels, order, z, cellArea, h0, maxLevel, step = 0.25) {
  const count = (h) => { // počet buněk s úrovní nejvýš h
    let lo = 0, hi = order.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (levels[order[m]] <= h + LEVEL_EPS) lo = m + 1; else hi = m; }
    return lo;
  };
  const nodes = [];
  const split = (h1, c1, h2, c2) => {
    if (c2 - c1 > 0.01 * c2 && h2 - h1 > 0.015) {
      const m = Math.round((h1 + h2) * 50) / 100, cm = count(m); // střed na celé cm
      split(h1, c1, m, cm); split(m, cm, h2, c2);
    } else nodes.push([h2, c2]);
  };
  if (h0 <= maxLevel + 1e-9) {
    let h = h0, c = count(h0);
    nodes.push([h, c]);
    while (h < maxLevel - 1e-3) {
      const h2 = Math.min(h + step, maxLevel), c2 = count(h2);
      split(h, c, h2, c2);
      h = h2; c = c2;
    }
  }
  const area = [], volume = [];
  let p = 0, sumZ = 0;
  for (const [h, c] of nodes) {
    while (p < c) sumZ += z[order[p++]];
    area.push(c * cellArea); volume.push(Math.max(0, c * h - sumZ) * cellArea);
  }
  return { h: nodes.map((q) => q[0]), area, volume };
}

/** Plocha [m²] a objem [m³] nádrže pro hladinu h (interpolací z křivky H–A–V). */
export function atLevel(curve, h) {
  const { h: H, area: A, volume: V } = curve;
  if (!H.length || h < H[0]) return { area: 0, volume: 0 };
  if (h >= H[H.length - 1]) return { area: A[A.length - 1], volume: V[V.length - 1] };
  let i = 0, j = H.length - 1; // H[i] <= h < H[j]
  while (j - i > 1) { const m = (i + j) >> 1; if (H[m] <= h) i = m; else j = m; }
  const t = (h - H[i]) / (H[i + 1] - H[i]);
  return { area: A[i] + t * (A[i + 1] - A[i]), volume: V[i] + t * (V[i + 1] - V[i]) };
}

/** Hladina pro zadaný objem (inverze křivky). */
export function levelForVolume(curve, vol) {
  const { h: H, volume: V } = curve;
  if (vol <= 0) return H[0];
  for (let i = 1; i < V.length; i++) {
    if (V[i] >= vol) return H[i - 1] + (vol - V[i - 1]) / (V[i] - V[i - 1]) * (H[i] - H[i - 1]);
  }
  return H[H.length - 1];
}

/**
 * Hloubky vody pro hladinu h: Float32Array (NaN = sucho) + statistiky.
 * Používá úrovně napojení, takže respektuje hydraulickou souvislost (nezaplaví izolované sníženiny).
 */
export function depthAt(res, h) {
  const { grid, levels, order } = res;
  const depth = new Float32Array(grid.width * grid.height).fill(NaN);
  let n = 0, maxD = 0;
  const bb = [Infinity, Infinity, -Infinity, -Infinity];
  for (let k = 0; k < order.length; k++) {
    const c = order[k];
    if (levels[c] > h + LEVEL_EPS) break;
    const d = Math.max(0, h - grid.data[c]);
    depth[c] = d; n++; if (d > maxD) maxD = d;
    const col = c % grid.width, row = (c - col) / grid.width;
    if (col < bb[0]) bb[0] = col; if (row < bb[1]) bb[1] = row;
    if (col > bb[2]) bb[2] = col; if (row > bb[3]) bb[3] = row;
  }
  return { depth, cells: n, area: n * grid.cellArea, maxDepth: maxD, cellBBox: bb };
}

/** Terén pod osou hráze po půl buňce. */
const groundUnder = (grid, line) => samplePolyline(line, grid.res / 2).map((p) => ({ ...p, z: grid.sample(p.x, p.y) }));

/**
 * Geometrie hráze: podélný profil terénu v ose, délka v koruně, max. výška, zavázání do svahů
 * a u nové hráze (`type`) rozměry a hmotnost jejího tělesa (damBody.js).
 */
export function damGeometry(grid, damLine, crestLevel, type) {
  const prof = groundUnder(grid, damLine);
  let crestLen = 0, maxH = 0;
  for (let i = 1; i < prof.length; i++) {
    const h = Math.max(0, crestLevel - (prof[i].z + prof[i - 1].z) / 2);
    if (h > 0) crestLen += prof[i].s - prof[i - 1].s;
    maxH = Math.max(maxH, h);
  }
  const first = prof[0], last = prof[prof.length - 1];
  return {
    profile: prof,
    totalLength: polylineLength(damLine),
    crestLength: crestLen,
    maxHeight: maxH,
    body: type ? damBody(type, prof, crestLevel) : null,
    leftTied: first.z >= crestLevel,
    rightTied: last.z >= crestLevel,
  };
}
