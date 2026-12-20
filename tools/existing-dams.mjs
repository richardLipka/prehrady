// Kontrola syntetického dna existujících nádrží (src/core/existingDam.js).
// Kalibruje se na objem při kótě zásobního prostoru; nezávisle se porovná
// zatopená plocha při té kótě a objem při kótě ovladatelného retenčního prostoru.
//
// Použití: node tools/existing-dams.mjs [název …]

import { readFile } from 'node:fs/promises';
import { DemProvider } from '../src/data/demProvider.js';
import { prepareExistingDam } from '../src/core/existingDam.js';
import { atLevel } from '../src/core/reservoir.js';
import { cachedFetchBytes } from './nodeFetch.mjs';

const names = process.argv.slice(2);
const nadrze = JSON.parse(await readFile(new URL('../public/data/nadrze.json', import.meta.url), 'utf-8'));
const dem = new DemProvider({ fetchBytes: cachedFetchBytes, maxTilesInMemory: 96 });
const list = names.length ? nadrze.filter((n) => names.some((q) => n.nazev.includes(q))) : nadrze.filter((n) => ['Hracholusky', 'Pastviny', 'Hamry', 'Les Království', 'Seč', 'Tatrovice', 'Husinec', 'Mšeno', 'Souš', 'Bedřichov', 'MORÁVKA'].some((q) => n.nazev.includes(q)));
const pct = (a, b) => (b ? `${((a - b) / b * 100).toFixed(1)} %` : 'n/a');

for (const n of list) {
  const t0 = Date.now();
  try {
    const { r } = await prepareExistingDam(dem, n);
    const e = r.existing;
    const ovl = n.kota_ovl > n.kota_zas + 0.3 && n.obj_celk > n.obj_stal + n.obj_zas ? { L: n.kota_ovl, V: n.obj_celk * 1e6 } : null;
    const vOvl = ovl && ovl.L <= r.maxLevel ? atLevel(r.curve, ovl.L).volume : null;
    console.log(`${n.nazev} (${n.tok}), ${n.typ_hraze}, hráz ${n.vyska_hraze} m – ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    console.log(`  hladina v DMR ${e.zs.toFixed(2)} | koruna ${e.crest.toFixed(2)} | dno u hráze ${e.bed.toFixed(1)} (Dd ${e.fit.Dd.toFixed(1)} m, b ${e.fit.b.toFixed(2)}) ${e.fit.note}`);
    console.log(`  V(${e.ref.level}) model ${(e.modelVolumeRef / 1e6).toFixed(3)} / ofic. ${(e.ref.volume / 1e6).toFixed(3)} mil. m³ (${pct(e.modelVolumeRef, e.ref.volume)}) [${e.ref.what}]`);
    if (e.modelAreaZas) console.log(`  A(${n.kota_zas}) model ${(e.modelAreaZas / 1e4).toFixed(1)} / ofic. ${n.pl_zas} ha (${pct(e.modelAreaZas / 1e4, n.pl_zas)})`);
    if (vOvl) console.log(`  V(${ovl.L}) model ${(vOvl / 1e6).toFixed(3)} / ofic. ${(ovl.V / 1e6).toFixed(3)} mil. m³ (${pct(vOvl, ovl.V)}) – nezávislá kontrola`);
    console.log(`  max. hladina bez přelivu ${r.maxLevel.toFixed(2)}${r.spill ? ` (přeliv ${r.spill.level.toFixed(2)})` : ''}; ${e.warnings.join(' ')}`);
  } catch (err) {
    console.log(`${n.nazev}: chyba – ${err.message}`);
  }
}
