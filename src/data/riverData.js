// Načítání říční sítě DIBAVOD z public/data/toky (viz tools/prepare_data.py, prepare_toky).
// Topologie celé ČR (sit.bin ~6 MB, toky.json ~2,7 MB, odtok.bin ~0,5 MB) se načte jednou při první analýze;
// geometrie jen v dlaždicích 10 × 10 km, kde leží úseky řešeného povodí.
import { decodeNet, addRunoff, decodeCoords } from '../core/riverNet.js';

const base = (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL) || '/';
let netP, idxP, mainP;
const tiles = new Map();

let get = async (url, kind) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return kind === 'bin' ? r.arrayBuffer() : r.json();
};
/** Umožní jiný způsob načítání (např. ze souborů v Node). */
export function setRiverLoader(fn) { get = fn; }

export function loadNet() {
  return (netP ??= (async () => {
    const [buf, toky, runoff] = await Promise.all([get(`${base}data/toky/sit.bin`, 'bin'), get(`${base}data/toky/toky.json`), get(`${base}data/toky/odtok.bin`, 'bin')]);
    return addRunoff(decodeNet(buf, toky), runoff);
  })().catch((e) => { netP = null; throw e; }));
}

/** Hlavní řeky ČR pro přehlednou mapu: průtoky q, indexy toku t, čáry c [[x, y], …] a jména toků. */
export function loadMainRivers() {
  return (mainP ??= Promise.all([get(`${base}data/toky/hlavni.json`), get(`${base}data/toky/toky.json`)])
    .then(([m, toky]) => ({ ...m, c: m.c.map(decodeCoords), names: toky.n })).catch((e) => { mainP = null; throw e; }));
}

function tileIndex() { return (idxP ??= get(`${base}data/toky/index.json`)); }

async function tile(key) {
  let t = tiles.get(key);
  if (!t) { t = get(`${base}data/toky/${key}.json`); tiles.set(key, t); t.catch(() => tiles.delete(key)); }
  return t;
}

/** Geometrie úseků ležících (středem) v obálce [xmin,ymin,xmax,ymax]. */
export async function geomsInBBox(bbox) {
  const idx = await tileIndex(), T = idx.tile;
  const keys = [];
  for (let tx = Math.floor(bbox[0] / T); tx <= Math.floor(bbox[2] / T); tx++)
    for (let ty = Math.floor(bbox[1] / T); ty <= Math.floor(bbox[3] / T); ty++) keys.push(`${tx}_${ty}`);
  return collect(idx, keys, null);
}

/** Geometrie zadaných úseků (podle jejich středů se načtou jen potřebné dlaždice). */
export async function geomsOf(net, segs, onProgress) {
  const idx = await tileIndex(), T = idx.tile;
  const keys = new Set();
  for (const i of segs) keys.add(`${Math.floor(net.mx[i] / T)}_${Math.floor(net.my[i] / T)}`);
  const want = new Uint8Array(net.N);
  for (const i of segs) want[i] = 1;
  return collect(idx, [...keys], want, onProgress);
}

async function collect(idx, keys, want, onProgress) {
  const out = new Map();
  const have = new Set(idx.tiles);
  const list = keys.filter((k) => have.has(k));
  let done = 0;
  await Promise.all(list.map(async (k) => {
    const t = await tile(k);
    t.s.forEach((s, j) => { if (!want || want[s]) out.set(s, decodeCoords(t.c[j])); });
    onProgress?.(++done, list.length);
  }));
  return out;
}
