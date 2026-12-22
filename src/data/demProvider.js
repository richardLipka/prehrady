// Poskytovatel výškových dat: ČÚZK ImageServer (DMR 5G 2 m, DMR 4G 5 m) – služba
// exportImage vrací surová Float32 data (format=bsq) pro libovolnou obálku v EPSG:5514
// a má povolený CORS, takže funguje přímo z prohlížeče.
//
// Data se stahují po pevných dlaždicích (TILE × TILE pixelů) zarovnaných na mřížku
// EPSG:5514. Díky tomu se dlaždice dají cachovat (Cache API v prohlížeči, soubory v Node)
// a do paměti se načítá jen okolí řešené nádrže, nikdy celá ČR.

import { Grid } from '../core/grid.js';
import { t as tr, fail } from '../core/i18n.js';
import { cachedTile, tileCacheAvailable, roundHeight } from './tileCache.js';

export const TILE = 1000; // px na hranu dlaždice

const SERVICES = {
  dmr5g: 'https://ags.cuzk.gov.cz/arcgis2/rest/services/dmr5g/ImageServer/exportImage',
  dmr4g: 'https://ags.cuzk.gov.cz/arcgis2/rest/services/dmr4g/ImageServer/exportImage',
};

/** Pro zvolené rozlišení vybere zdroj: 2 m a méně DMR 5G, jinak DMR 4G (5 m, server převzorkuje). */
export function serviceFor(res) {
  return res < 5 ? 'dmr5g' : 'dmr4g';
}

export function tileUrl(service, res, tx, ty) {
  const S = TILE * res;
  const xmin = tx * S, ymin = ty * S;
  const p = new URLSearchParams({
    bbox: `${xmin},${ymin},${xmin + S},${ymin + S}`,
    bboxSR: '5514', imageSR: '5514',
    size: `${TILE},${TILE}`,
    format: 'bsq', pixelType: 'F32', noData: '-9999',
    interpolation: 'RSP_BilinearInterpolation',
    f: 'image',
  });
  return `${SERVICES[service]}?${p}`;
}

/**
 * Dekóduje odpověď bsq: TILE² × float32 (little-endian) + bitová maska platnosti (MSB first).
 * Výšky se zaokrouhlí stejně jako v mezipaměti dlaždic, aby tatáž nádrž vyšla při prvním
 * stažení, při dalších načteních i v nástrojích pro Node do posledního bitu stejně.
 */
export function decodeBsq(buf, n = TILE * TILE) {
  const dv = new DataView(buf);
  const out = new Float32Array(n);
  const hasMask = buf.byteLength >= n * 4 + Math.ceil(n / 8);
  for (let i = 0; i < n; i++) {
    let v = dv.getFloat32(i * 4, true);
    if (hasMask) {
      const bit = (dv.getUint8(n * 4 + (i >> 3)) >> (7 - (i & 7))) & 1;
      if (!bit) v = NaN;
    }
    if (v <= -9998) v = NaN;
    out[i] = roundHeight(v);
  }
  return out;
}

/**
 * Stažení s opakováním: veřejné služby ČÚZK občas vrátí 5xx / 429, spojení spadne nebo se
 * přenos přeruší uprostřed těla odpovědi (4 MB). Opakuje se celé stažení včetně čtení těla
 * s rostoucí prodlevou (0,5 s, 1,5 s, 4,5 s); chyby 4xx (kromě 429) se neopakují.
 * Každý pokus má časový limit, aby zaseknuté spojení nečekalo donekonečna.
 */
export async function fetchWithRetry(url, { tries = 4, delay = 500, timeout = 90000, fetchFn = fetch, read = (r) => r.arrayBuffer() } = {}) {
  let last;
  for (let k = 0; k < tries; k++) {
    if (k) await new Promise((r) => setTimeout(r, delay * 3 ** (k - 1)));
    let resp;
    try {
      const signal = typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(timeout) : undefined;
      resp = await fetchFn(url, signal ? { signal } : undefined);
    } catch (e) { last = fail(() => tr(`DMR: služba ČÚZK nedostupná (${e.message})`, `DEM: the ČÚZK service is unavailable (${e.message})`)); continue; }
    if (!resp.ok) {
      last = fail(() => tr(`DMR: služba ČÚZK vrátila ${resp.status}`, `DEM: the ČÚZK service returned ${resp.status}`));
      if (resp.status < 500 && resp.status !== 429) break;
      continue;
    }
    try { return await read(resp); } catch (e) { last = fail(() => tr(`DMR: přenos z ČÚZK přerušen (${e.message})`, `DEM: the transfer from ČÚZK was interrupted (${e.message})`)); }
  }
  throw last;
}

/** Stáhne surovou odpověď bsq (bez mezipaměti). */
export async function defaultFetchBytes(url) {
  return fetchWithRetry(url);
}

/**
 * Výchozí načtení dlaždice: v prohlížeči přes komprimovanou mezipaměť se stropem
 * (tileCache.js), jinde (Node bez Cache API) čisté stažení.
 */
export async function defaultLoadTile(url) {
  const download = async (u) => decodeBsq(await defaultFetchBytes(u));
  return tileCacheAvailable() ? cachedTile(url, TILE, download) : download(url);
}

export class DemProvider {
  /**
   * @param {object} [o]
   * @param {(url:string)=>Promise<ArrayBuffer>} [o.fetchBytes] vlastní stahovač surové odpovědi
   *   (Node nástroje se souborovou cache); bez něj se použije defaultLoadTile
   * @param {number} [o.concurrency]
   * @param {number} [o.maxTilesInMemory] LRU limit dekódovaných dlaždic (1 dlaždice = 4 MB)
   */
  constructor({ fetchBytes = null, concurrency = 4, maxTilesInMemory = 48 } = {}) {
    this.loadTile = fetchBytes ? async (url) => decodeBsq(await fetchBytes(url)) : defaultLoadTile;
    this.concurrency = concurrency;
    this.maxTiles = maxTilesInMemory;
    this.tiles = new Map(); // key -> Promise<Float32Array>
    /** Úpravy terénu aplikované na každou vrácenou mřížku – např. syntetické dno
     *  existující nádrže: {grid: Grid hloubek, zs: kóta hladiny v DMR} → z = min(z, zs − d);
     *  s `raise: true` obsahuje mřížka kóty a terén se zvedne: z = max(z, kóta). */
    this.patches = [];
  }

  _tile(res, tx, ty) {
    const service = serviceFor(res);
    const key = `${service}/${res}/${tx}/${ty}`;
    let p = this.tiles.get(key);
    if (p) { this.tiles.delete(key); this.tiles.set(key, p); return p; } // LRU touch
    p = this.loadTile(tileUrl(service, res, tx, ty));
    p.catch(() => this.tiles.delete(key));
    this.tiles.set(key, p);
    while (this.tiles.size > this.maxTiles) this.tiles.delete(this.tiles.keys().next().value);
    return p;
  }

  /**
   * Vrátí Grid pokrývající obálku [xmin,ymin,xmax,ymax] (EPSG:5514) v rozlišení res.
   * Obálka se zarovná na násobky res.
   * @param {(done:number,total:number)=>void} [onProgress]
   */
  async getGrid(bbox, res, onProgress) {
    let [xmin, ymin, xmax, ymax] = bbox;
    xmin = Math.floor(xmin / res) * res; ymin = Math.floor(ymin / res) * res;
    xmax = Math.ceil(xmax / res) * res; ymax = Math.ceil(ymax / res) * res;
    const width = Math.round((xmax - xmin) / res), height = Math.round((ymax - ymin) / res);
    const grid = new Grid({ width, height, xmin, ymax, res });
    const S = TILE * res;
    const tx0 = Math.floor(xmin / S), tx1 = Math.floor((xmax - 1e-6) / S);
    const ty0 = Math.floor(ymin / S), ty1 = Math.floor((ymax - 1e-6) / S);
    const jobs = [];
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) jobs.push([tx, ty]);
    let done = 0;
    const worker = async () => {
      while (jobs.length) {
        const [tx, ty] = jobs.shift();
        const data = await this._tile(res, tx, ty);
        blit(grid, data, tx * S, (ty + 1) * S, res);
        onProgress?.(++done, done + jobs.length);
      }
    };
    await Promise.all(Array.from({ length: this.concurrency }, worker));
    for (const p of this.patches) applyPatch(grid, p);
    return grid;
  }

  /**
   * Bilineárně navzorkuje výšky v bodech [{x,y}] přímo z dlaždic (bez skládání mřížky),
   * vhodné pro rychlý profil pod čárou. Vrací Float64Array (NaN = bez dat).
   */
  async sampleAt(pts, res) {
    const keys = new Map();
    const need = (i, j) => {
      const tx = Math.floor(i / TILE), ty = Math.floor(j / TILE);
      const k = `${tx}/${ty}`;
      if (!keys.has(k)) keys.set(k, [tx, ty]);
    };
    const idx = pts.map(({ x, y }) => {
      const fi = x / res - 0.5, fj = y / res - 0.5; // j počítá pixely odspodu
      const i0 = Math.floor(fi), j0 = Math.floor(fj);
      need(i0, j0); need(i0 + 1, j0); need(i0, j0 + 1); need(i0 + 1, j0 + 1);
      return [i0, j0, fi - i0, fj - j0];
    });
    const tiles = new Map();
    await Promise.all([...keys].map(async ([k, [tx, ty]]) => tiles.set(k, await this._tile(res, tx, ty))));
    const px = (i, j) => {
      const tx = Math.floor(i / TILE), ty = Math.floor(j / TILE);
      const t = tiles.get(`${tx}/${ty}`);
      const c = i - tx * TILE, r = TILE - 1 - (j - ty * TILE);
      return t[r * TILE + c];
    };
    const out = new Float64Array(pts.length);
    idx.forEach(([i, j, fx, fy], k) => {
      const a = px(i, j), b = px(i + 1, j), c = px(i, j + 1), d = px(i + 1, j + 1);
      out[k] = (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
    });
    return out;
  }
}

/**
 * Vyhloubí dno podle záplaty (hloubky pod hladinou zs), vzorkuje středy buněk.
 * set: buňky záplaty se nastaví přesně na zs − d (zarovnání vodní hladiny, i nahoru) a
 * buňky do jedné buňky mřížky od nich, které leží pod zs, se zvednou na zs: na hrubší
 * mřížce (Orlík 20 m) se jinak smíšené buňky břehu převzorkované z vody skenované při nižší
 * hladině tvářily jako přeliv. Břeh nad hladinou se nemění, plocha jezera se nezvětší.
 */
export function applyPatch(grid, { grid: pg, zs, raise, set }) {
  const [px0, py0, px1, py1] = pg.bbox;
  const pad = set ? grid.res : 0;
  const c0 = Math.max(0, Math.floor((px0 - pad - grid.xmin) / grid.res)), c1 = Math.min(grid.width - 1, Math.ceil((px1 + pad - grid.xmin) / grid.res));
  const r0 = Math.max(0, Math.floor((grid.ymax - py1 - pad) / grid.res)), r1 = Math.min(grid.height - 1, Math.ceil((grid.ymax - py0 + pad) / grid.res));
  const k = set ? Math.ceil(grid.res / pg.res) : 0;
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
    const x = grid.xmin + (c + 0.5) * grid.res, y = grid.ymax - (r + 0.5) * grid.res;
    const i = r * grid.width + c;
    const j = pg.indexOf(x, y);
    const d = j >= 0 ? pg.data[j] : 0;
    if (d > 0) {
      // raise: data = kóta, na kterou se terén zvedne (hráze pod rozlišením DMR)
      grid.data[i] = raise ? Math.max(grid.data[i], d) : set ? zs - d : Math.min(grid.data[i], zs - d);
    } else if (set && !(grid.data[i] >= zs)) {
      // okolí zarovnané vody (±1 buňka mřížky) pod hladinou → na hladinu
      const pc = Math.floor((x - pg.xmin) / pg.res), pr = Math.floor((pg.ymax - y) / pg.res);
      let near = false;
      for (let dr = -k; dr <= k && !near; dr++) for (let dc = -k; dc <= k; dc++) {
        const cc = pc + dc, rr = pr + dr;
        if (cc >= 0 && rr >= 0 && cc < pg.width && rr < pg.height && pg.data[rr * pg.width + cc] > 0) { near = true; break; }
      }
      if (near) grid.data[i] = zs;
    }
  }
}

/** Zkopíruje dlaždici (levý horní roh tileXmin, tileYmax) do mřížky. */
function blit(grid, tile, tileXmin, tileYmax, res) {
  const c0 = Math.round((tileXmin - grid.xmin) / res);
  const r0 = Math.round((grid.ymax - tileYmax) / res);
  const cs = Math.max(0, c0), ce = Math.min(grid.width, c0 + TILE);
  const rs = Math.max(0, r0), re = Math.min(grid.height, r0 + TILE);
  if (cs >= ce) return;
  for (let r = rs; r < re; r++) {
    const src = (r - r0) * TILE + (cs - c0);
    grid.data.set(tile.subarray(src, src + (ce - cs)), r * grid.width + cs);
  }
}
