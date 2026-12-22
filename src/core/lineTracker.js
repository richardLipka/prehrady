// Přerušení dopravních cest vlnou: silnice (ZABAGED, I.–III. třída) a železnice.
// Linie se navzorkují po polovině buňky 2D sítě; úsek je nesjízdný, když hloubka překročí
// CUT_DEPTH (0,3 m – mez bezpečnosti pro vozidla, třída H1 podle AIDR 7-3). Pro každou linii
// se sleduje čas prvního přerušení, max. hloubka a délka zaplaveného úseku.
// Totéž ukáže i cesty pod trvalou hladinou nádrže (floodedLines), tam s ohledem na mosty.
import { t as tr } from './i18n.js';
import { roadType } from './codeLists.js';
export const CUT_DEPTH = 0.3;

const linesOf = (g) => (!g ? [] : g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : []);

export function createLineTracker(grid) {
  return { grid, items: [], seen: new Set() };
}

/**
 * Přidá linie (opakované z překrývajících se dlaždic se přeskočí).
 * @param {'silnice'|'zeleznice'} kind
 */
export function addLines(T, fc, kind, exclude = null) {
  const { grid } = T, step = grid.res / 2;
  let added = 0;
  for (const f of fc?.features ?? []) {
    const p = f.properties ?? {};
    for (const ln of linesOf(f.geometry)) {
      if (ln.length < 2) continue;
      const a = ln[0], b = ln[ln.length - 1];
      const id = `${kind}:${a[0].toFixed(1)},${a[1].toFixed(1)}:${b[0].toFixed(1)},${b[1].toFixed(1)}:${ln.length}`;
      if (T.seen.has(id)) continue;
      T.seen.add(id);
      const cells = [], pts = [], lens = [];
      for (let k = 1; k < ln.length; k++) {
        const [x0, y0] = ln[k - 1], [x1, y1] = ln[k];
        const L = Math.hypot(x1 - x0, y1 - y0), n = Math.max(1, Math.ceil(L / step));
        for (let m = 0; m < n; m++) {
          const t = (m + 0.5) / n, x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t;
          const i = grid.indexOf(x, y);
          cells.push(i >= 0 && !exclude?.[i] ? i : -1);
          pts.push([x, y]);
          lens.push(L / n);
        }
      }
      if (!cells.some((i) => i >= 0)) continue;
      T.items.push({ id, kind, label: (kind === 'silnice' ? p.silnice : p.jmeno) ?? null, typ: p.typsil_p ?? null, cells: Int32Array.from(cells), pts, lens, line: ln });
      added++;
    }
  }
  return added;
}

/** Název komunikace v jazyce rozhraní. */
export function lineName({ kind, label, typ }) {
  if (kind !== 'silnice') return label ? tr(`železnice ${label}`, `railway ${label}`) : tr('železniční trať', 'railway line');
  if (!label) return typ ? roadType(typ) : tr('silnice', 'road');
  return /^D\d/.test(label) ? tr(`dálnice ${label}`, `motorway ${label}`) : tr(`silnice ${label}`, `road ${label}`);
}

/**
 * Stav linií z polí po buňkách.
 * @param {Float32Array} hmax průběžná max. hloubka
 * @param {Float32Array} firstCut čas, kdy hloubka v buňce poprvé překročila CUT_DEPTH
 * @param {Float32Array} [h] hloubky v zobrazeném čase
 * @param {number} [t] zobrazený čas – co nastalo později, se nepočítá
 */
export function lineStates(T, hmax, firstCut, h = null, t = null) {
  const out = [];
  for (const it of T.items) {
    let first = Infinity, maxD = 0, len = 0, now = 0;
    for (let k = 0; k < it.cells.length; k++) {
      const i = it.cells[k];
      if (i < 0) continue;
      const fc = firstCut[i];
      if (fc === fc && (t == null || fc <= t + 1e-6)) {
        len += it.lens[k];
        if (fc < first) first = fc;
        if (hmax[i] > maxD) maxD = hmax[i];
      }
      if (h && h[i] > now) now = h[i];
    }
    if (!isFinite(first)) continue;
    out.push({ id: it.id, kind: it.kind, name: lineName(it), label: it.label, typ: it.typ, t: first, maxD, length: len, cutNow: h ? now > CUT_DEPTH : null, item: it });
  }
  return out.sort((a, b) => a.t - b.t);
}

/** Úseky linie s hloubkou nad CUT_DEPTH (pro kresbu v mapě): pole polylinií v S-JTSK. */
export function cutSegments(it, hmax, firstCut, t = null) {
  const segs = [];
  let cur = null;
  for (let k = 0; k < it.cells.length; k++) {
    const i = it.cells[k];
    const cut = i >= 0 && firstCut[i] === firstCut[i] && (t == null || firstCut[i] <= t + 1e-6);
    if (cut) { (cur ??= []).push(it.pts[k]); } else if (cur) { segs.push(cur); cur = null; }
  }
  if (cur) segs.push(cur);
  return segs.filter((s) => s.length > 0).map((s) => (s.length === 1 ? [s[0], s[0]] : s));
}

/** Jeden řádek na komunikaci (ZABAGED ji dělí na úseky); x, y = začátek prvního zaplaveného úseku. */
export function byRoad(states, start) {
  const out = new Map();
  for (const { item, ...r } of states) {
    const k = `${r.kind}:${r.name}`, a = out.get(k);
    if (!a) { const [x, y] = start(item) ?? item.pts[0]; out.set(k, { ...r, id: k, x, y }); }
    else { a.length += r.length; a.maxD = Math.max(a.maxD, r.maxD); a.cutNow = a.cutNow || r.cutNow; }
  }
  return [...out.values()];
}

/** Vzdálenost bodu od lomené čáry [m]. */
function distTo(line, x, y) {
  let best = Infinity;
  for (let k = 1; k < line.length; k++) {
    const [ax, ay] = line[k - 1], dx = line[k][0] - ax, dy = line[k][1] - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(x - ax - t * dx, y - ay - t * dy));
  }
  return best;
}

/** Kratší zaplavený úsek je v mezích přesnosti linií a DMR [m; počet buněk]. */
const MIN_FLOODED = [20, 2];
/**
 * Silnice a železnice pod hladinou nádrže. Mostovku DMR nezachytí; most zůstane nad vodou, když
 * terén u obou jeho konců leží nad hladinou. Tunel se nezaplaví.
 * @param {{silnice, zeleznice, most, tunel}} fc vrstvy ZABAGED (GeoJSON v S-JTSK)
 * @param {Float32Array} depth hloubka [m], NaN = sucho
 * @returns {{lines:object[], roads:object[]}} zaplavené linie s úseky `segs` a souhrn po komunikacích
 */
export function floodedLines(fc, grid, depth, level) {
  const T = createLineTracker(grid), above = (l) => [l[0], l.at(-1)].every(([x, y]) => grid.sample(x, y) > level);
  addLines(T, fc.silnice, 'silnice');
  addLines(T, fc.zeleznice, 'zeleznice');
  const dry = [
    ...(fc.most?.features ?? []).flatMap((f) => linesOf(f.geometry)).filter((l) => l.length > 1 && above(l)),
    ...(fc.tunel?.features ?? []).flatMap((f) => linesOf(f.geometry)),
  ].map((l) => ({ l, box: [0, 1].flatMap((k) => { const v = l.map((p) => p[k]); return [Math.min(...v) - 10, Math.max(...v) + 10]; }) }));
  for (const it of T.items) it.pts.forEach(([x, y], k) => {
    if (it.cells[k] >= 0 && dry.some(({ l, box: b }) => x > b[0] && x < b[1] && y > b[2] && y < b[3] && distTo(l, x, y) < 10)) it.cells[k] = -1;
  });
  const wet = Float32Array.from(depth, (d) => (d > 0 ? 0 : NaN)); // čas zaplavení nehraje roli
  const lines = lineStates(T, depth, wet).map((s) => ({ ...s, segs: cutSegments(s.item, depth, wet) }));
  const roads = byRoad(lines, (it) => cutSegments(it, depth, wet)[0]?.[0]).filter((r) => r.length >= Math.max(MIN_FLOODED[0], MIN_FLOODED[1] * grid.res)).sort((a, b) => b.length - a.length);
  const kept = new Set(roads.map((r) => r.id));
  return { lines: lines.filter((s) => kept.has(`${s.kind}:${s.name}`)), roads: roads.map(({ segs, t, cutNow, ...r }) => r) };
}
