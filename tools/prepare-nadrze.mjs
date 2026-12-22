// Předpřipraví vektory ZABAGED pro existující nádrže (statický web bez živých dotazů):
//   public/data/nadrze/<id>.json = { id, hraz: {bbox, features}, vodniPlocha: {bbox, features} }
// - hraz: linie „Přehradní hráz, jez“ v okolí ±1500 m (stejný dotaz jako aplikace); když tam
//   žádná hráz není, i hráz se jménem nádrže do 5 km (bod A05 bývá daleko od hráze),
// - vodniPlocha: všechny vodní plochy v obálce samotné nádrže (polygon ZABAGED do 250 m od osy
//   hráze, největší; u nádrží bez hráze v ZABAGED polygon podle jména/polohy) zvětšené
//   o 1,5 km – pokryje i dotaz na zátopu do hladiny + 2 m.
// Když aplikace potřebuje obálku, kterou soubor nepokrývá, dotáže se živě (staticVector.js).
// Geometrie se zjednoduší (Douglas–Peucker 1 m) a zaokrouhlí na 0,1 m.
//
// S --doplnit se obálky existujících souborů rozšíří podle dotazů, které aplikace při výpočtu
// opravdu pokládá (vzdutí v přítoku, sousední plocha téže nádrže, hráz odvozená jinde), a u nádrží
// se dnem podle osy toku přibude vrstva vodniTok. Počítá zátopu, potřebuje tedy DMR; pouštět
// po --force a po dávce (batch-reservoirs.mjs), která tvar dna mění. S --doplnit --znovu se soubor
// sestaví od začátku jen z těchto dotazů (nejmenší data; když byla původní obálka zbytečně velká).
//
// Použití: node tools/prepare-nadrze.mjs [--force | --bez-hraze | --doplnit [--znovu]] [název nebo id …]

import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import { queryLayer } from '../src/data/cuzkVector.js';
import { pickDamLine, pickNamedDam, prepareExistingDam, NAMED_DAM_RADIUS } from '../src/core/existingDam.js';
import { pickWaterBody } from '../src/core/damFromWater.js';
import { bboxOfCoords, vectorProvider } from '../src/data/staticVector.js';
import { samplePolyline } from '../src/core/rasterize.js';

const args = process.argv.slice(2);
const force = args.includes('--force');
const onlyNoDam = args.includes('--bez-hraze'); // přegenerovat jen nádrže bez linie hráze v ZABAGED
const fill = args.includes('--doplnit'), anew = args.includes('--znovu'); // pokrytí podle dotazů aplikace
const names = args.filter((a) => !a.startsWith('--'));
const root = new URL('../public/data/', import.meta.url);
const outDir = new URL('nadrze/', root);
await mkdir(outDir, { recursive: true });
const nadrze = JSON.parse(await readFile(new URL('nadrze.json', root), 'utf-8'));
const list = names.length ? nadrze.filter((n) => names.some((q) => String(n.id) === q || n.nazev.includes(q))) : nadrze;

function dp(pts, tol) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const st = [[0, pts.length - 1]];
  while (st.length) {
    const [a, b] = st.pop();
    const [ax, ay] = pts[a], [bx, by] = pts[b];
    const L = Math.hypot(bx - ax, by - ay) || 1e-9;
    let dm = -1, im = -1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((bx - ax) * (ay - pts[i][1]) - (ax - pts[i][0]) * (by - ay)) / L;
      if (d > dm) { dm = d; im = i; }
    }
    if (dm > tol) { keep[im] = 1; st.push([a, im], [im, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
const r1 = (v) => Math.round(v * 10) / 10;
function simplify(coords, depth) {
  if (depth === 0) {
    const p = dp(coords, 1);
    return p.length >= 4 || coords.length < 4 ? p.map(([x, y]) => [r1(x), r1(y)]) : coords.map(([x, y]) => [r1(x), r1(y)]);
  }
  return coords.map((c) => simplify(c, depth - 1));
}
const DEPTH = { LineString: 0, MultiLineString: 1, Polygon: 1, MultiPolygon: 2 };
function slim(f) {
  const g = f.geometry; if (!g) return null;
  const coordinates = simplify(g.coordinates, DEPTH[g.type]);
  return { type: 'Feature', properties: f.properties, bbox: bboxOfCoords(coordinates).map(r1), geometry: { type: g.type, coordinates } };
}

/** Doplní do dat nádrže obálky a vrstvy, na které se aplikace musela ptát živě. */
async function fillCoverage(n, out, tvar) {
  const { DemProvider } = await import('../src/data/demProvider.js');
  const { cachedFetchBytes } = await import('./nodeFetch.mjs');
  const data = anew ? { id: n.id, nazev: n.nazev } : JSON.parse(await readFile(out, 'utf-8')), added = [];
  for (let k = 0; k < 4; k++) {
    const miss = new Map();
    const vector = vectorProvider(data, (layer, b, o) => {
      const m = miss.get(layer) ?? data[layer]?.bbox ?? b;
      miss.set(layer, [Math.min(m[0], b[0] - 200), Math.min(m[1], b[1] - 200), Math.max(m[2], b[2] + 200), Math.max(m[3], b[3] + 200)]);
      return queryLayer(layer, b, o);
    });
    await prepareExistingDam(new DemProvider({ fetchBytes: cachedFetchBytes, maxTilesInMemory: 96 }), { ...n, bathy: tvar[n.id] }, { vector });
    if (!miss.size) break;
    for (const [layer, b] of miss) {
      const fc = await queryLayer(layer, b, { maxFeatures: 100000 });
      data[layer] = { bbox: [Math.floor(b[0]), Math.floor(b[1]), Math.ceil(b[2]), Math.ceil(b[3])], features: fc.features.map(slim).filter(Boolean) };
      added.push(`${layer} ${((b[2] - b[0]) / 1000).toFixed(1)} × ${((b[3] - b[1]) / 1000).toFixed(1)} km`);
    }
  }
  if (!added.length) return 0;
  const txt = JSON.stringify(data);
  await writeFile(out, txt);
  console.log(`${n.nazev}: doplněno ${added.join(', ')}, ${(txt.length / 1e3).toFixed(0)} kB`);
  return txt.length;
}

let done = 0, bytes = 0;
const failed = [];
const tvar = fill ? JSON.parse(await readFile(new URL('nadrze-tvar.json', root), 'utf-8')) : null;
for (const n of list) {
  const out = new URL(`${n.id}.json`, outDir);
  if (fill) {
    try { bytes += await fillCoverage(n, out, tvar); done++; } catch (e) { failed.push(n.nazev); console.log(`${n.nazev}: chyba – ${e.message}`); }
    continue;
  }
  if (onlyNoDam) {
    try {
      const old = JSON.parse(await readFile(out, 'utf-8'));
      if (pickDamLine({ features: old.hraz.features }, n.x, n.y, n.nazev)) { done++; continue; }
    } catch { /* soubor chybí: zpracovat */ }
  } else if (!force) { try { await access(out); done++; continue; } catch { /* zpracovat */ } }
  try {
    let hb = [n.x - 1500, n.y - 1500, n.x + 1500, n.y + 1500];
    const hraz = await queryLayer('hraz', hb);
    let dam = pickDamLine(hraz, n.x, n.y, n.nazev);
    if (!dam) {
      // jako aplikace: hráz se jménem nádrže v širším okolí; uloží se jen ona (+ blízké linie)
      const R = NAMED_DAM_RADIUS, wide = await queryLayer('hraz', [n.x - R, n.y - R, n.x + R, n.y + R]);
      dam = pickNamedDam(wide, n.x, n.y, n.nazev);
      hb = [n.x - R, n.y - R, n.x + R, n.y + R];
      if (dam) hraz.features.push(...wide.features.filter((f) => f.geometry.coordinates.flat(Infinity).length && pickNamedDam({ features: [f] }, n.x, n.y, n.nazev)));
    }
    let cov = [n.x - 1500, n.y - 1500, n.x + 1500, n.y + 1500];
    if (dam) {
      const axis = dam.line, m = axis[Math.floor(axis.length / 2)];
      const near = [m[0] - 800, m[1] - 800, m[0] + 800, m[1] + 800];
      cov = [Math.min(cov[0], near[0]), Math.min(cov[1], near[1]), Math.max(cov[2], near[2]), Math.max(cov[3], near[3])];
      const wp = await queryLayer('vodniPlocha', near);
      const pts = samplePolyline(axis, 10);
      const dAxis = (ring) => { let d = Infinity; for (let i = 0; i < ring.length; i += Math.max(1, Math.floor(ring.length / 400))) for (const p of pts) d = Math.min(d, Math.hypot(p.x - ring[i][0], p.y - ring[i][1])); return d; };
      let bestA = 0, best = null;
      for (const f of wp.features) {
        const g = f.geometry; if (!g) continue;
        for (const rings of g.type === 'MultiPolygon' ? g.coordinates : g.type === 'Polygon' ? [g.coordinates] : []) {
          const ring = rings[0];
          let A = 0; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) A += (ring[j][0] + ring[i][0]) * (ring[j][1] - ring[i][1]);
          A = Math.abs(A / 2);
          if (A > bestA && dAxis(ring) <= 250) { bestA = A; best = rings; }
        }
      }
      if (best) {
        const b = bboxOfCoords(best);
        cov = [Math.min(cov[0], b[0] - 1500), Math.min(cov[1], b[1] - 1500), Math.max(cov[2], b[2] + 1500), Math.max(cov[3], b[3] + 1500)];
      }
    } else {
      // hráz v ZABAGED chybí: aplikace ji odvodí z vodní plochy (damFromWater.js) –
      // pokrýt celou vodní plochu nádrže + 1,5 km
      const wp = await queryLayer('vodniPlocha', hb);
      const rings = pickWaterBody(wp, n);
      if (rings) {
        const b = bboxOfCoords(rings);
        cov = [Math.min(cov[0], b[0] - 1500), Math.min(cov[1], b[1] - 1500), Math.max(cov[2], b[2] + 1500), Math.max(cov[3], b[3] + 1500)];
      }
    }
    const vp = await queryLayer('vodniPlocha', cov, { maxFeatures: 100000 });
    const data = {
      id: n.id, nazev: n.nazev,
      hraz: { bbox: hb, features: hraz.features.map(slim).filter(Boolean) },
      vodniPlocha: { bbox: cov.map(Math.round), features: vp.features.map(slim).filter(Boolean) },
    };
    const txt = JSON.stringify(data);
    await writeFile(out, txt);
    bytes += txt.length; done++;
    console.log(`${n.nazev}: hráz ${dam ? 'ano' : 'NE'}, vodních ploch ${vp.features.length}, obálka ${((cov[2] - cov[0]) / 1000).toFixed(1)} × ${((cov[3] - cov[1]) / 1000).toFixed(1)} km, ${(txt.length / 1e3).toFixed(0)} kB`);
  } catch (e) {
    failed.push(n.nazev);
    console.log(`${n.nazev}: chyba – ${e.message}`);
  }
}
console.log(`hotovo ${done}/${list.length}, nově ${(bytes / 1e6).toFixed(1)} MB${failed.length ? `, chyby: ${failed.join(', ')}` : ''}`);
