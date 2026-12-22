// Mezipaměť dlaždic DMR na disku prohlížeče (Cache API) – komprimovaně a se stropem.
//
// Dřív se ukládala surová odpověď ImageServeru (Float32 + maska, 4,1 MB na dlaždici)
// bez mazání – úložiště rostlo bez omezení (1 GB po pár hodinách práce).
//
// Teď: výšky se zaokrouhlí na mm, zakódují jako rozdíly sousedů (gradientová predikce +
// zigzag varint, terén je hladký → většinou 1–2 bajty) a zkomprimují deflate
// (CompressionStream). Dlaždice pak má typicky ~1,3 MB místo 4,1 MB (s přesností na cm to bylo ~0,8 MB). Přesnost DMR je sice
// ~0,2 m a dřív se ukládaly cm, ale voda při snímkování se v DMR pozná podle rovinnosti na
// 1 cm (waterLevel.js) a zaokrouhlení na cm ji rozbilo: Rozkoš vyšla z mezipaměti s hladinou
// o 1,9 m výš než ze surových dat. Každý záznam nese v hlavičkách
// čas posledního použití a velikost; po zápisu se nejdéle nepoužité záznamy mažou,
// dokud součet nepřekročí strop. Hlavní vlákno i worker sdílejí jednu cache – mazání
// se serializuje přes Web Locks.
import { t as tr, fail } from '../core/i18n.js';

const CACHE = 'dem-v3';
const OLD_CACHES = ['dem-tiles-v1', 'dem-v2'];
export const CACHE_LIMIT = 300e6; // bajtů na disku
const TOUCH_AFTER = 864e5; // čas použití se přepisuje nejvýš jednou denně
const MAGIC = 0x444d5233; // 'DMR3'
const STEPS = 1000; // dílků na metr

// ---------------------------------------------------------------- kódování (čisté, testovatelné v Node)

/** Výška zaokrouhlená na přesnost mezipaměti (mm). */
export const roundHeight = (v) => Math.round(v * STEPS) / STEPS;

/** Predikce výšky z už známých sousedů (gradient: levý + horní − levý horní). */
function predict(q, i, w) {
  const c = i % w;
  if (i < w) return c ? q[i - 1] : 0;
  if (!c) return q[i - w];
  return q[i - 1] + q[i - w] - q[i - w - 1];
}
const NODATA_Z = 0xffffffff; // rezervovaný kód „bez dat“ (tak velký rozdíl nevzniká)

/**
 * Float32 výšky (NaN = bez dat) → bajty: hlavička [MAGIC, n, w] + varinty zigzag rozdílů
 * výšky v mm od gradientové predikce. Buňka bez dat dostane hodnotu predikce, aby
 * sousedé předpovídali hladce; kodér i dekodér to dělají shodně.
 */
export function encodeHeights(data, w) {
  const n = data.length;
  const out = new Uint8Array(12 + n * 5);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, MAGIC, true); dv.setUint32(4, n, true); dv.setUint32(8, w, true);
  let p = 12;
  const q = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const pr = predict(q, i, w), v = data[i];
    let z;
    if (Number.isNaN(v)) { q[i] = pr; z = NODATA_Z; }
    else { q[i] = Math.round(v * STEPS); const d = q[i] - pr; z = ((d << 1) ^ (d >> 31)) >>> 0; }
    while (z >= 0x80) { out[p++] = (z & 0x7f) | 0x80; z = Math.floor(z / 128); }
    out[p++] = z;
  }
  return out.subarray(0, p);
}

export function decodeHeights(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== MAGIC) throw fail(() => tr('neznámý formát dlaždice', 'unknown tile format'));
  const n = dv.getUint32(4, true), w = dv.getUint32(8, true);
  const q = new Int32Array(n);
  const out = new Float32Array(n);
  let p = 12;
  for (let i = 0; i < n; i++) {
    let z = 0, s = 1, b;
    do { b = bytes[p++]; z += (b & 0x7f) * s; s *= 128; } while (b & 0x80);
    const pr = predict(q, i, w);
    if (z === NODATA_Z) { q[i] = pr; out[i] = NaN; continue; }
    q[i] = pr + (z % 2 ? -(z + 1) / 2 : z / 2);
    out[i] = q[i] / STEPS;
  }
  return out;
}

async function pipe(bytes, stream) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}
export const compress = (bytes) => pipe(bytes, new CompressionStream('deflate-raw'));
export const decompress = (bytes) => pipe(bytes, new DecompressionStream('deflate-raw'));

// ---------------------------------------------------------------- Cache API

// Cache se otevírá při každém přístupu (levné): po vymazání z jiného vlákna by držený
// objekt ukazoval na odstraněnou cache a zápisy by se ztrácely.
let migrated = false;
function openCache() {
  if (!migrated) {
    migrated = true;
    for (const n of OLD_CACHES) caches.delete(n).catch(() => {}); // starý nekomprimovaný formát pryč
  }
  return caches.open(CACHE);
}

export const tileCacheAvailable = () =>
  typeof caches !== 'undefined' && typeof CompressionStream !== 'undefined';

function entry(bytes, w = '') {
  return new Response(bytes, { headers: { 'x-t': String(Date.now()), 'x-size': String(bytes.byteLength), 'content-type': 'application/octet-stream', 'x-w': String(w) } });
}

/**
 * Načte dlaždici z mezipaměti; když chybí, stáhne ji (download(url) → Float32Array),
 * uloží zkomprimovanou a případně uvolní místo.
 */
export async function cachedTile(url, w, download) {
  const cache = await openCache();
  const hit = await cache.match(url);
  if (hit) {
    try {
      const bytes = new Uint8Array(await hit.arrayBuffer());
      const data = decodeHeights(await decompress(bytes));
      if (Date.now() - Number(hit.headers.get('x-t') ?? 0) > TOUCH_AFTER) cache.put(url, entry(bytes, w)).catch(() => {});
      return data;
    } catch { await cache.delete(url); } // poškozený záznam: stáhnout znovu
  }
  const data = await download(url);
  try {
    const bytes = await compress(encodeHeights(data, w));
    await cache.put(url, entry(bytes, w));
    scheduleEvict();
  } catch (e) { console.warn(tr('DMR: dlaždici nelze uložit do mezipaměti', 'DEM: the tile cannot be cached'), e); }
  return data;
}

let evictTimer = null;
function scheduleEvict() {
  clearTimeout(evictTimer);
  evictTimer = setTimeout(() => evict().catch((e) => console.warn(tr('DMR: úklid mezipaměti selhal', 'DEM: cache clean-up failed'), e)), 2000);
}

/** Smaže nejdéle nepoužité dlaždice nad strop. Vrací {count, bytes} po úklidu. */
export async function evict(limit = CACHE_LIMIT) {
  const run = async () => {
    const cache = await openCache();
    const keys = await cache.keys();
    const items = [];
    for (const req of keys) {
      const r = await cache.match(req);
      if (!r) continue;
      items.push({ req, t: Number(r.headers.get('x-t') ?? 0), size: Number(r.headers.get('x-size') ?? 0) });
    }
    let total = items.reduce((s, it) => s + it.size, 0);
    items.sort((a, b) => a.t - b.t);
    for (const it of items) {
      if (total <= limit) break;
      await cache.delete(it.req);
      total -= it.size;
    }
    return { count: items.length, bytes: total };
  };
  return typeof navigator !== 'undefined' && navigator.locks ? navigator.locks.request('dem-evict', run) : run();
}

/** Velikost mezipaměti (pro informaci v UI). */
export async function cacheStats() {
  if (!tileCacheAvailable()) return null;
  const cache = await openCache();
  let bytes = 0, count = 0;
  for (const req of await cache.keys()) {
    const r = await cache.match(req);
    if (r) { bytes += Number(r.headers.get('x-size') ?? 0); count++; }
  }
  return { count, bytes, limit: CACHE_LIMIT };
}

export async function clearTileCache() {
  await caches.delete(CACHE);
}
