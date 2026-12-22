// Hydrologická data pro prohlížeč: předpřipravené soubory v public/data
// (viz tools/prepare_data.py). Nic z toho se nenačítá celé – povodí jsou v dlaždicích
// 20 × 20 km, denní průtoky po stanicích.
import proj4 from 'proj4';
import '../core/crs.js';
import { t as tr, fail } from '../core/i18n.js';

proj4.defs('EPSG:32633', '+proj=utm +zone=33 +datum=WGS84 +units=m +no_defs');
const toUtm = proj4('EPSG:5514', 'EPSG:32633');

let stationsP, povIndexP;
const povTiles = new Map();
const base = (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL) || '/';

let loader = async (url) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json();
};
/** Umožní jiný způsob načítání (např. ze souborů v Node). */
export function setDataLoader(fn) { loader = fn; }
const json = (url) => loader(url);

export function loadStations() {
  return (stationsP ??= json(`${base}data/stanice.json`));
}

let climateP;
/** Měsíční normály srážek a teplot stanic ČHMÚ (tools/prepare_klima.py). */
export function loadClimate() {
  return (climateP ??= json(`${base}data/klima.json`).catch((e) => { climateP = null; throw e; }));
}

/** Povodí 4. řádu plus (ČHMÚ) obsahující bod [x, y] v EPSG:5514. */
export async function watershedAt(x, y) {
  const idx = await (povIndexP ??= json(`${base}data/povodi/index.json`));
  const [ux, uy] = toUtm.forward([x, y]);
  const key = `${Math.floor(ux / idx.tile)}_${Math.floor(uy / idx.tile)}`;
  if (!idx.tiles.includes(key)) return null;
  let tile = povTiles.get(key);
  if (!tile) { tile = json(`${base}data/povodi/${key}.json`); povTiles.set(key, tile); }
  for (const f of await tile) {
    const [x0, y0, x1, y1] = f.bb;
    if (ux < x0 || ux > x1 || uy < y0 || uy > y1) continue;
    for (const poly of f.g) if (pointInRings(ux, uy, poly)) return f;
  }
  return null;
}

/**
 * Plocha povodí k profilu hráze: povodí nad dílčím povodím + část dílčího povodí.
 * Bez znalosti polohy uvnitř dílčího povodí se bere polovina (rozsah = min–max).
 */
export function siteArea(ws, fraction = 0.5) {
  if (!ws) return null;
  const up = ws.asum - ws.a;
  return { est: up + fraction * ws.a, min: up, max: ws.asum };
}

/**
 * Leží celé povodí toku uvnitř dílčího povodí ČHMÚ? Pak plocha z rozvodnic patří větší řece, do které
 * potok ústí, a platí plocha ze sítě toků. Hlavní tok dílčího povodí (třeba s povodím v zahraničí,
 * které síť DIBAVOD nezná) se pozná podle jména.
 * @param {{a:number,asum:number,tok?:string}} ws @param {number} total plocha ze sítě toků [km²] @param {string} name jméno toku
 */
export function isLocalStream(ws, total, name) {
  if (!ws || !(total > 0) || total > ws.a * 1.05) return false;
  return ws.asum <= ws.a * 1.01 || !name || (ws.tok ?? '').toLowerCase().trim() !== name.toLowerCase().trim();
}

let dailyIndexP;
/** Množina stanic s předpřipravenou denní řadou (public/data/prutoky/index.json), nebo null. */
export function dailyAvailable() {
  dailyIndexP ??= loader(`${base}data/prutoky/index.json`).then((ids) => new Set(ids)).catch(() => null);
  return dailyIndexP;
}

const DEV = typeof import.meta !== 'undefined' && !!import.meta.env?.DEV;

/**
 * Denní průtoky stanice. Předpřipravený soubor (tools/prepare_data.py daily) – ČHMÚ nemá
 * CORS, takže ze statického webu přímo stáhnout nejdou. Jen při vývoji (Vite dev server)
 * se chybějící stanice zkusí přes proxy /chmi.
 */
export async function loadDaily(stationId, y0 = 1991, y1 = 2020) {
  const idx = await dailyAvailable();
  if (!idx || idx.has(stationId)) {
    try { return await loader(`${base}data/prutoky/${stationId}.json`); } catch (e) { if (!DEV) throw e; }
  }
  if (!DEV) throw fail(() => tr('ČHMÚ pro tuto stanici nezveřejňuje denní průtoky – zvolte jinou analogovou stanici.', 'ČHMÚ does not publish daily flows for this station – choose another analogue station.'));
  const start = `${y0}-01-01`;
  const days = Math.round((Date.UTC(y1, 11, 31) - Date.UTC(y0, 0, 1)) / 864e5) + 1;
  const q = new Array(days).fill(null);
  let got = 0;
  await Promise.all(Array.from({ length: y1 - y0 + 1 }, async (_, k) => {
    try {
      const d = await loader(`/chmi/hydrology/historical/data/daily/H_${stationId}_DQ_${y0 + k}.json`);
      for (const ts of d.tsList ?? []) {
        if (ts.tsConID !== 'QD') continue;
        for (const [t, v] of ts.tsData.data.values) {
          const i = Math.round((Date.parse(t) - Date.UTC(y0, 0, 1)) / 864e5);
          if (i >= 0 && i < days) { q[i] = v; got++; }
        }
      }
    } catch { /* rok chybí */ }
  }));
  if (!got) throw fail(() => tr('ČHMÚ pro tuto stanici nemá denní průtoky.', 'ČHMÚ has no daily flows for this station.'));
  return { id: stationId, start, q };
}

export function pointInRings(x, y, rings) {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}
