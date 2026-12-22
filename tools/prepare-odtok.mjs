// Průměrný průtok říční sítě z Qa vodních útvarů a vodoměrných stanic ČHMÚ (1991–2020)
//   node tools/prepare-odtok.mjs             (po prepare_data.py stanice povodi toky)
//   node tools/prepare-odtok.mjs --overeni   nic nezapisuje: osminu stanic vždy vynechá a porovná s výsledkem sítě
//
// Uzávěry útvarů a stanice se umístí na úseky sítě DIBAVOD jako body se známým průtokem. Rozdíl proti
// nejbližším známým bodům výš po toku dá odtok z území mezi nimi; dostanou ho všechny úseky, které tam
// leží. Ve známém bodě pak platí známý průtok, ne součet přítoků (viz addRunoff v riverNet.js).
//
// Výstup public/data/toky/:
//   odtok.bin   N (int32), specifický odtok úseku [0,01 l/s/km²] N × uint16, počet známých bodů (int32)
//               a trojice úsek (int32), Qa [m³/s] (float32), plocha povodí [km²] (float32)
//   hlavni.json zjednodušené hlavní řeky pro přehlednou mapu: {"q": [m³/s…], "t": [index toku…], "c": [[x0,y0,dx1,dy1,…]…]}
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import proj4 from 'proj4';
import { toJtsk } from '../src/core/crs.js';
import { decodeNet, decodeCoords, addRunoff } from '../src/core/riverNet.js';
import { pointInRings } from '../src/data/hydro.js';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root)), json = (p) => JSON.parse(read(p));
const QMIN = 0.8, QMAX = 45; // l/s/km²: meze přirozeného odtoku v ČR
const MAIN_Q = 1, MAIN_TOL = 60; // řeky v přehledné mapě [m³/s] a jejich zjednodušení [m]
const clamp = (q) => Math.min(QMAX, Math.max(QMIN, q));

function loadNetwork() {
  const bin = read('public/data/toky/sit.bin');
  return decodeNet(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.length), json('public/data/toky/toky.json'));
}
function loadGeoms() {
  const g = new Map();
  for (const f of readdirSync(new URL('public/data/toky/', root))) if (/^-?\d+_-?\d+\.json$/.test(f)) { const t = json(`public/data/toky/${f}`); t.s.forEach((s, j) => g.set(s, decodeCoords(t.c[j]))); }
  return g;
}

/** Uzávěrové úseky vodních útvarů: úsek s největším povodím v uzávěrovém dílčím povodí ČHMÚ. */
function bodyNodes(net) {
  proj4.defs('EPSG:32633', '+proj=utm +zone=33 +datum=WGS84 +units=m +no_defs');
  const toUtm = proj4('EPSG:5514', 'EPSG:32633'), tile = json('public/data/povodi/index.json').tile;
  const want = new Map();
  for (const v of json('data/raw/chmi/vodni_utvary_Qa_1991-2020_tekouci.json')) if (v.QA > 0 && v.PLOCHA_POV > 0) want.set(v.CHP, v);
  const tiles = new Map();
  for (const f of readdirSync(new URL('public/data/povodi/', root))) if (f !== 'index.json') tiles.set(f.slice(0, -5), json(`public/data/povodi/${f}`).filter((b) => want.has(b.chp)));
  const last = new Map();
  for (let i = 0; i < net.N; i++) {
    const [x, y] = toUtm.forward([net.mx[i], net.my[i]]);
    const f = tiles.get(`${Math.floor(x / tile)}_${Math.floor(y / tile)}`)
      ?.find((b) => x >= b.bb[0] && x <= b.bb[2] && y >= b.bb[1] && y <= b.bb[3] && b.g.some((p) => pointInRings(x, y, p)));
    if (f && (last.get(f.chp) === undefined || net.upArea[i] > net.upArea[last.get(f.chp)])) last.set(f.chp, i);
  }
  // menší plocha v síti je v pořádku (povodí v zahraničí síť nezná), větší znamená jiný tok
  return [...last].map(([chp, seg]) => ({ seg, Q: want.get(chp).QA, A: want.get(chp).PLOCHA_POV })).filter((n) => net.upArea[n.seg] < 1.15 * n.A);
}

/** Úseky vodoměrných stanic: nejbližší koryto s odpovídající plochou povodí. */
function stationNodes(net, geoms, stations) {
  const B = 2000, grid = new Map(), key = (x, y) => `${Math.floor(x / B)}_${Math.floor(y / B)}`;
  for (let i = 0; i < net.N; i++) { const k = key(net.mx[i], net.my[i]); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(i); }
  const out = [];
  for (const s of stations) {
    if (!(s.qa > 0 && s.plocha > 0)) continue;
    const [x, y] = toJtsk(s.lon, s.lat);
    let seg = -1, best = 600;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const i of grid.get(key(x + a * B, y + b * B)) ?? []) {
      if (Math.abs(net.upArea[i] / s.plocha - 1) > 0.12) continue;
      for (const p of geoms.get(i) ?? []) { const d = Math.hypot(p[0] - x, p[1] - y); if (d < best) { best = d; seg = i; } }
    }
    if (seg >= 0) out.push({ seg, Q: s.qa, A: s.plocha, id: s.id });
  }
  return out;
}

/**
 * Známé body bez rozporů: vyřadí uzávěr umístěný na nesprávný úsek (povodí po proudu by se zmenšilo) a průtok,
 * kterému odporují oba blízcí sousedé na toku (jiné období měření, např. před odběrem z nádrže).
 */
function consistent(net, list) {
  const node = new Map(list.map((n) => [n.seg, n])), misfit = (n) => Math.abs(Math.log(net.upArea[n.seg] / n.A)), dropped = [];
  for (;;) {
    const up = new Map(), down = new Map(), bad = [];
    for (const n of node.values()) {
      let j = net.next[n.seg];
      while (j >= 0 && !node.has(j)) j = net.next[j];
      const d = node.get(j);
      if (!d) continue;
      down.set(n, d);
      if (!(up.get(d)?.A > n.A)) up.set(d, n);
      if (n.A > 1.05 * d.A) bad.push([0, misfit(n) > misfit(d) ? n : d]);
    }
    for (const n of node.values()) {
      const a = up.get(n), d = down.get(n);
      if (a && d && a.A > 0.85 * n.A && d.A < 1.18 * n.A && (n.Q > 1.25 * Math.max(a.Q, d.Q) || n.Q < 0.75 * Math.min(a.Q, d.Q))) bad.push([d.A / a.A, n]);
    }
    if (!bad.length) return { nodes: [...node.values()], dropped };
    const n = bad.reduce((m, b) => (b[0] < m[0] ? b : m))[1];
    node.delete(n.seg); dropped.push(n);
  }
}

/** Specifický odtok úseků z rozdílů mezi známými body → obsah odtok.bin. */
function runoffBuffer(net, bodies, stations) {
  const { nodes, dropped } = consistent(net, [...bodies, ...stations]); // na stejném úseku má stanice přednost
  const node = new Map(nodes.map((n) => [n.seg, { ...n, dQ: n.Q, dA: n.A }]));
  const below = new Int32Array(net.N).fill(-2); // první známý bod po proudu včetně úseku samého, −1 = žádný
  const find = (i) => {
    const path = [];
    while (i >= 0 && below[i] === -2 && !node.has(i)) { below[i] = -1; path.push(i); i = net.next[i]; }
    const r = i < 0 ? -1 : node.has(i) ? i : below[i];
    for (const p of path) below[p] = r;
    if (i >= 0) below[i] = r;
    return r;
  };
  for (let i = 0; i < net.N; i++) find(i);
  for (const n of node.values()) {
    const j = net.next[n.seg], d = j < 0 ? -1 : below[j];
    if (d >= 0 && d !== n.seg) { const m = node.get(d); m.dQ -= n.Q; m.dA -= n.A; }
  }
  for (const n of node.values()) n.q = clamp(1000 * (n.dA > Math.max(3, 0.03 * n.A) ? n.dQ / n.dA : n.Q / n.A));
  const all = [...node.values()], q = new Uint16Array(net.N);
  for (let i = 0; i < net.N; i++) {
    let n = node.get(below[i]);
    if (!n) { let bd = Infinity; for (const m of all) { const d = (net.mx[m.seg] - net.mx[i]) ** 2 + (net.my[m.seg] - net.my[i]) ** 2; if (d < bd) { bd = d; n = m; } } }
    q[i] = Math.round(100 * n.q);
  }
  const buf = Buffer.alloc(8 + 2 * net.N + 12 * all.length);
  buf.writeInt32LE(net.N); Buffer.from(q.buffer).copy(buf, 4); buf.writeInt32LE(all.length, 4 + 2 * net.N);
  all.forEach((n, k) => { const o = 8 + 2 * net.N + 12 * k; buf.writeInt32LE(n.seg, o); buf.writeFloatLE(n.Q, o + 4); buf.writeFloatLE(n.A, o + 8); });
  return { buf, dropped };
}
const arrayBuffer = (b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.length);

/** Zjednodušení čáry (Douglas–Peucker). */
function simplify(p, tol) {
  const keep = new Uint8Array(p.length); keep[0] = keep[p.length - 1] = 1;
  const st = [[0, p.length - 1]];
  while (st.length) {
    const [a, b] = st.pop(), [x, y] = p[a], dx = p[b][0] - x, dy = p[b][1] - y, L = Math.hypot(dx, dy);
    let m = -1, best = tol;
    for (let i = a + 1; i < b; i++) { const d = L ? Math.abs((p[i][0] - x) * dy - (p[i][1] - y) * dx) / L : Math.hypot(p[i][0] - x, p[i][1] - y); if (d > best) { best = d; m = i; } }
    if (m > 0) { keep[m] = 1; st.push([a, m], [m, b]); }
  }
  return p.filter((_, i) => keep[i]);
}
/** Hlavní řeky: navazující úseky téhož toku s průtokem od MAIN_Q spojené do čar. */
function mainRivers(net, geoms) {
  const big = (i) => i >= 0 && net.upQ[i] >= MAIN_Q, out = { q: [], t: [], c: [] };
  const joins = new Uint8Array(net.N); // do úseku přitéká týž tok
  for (let i = 0; i < net.N; i++) if (big(i) && big(net.next[i]) && net.tok[net.next[i]] === net.tok[i]) joins[net.next[i]] = 1;
  const used = new Uint8Array(net.N);
  const order = Array.from({ length: net.N }, (_, i) => i).filter(big).sort((a, b) => joins[a] - joins[b] || net.upQ[a] - net.upQ[b]);
  for (const s of order) {
    if (used[s]) continue;
    let pts = [], qs = [], prev = -1;
    const flush = () => {
      if (pts.length > 1) {
        const p = simplify(pts, MAIN_TOL).map((v) => v.map(Math.round));
        out.c.push(p.flatMap((v, i) => (i ? [v[0] - p[i - 1][0], v[1] - p[i - 1][1]] : v)));
        out.q.push(+Math.max(...qs).toPrecision(3)); out.t.push(net.tok[s]);
      }
      pts = pts.slice(-1); qs = [];
    };
    for (let i = s; big(i) && !used[i] && net.tok[i] === net.tok[s]; prev = i, i = net.next[i]) {
      used[i] = 1;
      let g = geoms.get(i);
      if (!g) continue;
      const end = pts.at(-1), n = net.next[i], after = !end && n >= 0 ? geoms.get(n) : null, d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (end ? d(end, g.at(-1)) < d(end, g[0]) : after && Math.min(d(g[0], after[0]), d(g[0], after.at(-1))) < Math.min(d(g.at(-1), after[0]), d(g.at(-1), after.at(-1)))) g = [...g].reverse();
      pts.push(...(end ? g.slice(1) : g)); qs.push(net.upQ[i]);
      if (qs.length >= 40 || net.upQ[i] > 1.3 * qs[0]) flush();
    }
    if (prev >= 0) flush();
  }
  return out;
}

const net = loadNetwork(), geoms = loadGeoms();
const bodies = bodyNodes(net), stations = stationNodes(net, geoms, json('public/data/stanice.json'));
if (process.argv.includes('--overeni')) {
  const err = [], K = 8;
  for (let k = 0; k < K; k++) {
    addRunoff(net, arrayBuffer(runoffBuffer(net, bodies, stations.filter((_, i) => i % K !== k)).buf));
    stations.forEach((s, i) => { if (i % K === k) err.push([s.A, Math.abs(net.upQ[s.seg] / net.upA[s.seg] * s.A / s.Q - 1)]); });
  }
  for (const [name, lo, hi] of [['všechny', 0, Infinity], ['do 50 km²', 0, 50], ['od 50 km²', 50, Infinity]]) {
    const e = err.filter(([a]) => a >= lo && a < hi).map((x) => x[1]).sort((a, b) => a - b), pct = (p) => `${(100 * e[Math.floor(p * e.length)]).toFixed(0)} %`;
    console.log(`${name}: ${e.length} stanic, odchylka Qa medián ${pct(0.5)}, 90 % stanic do ${pct(0.9)}`);
  }
} else {
  const { buf, dropped } = runoffBuffer(net, bodies, stations);
  writeFileSync(new URL('public/data/toky/odtok.bin', root), buf);
  const main = mainRivers(addRunoff(net, arrayBuffer(buf)), geoms), text = JSON.stringify(main);
  writeFileSync(new URL('public/data/toky/hlavni.json', root), text);
  for (const n of dropped) console.log(`vyřazeno: ${net.tokName[net.tok[n.seg]]}, ${n.id ?? 'uzávěr útvaru'}, ${n.Q} m³/s, ${n.A} km²`);
  console.log(`útvarů ${bodies.length}, stanic ${stations.length}, úseků ${net.N}; hlavních řek ${main.c.length} čar, ${(text.length / 1024).toFixed(0)} kB`);
}
