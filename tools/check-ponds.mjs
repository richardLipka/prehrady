// Kontrola nádrží, jejichž hráz ZABAGED nevede (osa odvozená z vodní plochy, damFromWater.js):
// výpočet z předpřipravených dat (public/data/nadrze), srovnání s A05 a počet živých dotazů.
// Použití: node tools/check-ponds.mjs [název …]
import { readFile } from 'node:fs/promises';
import { DemProvider } from '../src/data/demProvider.js';
import { prepareExistingDam, pickDamLine } from '../src/core/existingDam.js';
import { vectorProvider } from '../src/data/staticVector.js';
import { cachedFetchBytes } from './nodeFetch.mjs';

const root = new URL('../public/data/', import.meta.url);
const names = process.argv.slice(2);
const nadrze = JSON.parse(await readFile(new URL('nadrze.json', root), 'utf-8'));
const dem = new DemProvider({ fetchBytes: cachedFetchBytes, maxTilesInMemory: 96 });
const pct = (a, b) => (b ? (a - b) / b * 100 : NaN);
const rows = [];
for (const n of nadrze) {
  if (names.length && !names.some((q) => n.nazev.includes(q))) continue;
  const data = JSON.parse(await readFile(new URL(`nadrze/${n.id}.json`, root), 'utf-8'));
  if (!names.length && pickDamLine({ features: data.hraz.features }, n.x, n.y, n.nazev)) continue;
  const v = vectorProvider(data);
  const t0 = Date.now();
  try {
    const { r } = await prepareExistingDam(dem, n, { vector: v });
    const e = r.existing;
    const dV = pct(e.modelVolumeRef, e.ref.volume), dA = e.modelAreaZas && e.officialAreaZas ? pct(e.modelAreaZas, e.officialAreaZas) : NaN;
    rows.push({ n: n.nazev, ok: true, dV, dA, live: v.stats.live });
    console.log(`${n.nazev}: V ${dV.toFixed(1)} %, A ${isNaN(dA) ? '–' : dA.toFixed(1) + ' % (' + e.officialAreaSrc + ')'}, živě ${v.stats.live}, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  } catch (err) {
    rows.push({ n: n.nazev, ok: false, live: v.stats.live });
    console.log(`${n.nazev}: chyba – ${err.message}`);
  }
}
const ok = rows.filter((r) => r.ok), A = ok.filter((r) => !isNaN(r.dA)).map((r) => Math.abs(r.dA)).sort((a, b) => a - b);
console.log(`\nspočteno ${ok.length}/${rows.length}; |ΔA| medián ${A[Math.floor(A.length / 2)]?.toFixed(1)} %, do 20 %: ${A.filter((x) => x <= 20).length}/${A.length}; s živým dotazem ${rows.filter((r) => r.live).length}`);
