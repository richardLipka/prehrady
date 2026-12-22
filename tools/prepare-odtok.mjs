// Průměrný odtok po úsecích říční sítě z Qa vodních útvarů ČHMÚ (1991–2020)
//   node tools/prepare-odtok.mjs   (po prepare_data.py povodi toky)
//
// Každý vodní útvar má Qa a plochu povodí v uzávěrovém profilu. Rozdíl proti útvarům nad ním dá
// odtok z jeho vlastního území (mezipovodí); ten dostanou všechny úseky, které v něm leží.
// Kde rozdíl nevychází jako přirozený odtok (odběry, převody vody, nejistota Qa), použije se odtok
// v obvyklých mezích a zbytek se přičte nebo odečte v uzávěrovém úseku.
//
// Výstup public/data/toky/odtok.bin: N (int32), specifický odtok úseku [0,01 l/s/km²] N × uint16,
//   počet bodových rozdílů (int32) a dvojice úsek (int32), rozdíl [m³/s] (float32).
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import proj4 from 'proj4';
import '../src/core/crs.js';
import { decodeNet } from '../src/core/riverNet.js';
import { pointInRings } from '../src/data/hydro.js';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root)), json = (p) => JSON.parse(read(p));
const QMIN = 0.8, QMAX = 45; // l/s/km²: meze přirozeného odtoku v ČR

proj4.defs('EPSG:32633', '+proj=utm +zone=33 +datum=WGS84 +units=m +no_defs');
const toUtm = proj4('EPSG:5514', 'EPSG:32633');
const basins = new Map(), tiles = new Map(), tile = json('public/data/povodi/index.json').tile;
for (const f of readdirSync(new URL('public/data/povodi/', root))) {
  if (f === 'index.json') continue;
  const list = json(`public/data/povodi/${f}`);
  tiles.set(f.slice(0, -5), list);
  for (const b of list) basins.set(b.chp, b);
}

// útvary a jejich mezipovodí
const nodes = new Map();
for (const v of json('data/raw/chmi/vodni_utvary_Qa_1991-2020_tekouci.json')) {
  if (v.QA > 0 && v.PLOCHA_POV > 0 && basins.has(v.CHP)) nodes.set(v.CHP, { Q: v.QA, A: v.PLOCHA_POV, dQ: v.QA, dA: v.PLOCHA_POV });
}
/** Uzávěr útvaru, do kterého povodí patří (první po proudu včetně sebe). */
function closing(chp) {
  for (let k = 0; chp && basins.has(chp) && k < 1e4; k++) { if (nodes.has(chp)) return chp; chp = basins.get(chp).d; }
  return null;
}
for (const [chp, v] of nodes) {
  const d = closing(basins.get(chp).d);
  if (d && d !== chp) { const n = nodes.get(d); n.dQ -= v.Q; n.dA -= v.A; }
}
for (const v of nodes.values()) {
  const q = v.dA > 1 ? 1000 * v.dQ / v.dA : NaN;
  v.q = q >= QMIN && q <= QMAX ? q : Math.min(QMAX, Math.max(QMIN, 1000 * v.Q / v.A));
  v.point = q === v.q ? 0 : v.dQ - v.q * Math.max(0, v.dA) / 1000;
}
const centre = (b) => [(b.bb[0] + b.bb[2]) / 2, (b.bb[1] + b.bb[3]) / 2];
const known = [];
for (const [chp, b] of basins) { const c = closing(chp); if (c) known.push([...centre(b), nodes.get(c).q]); b.q = c ? nodes.get(c).q : null; }
for (const b of basins.values()) {
  if (b.q != null) continue; // povodí odtékající za hranici: odtok nejbližšího známého
  const [x, y] = centre(b);
  let best = Infinity;
  for (const k of known) { const d = (k[0] - x) ** 2 + (k[1] - y) ** 2; if (d < best) { best = d; b.q = k[2]; } }
}

const bin = read('public/data/toky/sit.bin');
const net = decodeNet(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.length), json('public/data/toky/toky.json'));
const q = new Uint16Array(net.N), last = new Map();
const missing = [];
for (let i = 0; i < net.N; i++) {
  const [x, y] = toUtm.forward([net.mx[i], net.my[i]]);
  const f = tiles.get(`${Math.floor(x / tile)}_${Math.floor(y / tile)}`)
    ?.find((b) => x >= b.bb[0] && x <= b.bb[2] && y >= b.bb[1] && y <= b.bb[3] && b.g.some((p) => pointInRings(x, y, p)));
  if (!f) { missing.push(i); continue; }
  q[i] = Math.round(100 * basins.get(f.chp).q); // totéž povodí leží ve více dlaždicích, odtok nese jen záznam v basins
  if (nodes.get(f.chp)?.point && (last.get(f.chp) === undefined || net.upArea[i] > net.upArea[last.get(f.chp)])) last.set(f.chp, i);
}
for (const i of missing) { // mezery mezi zjednodušenými polygony: odtok úseku po proudu, jinak celostátní průměr
  let j = net.next[i], k = 0;
  while (j >= 0 && !q[j] && k++ < 50) j = net.next[j];
  q[i] = (j >= 0 && q[j]) || 600;
}
const pts = [...last].map(([chp, i]) => [i, nodes.get(chp).point]);
const head = Buffer.alloc(4), cnt = Buffer.alloc(4), tail = Buffer.alloc(8 * pts.length);
head.writeInt32LE(net.N); cnt.writeInt32LE(pts.length);
pts.forEach(([i, p], k) => { tail.writeInt32LE(i, 8 * k); tail.writeFloatLE(p, 8 * k + 4); });
writeFileSync(new URL('public/data/toky/odtok.bin', root), Buffer.concat([head, Buffer.from(q.buffer), cnt, tail]));
console.log(`útvarů ${nodes.size}, povodí ${basins.size}, úseků ${net.N} (mimo polygony ${missing.length}), bodových rozdílů ${pts.length}`);
