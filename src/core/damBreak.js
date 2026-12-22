// Sestavení 2D úlohy protržení hráze: nádrž (voda nad terénem do zvolené hladiny),
// těleso hráze vypálené do DMR a průlom snižující korunu na patu během doby tf.
// Voda z nádrže tak vytéká průlomem "fyzikálně" – hydrogram není třeba předepisovat.
//
// U existující hráze je v DMR celé těleso (koruna, návodní a vzdušní líc), ne jen osa.
// Průlom se proto prořízne celým příčným řezem tělesa (damBodyCut) – jinak by koruna
// a líc vedle osy odtok zadržely (Hostivař: hladina za 4 h klesla jen o 0,45 m).
// Střed průlomu je tam, kde hráz přetíná údolí (valley.js), a řez v něm sahá až k patě.

import { InertialSolver } from './inertial.js';
import { rasterizePolyline, stationing } from './rasterize.js';
import { CREST_WIDTH, FACE_SLOPE } from './valley.js';
import { froehlich2008, peakOutflowEstimates } from './breach.js';
import { atLevel } from './reservoir.js';
import { t as tr, num } from './i18n.js';

/**
 * Kolik údolí za mezí oblasti se ještě počítá, ale neukazuje [m]: vyšší vlna zpětně ovlivní delší
 * úsek. Hladina těsně před okrajem sítě záleží na odhadu, jak voda odtéká dál (openEdges.js);
 * Švihov s mezí 5 km pod hrází: do 0,5 km od okraje o 4–5 m níž, od 2 km dál už jen o 0,1 m.
 * @param {number} hb výška vody u hráze [m]
 */
const beyondLimit = (hb) => Math.min(3000, Math.max(2000, 50 * hb));

/**
 * Zobrazená oblast 2D modelu: zvolený dosah kolem paty hráze a celá nádrž. Velká oblast dostane
 * hrubší síť – rozlišení se zdvojnásobí, dokud se nevejde do `maxCells` buněk.
 * @param {number[]} foot pata hráze
 * @param {number[]} pool obálka nádrže při hladině v okamžiku porušení
 * @param {number} km dosah od hráze [km]
 * @param {number} res zvolené rozlišení [m]
 * @returns {{bbox:number[], res:number}}
 */
export function modelArea([fx, fy], [x0, y0, x1, y1], km, res, maxCells = 6e6) {
  const R = km * 1000;
  const bbox = [Math.min(x0, fx - R) - 100, Math.min(y0, fy - R) - 100, Math.max(x1, fx + R) + 100, Math.max(y1, fy + R) + 100];
  while (((bbox[2] - bbox[0]) / res) * ((bbox[3] - bbox[1]) / res) > maxCells) res *= 2;
  return { bbox, res };
}

/** Pata líce na suchu: terén kolem středu buňky klesá pozvolněji než 1:8,3 (líc i 1:4 je strmější). */
const TOE_SLOPE = 0.12;

/**
 * Průlom celým příčným řezem tělesa existující hráze. Z osy se po normálách na obě strany
 * (v místech, kde je dno průlomu pod korunou) vedou paprsky s krokem res/2; buňky, jejichž
 * terén leží nad profilem průlomu, patří k tělesu a dostanou cílovou výšku min(z, zb).
 * Paprsek končí, když:
 *  - terén klesne pod profil průlomu (za patou líce, na dně nádrže),
 *  - dojde do vzdálenosti šířka koruny + 3·(koruna − zb) – dál těleso nesahá,
 *  - suchá buňka za pásem koruny už neleží na líci: terén kolem jejího středu klesá
 *    pozvolněji než líc (pata líce) – přírodní terén pod hrází se neprohlubuje. V ose údolí
 *    (`toe`) je pata známá: řez až k ní nezastaví ani lavička na líci.
 * Pod vodou se pata nehledá: návodní líc v DMR zakrývá hladina a dno nádrže je jen
 * syntetické, řez proto sahá až do největší vzdálenosti tělesa.
 * @param {import('./grid.js').Grid} grid mřížka 2D modelu (grid.data s osou zvednutou na korunu)
 * @param {object} o
 * @param {number[][]} o.line osa hráze
 * @param {Set<number>} o.axis buňky osy (řeší se zvlášť)
 * @param {(s:number)=>number} o.profile kóta dna průlomu podle staničení na ose
 * @param {number} o.crest kóta koruny
 * @param {ArrayLike<number>} [o.wet] počáteční hloubky (> 0 = voda v nádrži)
 * @param {{s:number, half:number, d:number}} [o.toe] pata v ose údolí: vzdálenost `d` od osy
 *   hráze platí do `half` od staničení `s`
 * @param {number} [o.crestWidth]
 * @returns {{cells:number[], zEnd:number[], reach:{wet:number, dry:number}}}
 *   buňky tělesa, jejich cílové výšky a největší vzdálenost středu proříznuté buňky od osy
 *   pod vodou a na suchu [m]
 */
export function damBodyCut(grid, { line, axis, profile, crest, wet, toe, crestWidth = CREST_WIDTH }) {
  const z = grid.data, res = grid.res, step = res / 2;
  const win = Math.max(res, 15) / 2; // poloviční okno pro sklon líce [m] kolem středu buňky
  const dCrest = crestWidth + res;   // pás koruny (osa ZABAGED nemusí ležet přesně na koruně)
  const hit = new Map(); // buňka → nejnižší dno průlomu z paprsků, které jí procházejí
  const reach = { wet: 0, dry: 0 };
  let s0 = 0;
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = line[i - 1], [bx, by] = line[i];
    const L = Math.hypot(bx - ax, by - ay);
    if (!(L > 0)) continue;
    const nx = -(by - ay) / L, ny = (bx - ax) / L;
    const n = Math.ceil(L / step);
    for (let k = 0; k <= n; k++) {
      const t = k / n, px = ax + t * (bx - ax), py = ay + t * (by - ay);
      const zb = profile(s0 + t * L);
      if (!(zb < crest - 1e-3)) continue;
      const dToe = toe && Math.abs(s0 + t * L - toe.s) <= toe.half ? toe.d : 0;
      const dMax = Math.max(dToe, crestWidth + FACE_SLOPE * (crest - zb));
      for (const sg of [1, -1]) {
        const ex = sg * nx, ey = sg * ny;
        let last = -1;
        for (let d = step; d <= dMax; d += step) {
          const j = grid.indexOf(px + ex * d, py + ey * d);
          if (j < 0) break;
          if (j === last || axis.has(j)) continue; // každá buňka paprsku jen jednou
          last = j;
          if (!(z[j] > zb + 0.01)) break; // terén už je pod profilem průlomu (i bez dat)
          const [cx, cy] = grid.center(j);
          const dc = (cx - px) * ex + (cy - py) * ey; // střed buňky ve směru paprsku
          const isWet = wet?.[j] > 0;
          if (!isWet && dc > dCrest && d > dToe) {
            // sklon v okně kolem středu buňky (zpětné okno by patu poznalo o okno později)
            const a = dc - win, b = dc + win;
            const drop = grid.sample(px + ex * a, py + ey * a) - grid.sample(px + ex * b, py + ey * b);
            if (!(drop >= TOE_SLOPE * (b - a))) break; // pata líce
          }
          const zc = profile(s0 + Math.max(0, Math.min(L, ((cx - ax) * (bx - ax) + (cy - ay) * (by - ay)) / L)));
          if (!(hit.get(j) <= zc)) hit.set(j, zc);
          const key = isWet ? 'wet' : 'dry';
          if (dc > reach[key]) reach[key] = dc;
        }
      }
    }
    s0 += L;
  }
  const cells = [], zEnd = [];
  for (const [j, zc] of hit) if (zc < z[j] - 1e-3) { cells.push(j); zEnd.push(zc); }
  return { cells, zEnd, reach };
}

/**
 * Okraj existující nádrže na hrubé síti 2D modelu. Buňky u vody, které jsou na ní pod hladinou,
 * ale na jemné síti nádrže zůstanou suché, by se zaplavily hned v první minutě a voda by
 * z nádrže odtékala i bez průlomu. Proto:
 * - Břeh (střed buňky je na jemné síti nad hladinou; hlavně kolem zarovnané hladiny DMR) má vodu
 *   od začátku, nejvýš `rings` buněk daleko. Hostivař: 53 tis. m³, jinak falešná kulminace
 *   876 m³/s v 1. minutě.
 * - Souš pod hladinou, kterou chrání hráz užší než buňka (boční hráz, hráze kolem rybníka), se
 *   nezaplaví: buňka hned u vody se zvedne na kótu, při které by ji voda na jemné síti zaplavila,
 *   nejvýš na korunu. Bezdrev: jinak přes 200 tis. m³ mimo průlom za 5 minut.
 * Postupuje se po hranách, takže přes osu hráze zvednutou na korunu se voda nedostane.
 * @param {import('./grid.js').Grid} grid síť 2D modelu; výšky hrází se upraví
 * @param {Float32Array} h počáteční hloubky; doplní se břeh
 * @param {object} o
 * @param {number} o.level hladina v nádrži
 * @param {number} o.crest kóta koruny
 * @param {{grid:import('./grid.js').Grid, levels:Float32Array}} o.reservoir jemná síť nádrže
 *   a kóty, při kterých se buňky zaplaví (NaN = zátopa k nim nedošla)
 * @param {number} [o.rings]
 * @returns {{wet:number, raised:number}} počet zaplavených buněk břehu a zvednutých buněk hrází
 */
export function settleShore(grid, h, { level, crest, reservoir, rings = 2 }) {
  const { width: W, height: H, data: z } = grid, { grid: rg, levels } = reservoir;
  // kóta hráze, která chrání suchou buňku j; 0 = nechrání ji nic, je to břeh
  const barrier = (j) => {
    const k = rg.indexOf(...grid.center(j));
    if (k < 0 || !(rg.data[k] < level)) return 0;
    return levels[k] > level ? Math.min(crest, levels[k]) : crest;
  };
  let front = [], wet = 0, raised = 0;
  for (let i = 0; i < h.length; i++) if (h[i] > 0) front.push(i);
  for (let ring = 0; front.length; ring++) {
    const next = [];
    for (const i of front) {
      const c = i % W, r = (i - c) / W;
      for (const j of [c > 0 ? i - 1 : -1, c < W - 1 ? i + 1 : -1, r > 0 ? i - W : -1, r < H - 1 ? i + W : -1]) {
        if (j < 0 || h[j] > 0 || !(z[j] < level - 0.01)) continue;
        const top = barrier(j);
        if (top) { z[j] = top; raised++; }
        else if (ring < rings) { h[j] = level - z[j]; next.push(j); wet++; }
      }
    }
    front = next;
  }
  return { wet, raised };
}

/**
 * @param {import('../data/demProvider.js').DemProvider} dem
 * @param {object} reservoir výsledek computeReservoir
 * @param {object} o
 * @param {number} o.level hladina v nádrži v okamžiku porušení [m n. m.]
 * @param {number} [o.res=10] rozlišení 2D modelu [m]
 * @param {number} [o.downstreamKm=12] dosah oblasti od hráze [km]
 * @param {'overtopping'|'piping'|'instant'} [o.mode='overtopping'] instant = betonová hráz
 * @param {number} [o.manning=0.045]
 * @param {number} [o.widthFactor] násobek šířky průlomu (scénáře nejistoty)
 * @param {number} [o.timeFactor] násobek doby vzniku průlomu
 * @param {number} [o.maxCells=6e6] nejvíc buněk zobrazené oblasti
 * @returns {Promise<object>} `solver` a jeho síť `grid`; `view` je její výřez po zvolený dosah
 *   {grid, cut, inside, rim, border}: cut(pole) vyřízne totéž z pole řešiče, inside(buňka) řekne,
 *   jestli do něj patří; rim a border jsou buňky podél meze a u státní hranice, kudy voda odtéká
 */
export async function setupDamBreak(dem, reservoir, o) {
  const level = o.level, hb = level - reservoir.zFoot;
  const rg = reservoir.grid;
  const [fx, fy] = reservoir.footXY;
  // obálka nádrže při hladině
  let bx0 = fx, by0 = fy, bx1 = fx, by1 = fy;
  for (const c of reservoir.order) {
    if (reservoir.levels[c] > level) break;
    const [x, y] = rg.center(c);
    if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y;
  }
  const { bbox, res } = modelArea([fx, fy], [bx0, by0, bx1, by1], o.downstreamKm ?? 12, o.res ?? 10, o.maxCells);
  o.onStatus?.(`${tr('DMR pro 2D model', 'DEM for the 2D model')}: ${res} m, ${num((bbox[2] - bbox[0]) / 1000, 1)} × ${num((bbox[3] - bbox[1]) / 1000, 1)} km`);
  const pad = Math.ceil(beyondLimit(hb) / res), m = pad * res; // násobek res: výřez leží na téže síti
  const grid = await dem.getGrid([bbox[0] - m, bbox[1] - m, bbox[2] + m, bbox[3] + m], res, (d, t) => o.onStatus?.(`${tr('stahuji DMR', 'downloading the DEM')} ${d}/${t}`));
  const z = grid.data;
  const N = grid.width * grid.height;

  // počáteční hloubky: buňky, jejichž střed leží v zátopě nádrže
  const h = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const [x, y] = grid.center(i);
    const j = rg.indexOf(x, y);
    if (j >= 0 && reservoir.levels[j] <= level) h[i] = Math.max(0, level - z[i]);
  }
  // těleso hráze
  const crest = reservoir.crestLevel;
  const { cells } = rasterizePolyline(grid, o.damLine);
  const zTerrain = Float32Array.from(cells, (c) => z[c]);
  const existing = !!reservoir.existing;
  // existující hráz: místa na ose se měří staničením od paty (průlom kolmo k ose)
  const st = existing ? stationing(o.damLine) : null;
  const sF = existing ? st.at(fx, fy) : 0;
  const sCell = existing ? cells.map((c) => st.at(...grid.center(c))) : null;
  let zValley = null;
  if (existing) {
    // U existující hráze je v DMR pod osou samo těleso hráze – původní údolí neznáme.
    // Odhad: dno u paty (zFoot) a lineárně ke koruně na koncích osy (zavázání do svahů).
    zValley = (s) => {
      const half = s < sF ? sF : st.length - sF;
      return reservoir.zFoot + (crest - reservoir.zFoot) * Math.min(1, Math.abs(s - sF) / (half || 1));
    };
    cells.forEach((c, k) => { zTerrain[k] = Math.min(zTerrain[k], zValley(sCell[k])); });
  }
  for (const c of cells) { z[c] = Math.max(z[c], crest); h[c] = 0; }
  const shore = existing ? settleShore(grid, h, { level, crest, reservoir }) : null;

  // parametry průlomu
  const Vw = atLevel(reservoir.curve, level).volume;
  const mode = o.mode ?? 'overtopping';
  let breach;
  if (mode === 'instant') {
    breach = { bottomWidth: Infinity, sideSlope: 1e-6, failureTime: 60, avgWidth: reservoir.dam.crestLength };
  } else {
    breach = froehlich2008({ volume: Vw, height: hb, mode });
  }
  // scénáře nejistoty: násobky šířky průlomu a doby jeho vzniku (Wahl 2004)
  if (o.widthFactor && isFinite(breach.bottomWidth)) {
    breach = { ...breach, bottomWidth: breach.bottomWidth * o.widthFactor, avgWidth: breach.avgWidth * o.widthFactor };
  }
  if (o.timeFactor) breach = { ...breach, failureTime: breach.failureTime * o.timeFactor };
  // dno průlomu ve vzdálenosti dist od paty: lichoběžník (dno bottomWidth, svahy 1:sideSlope)
  const zTrap = (dist) => reservoir.zFoot + Math.max(0, dist - breach.bottomWidth / 2) / breach.sideSlope;
  const zEnd = cells.map((c, k) => {
    let dist;
    if (existing) dist = Math.abs(sCell[k] - sF);
    else { const [x, y] = grid.center(c); dist = Math.hypot(x - fx, y - fy); }
    return Math.max(zTerrain[k], Math.min(crest, zTrap(dist)));
  });
  const bc = [], bz = [];
  cells.forEach((c, k) => { if (zEnd[k] < crest - 1e-3) { bc.push(c); bz.push(zEnd[k]); } });
  // existující hráz: lichoběžník průlomu prořezat celým tělesem, nejen osou
  let body = null;
  if (existing) {
    const { valley } = reservoir;
    body = damBodyCut(grid, {
      line: o.damLine, axis: new Set(cells), crest, wet: h,
      profile: (s) => Math.max(zValley(s), Math.min(crest, zTrap(Math.abs(s - sF)))),
      toe: valley && { s: sF, d: valley.d, half: Math.max(res / 2, Math.min(breach.bottomWidth / 2, hb)) },
    });
    for (let k = 0; k < body.cells.length; k++) { bc.push(body.cells[k]); bz.push(body.zEnd[k]); }
    // Osa průlomu od dna nádrže k patě: všechny buňky, kterými prochází, až na dno. Úzký průlom
    // šikmo k síti by jinak držel pohromadě jen v rozích buněk a voda teče jen přes hrany.
    if (valley) {
      const [tx, ty] = valley.xy, zb = reservoir.zFoot, at = new Map(bc.map((c, k) => [c, k]));
      const far = (CREST_WIDTH + FACE_SLOPE * (crest - zb)) / (Math.hypot(tx - fx, ty - fy) || 1);
      const wetSide = rasterizePolyline(grid, [[fx, fy], [fx - far * (tx - fx), fy - far * (ty - fy)]]).cells;
      const bed = wetSide.findIndex((c) => h[c] > 0 && z[c] <= zb + 0.01);
      for (const c of [...rasterizePolyline(grid, [[fx, fy], [tx, ty]]).cells, ...(bed < 0 ? wetSide : wetSide.slice(0, bed))]) {
        if (!(z[c] > zb + 1e-3)) continue;
        const k = at.get(c) ?? bc.length;
        at.set(c, k); bc[k] = c; bz[k] = zb;
      }
    }
  }

  const solver = new InertialSolver({ z, width: grid.width, height: grid.height, dx: res, h, manning: o.manning ?? 0.045, boundary: 'open' });
  solver.addBreach({ cells: Int32Array.from(bc), zEnd: Float32Array.from(bz), tf: breach.failureTime });
  const W = grid.width, w = W - 2 * pad, ht = grid.height - 2 * pad, i0 = pad * W + pad, rim = [];
  for (let k = 0; k < w; k++) rim.push(i0 + k, i0 + (ht - 1) * W + k);
  for (let k = 0; k < ht; k++) rim.push(i0 + k * W, i0 + k * W + w - 1);
  const inside = (i) => { const c = i % W - pad, r = (i - i % W) / W - pad; return c >= 0 && r >= 0 && c < w && r < ht; };
  const view = { grid: grid.crop(pad, pad, w, ht), cut: (a) => grid.cut(a, pad, pad, w, ht), inside, rim, border: solver.edges.border.filter(inside) };
  return {
    solver, grid, view, breach, Vw, hb,
    body: body && { cells: body.cells.length, reach: body.reach },
    shore,
    peakEstimates: peakOutflowEstimates(Vw, hb),
    initialVolume: solver.totalVolume(),
  };
}

/**
 * Voda, která opustila zobrazenou oblast: za mez dosahu a přes státní hranici, za kterou výšky
 * chybí. Nic ji nezadrží, jen se dál nesleduje.
 * @param {object} sb výsledek setupDamBreak
 * @param {Float32Array} [h] hloubky v zobrazené oblasti (jinak se vyříznou z řešiče)
 * @returns {{limit: ?{t:number, volume:number}, border: ?{t:number, volume:number}}}
 *   kdy vlna k mezi / ke hranici došla [s] a kolik vody za ně odteklo [m³]; null = nedošla
 */
export function departures({ solver, view, initialVolume }, h = view.cut(solver.h)) {
  const first = (cells) => { let t = Infinity; for (const i of cells) if (solver.arrival[i] < t) t = solver.arrival[i]; return t; };
  let sum = 0, over = 0;
  for (let i = 0; i < h.length; i++) sum += h[i];
  for (const [i, V] of solver.beyond) if (view.inside(i)) over += V;
  const past = Math.max(0, initialVolume - sum * view.grid.cellArea - over), tl = first(view.rim), tb = first(view.border);
  return { limit: tl < Infinity ? { t: tl, volume: past } : null, border: tb < Infinity ? { t: tb, volume: over } : null };
}
