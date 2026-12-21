// Diagnostika: je hladina nádrže v DMR uvnitř vodní plochy ZABAGED plochá?
// Pro každou nádrž: percentily DMR v polygonu, rozptyl podle vzdálenosti od břehu
// a podle vzdálenosti od hráze. Použití: node tools/check-flat.mjs [res] [názvy…]
import { readFile } from 'node:fs/promises';
import { DemProvider } from '../src/data/demProvider.js';
import { queryLayer } from '../src/data/cuzkVector.js';
import { fillPolygon } from '../src/core/rasterize.js';
import { cachedFetchBytes } from './nodeFetch.mjs';

const res = Number(process.argv[2] ?? 5);
const names = process.argv.slice(3);
const nadrze = JSON.parse(await readFile(new URL('../public/data/nadrze.json', import.meta.url), 'utf-8'));
const dem = new DemProvider({ fetchBytes: cachedFetchBytes, maxTilesInMemory: 64 });
const ringArea = (r) => { let A = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) A += (r[j][0] + r[i][0]) * (r[j][1] - r[i][1]); return Math.abs(A / 2); };
const q = (a, p) => a[Math.min(a.length - 1, Math.floor(a.length * p))];
for (const nm of names) {
  const n = nadrze.find((x) => x.nazev.includes(nm));
  if (!n) { console.log(nm, 'nenalezena'); continue; }
  const wp = await queryLayer('vodniPlocha', [n.x - 600, n.y - 600, n.x + 600, n.y + 600]);
  let best = null;
  for (const f of wp.features) for (const rings of f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [f.geometry.coordinates]) {
    const A = ringArea(rings[0]); if (!best || A > best.A) best = { A, rings, props: f.properties };
  }
  if (!best) { console.log(nm, 'bez polygonu'); continue; }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of best.rings[0]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const g = await dem.getGrid([x0 - 20, y0 - 20, x1 + 20, y1 + 20], res);
  const inside = new Uint8Array(g.width * g.height); const cells = [];
  fillPolygon(g, best.rings, (i) => { inside[i] = 1; cells.push(i); });
  // vzdálenost od břehu (v buňkách) – BFS od buněk mimo polygon
  const W = g.width, H = g.height, dist = new Int32Array(W * H).fill(-1), qu = [];
  for (let i = 0; i < W * H; i++) if (!inside[i]) { dist[i] = 0; qu.push(i); }
  for (let k = 0; k < qu.length; k++) { const i = qu[k], c = i % W; for (const j of [c > 0 ? i - 1 : -1, c < W - 1 ? i + 1 : -1, i - W, i + W]) if (j >= 0 && j < W * H && dist[j] < 0) { dist[j] = dist[i] + 1; qu.push(j); } }
  const all = cells.map((i) => g.data[i]).filter(isFinite).sort((a, b) => a - b);
  const zm = q(all, 0.5);
  const byD = {};
  for (const i of cells) { const z = g.data[i]; if (!isFinite(z)) continue; const d = Math.min(dist[i], 6); (byD[d] ??= []).push(z - zm); }
  const nan = cells.length - all.length;
  console.log(`\n${n.nazev}  (A05 kóta zás. ${n.kota_zas}, plocha polygonu ${(best.A / 1e4).toFixed(1)} ha, ${cells.length} buněk, NaN ${nan})`);
  console.log(`  DMR v polygonu: p5 ${q(all, .05).toFixed(2)}  p25 ${q(all, .25).toFixed(2)}  med ${zm.toFixed(2)}  p75 ${q(all, .75).toFixed(2)}  p95 ${q(all, .95).toFixed(2)}  max ${all.at(-1).toFixed(2)}`);
  for (const d of Object.keys(byD).sort((a, b) => a - b)) {
    const a = byD[d].sort((x, y) => x - y);
    console.log(`  břeh ${d === '6' ? '≥6' : d} buň.: n ${String(a.length).padStart(6)}  p5 ${q(a, .05).toFixed(2).padStart(6)}  med ${q(a, .5).toFixed(2).padStart(6)}  p95 ${q(a, .95).toFixed(2).padStart(6)}  podíl |dz|>0.5: ${(a.filter((v) => Math.abs(v) > 0.5).length / a.length * 100).toFixed(0)} %`);
  }
  // podél nádrže: medián DMR po pásmech vzdálenosti od hráze (n.x, n.y), jen vnitřní buňky
  const bins = {};
  for (const i of cells) { if (dist[i] < 3 || !isFinite(g.data[i])) continue; const [x, y] = g.center(i); const b = Math.floor(Math.hypot(x - n.x, y - n.y) / 500); (bins[b] ??= []).push(g.data[i]); }
  console.log('  podél nádrže (po 500 m od hráze): ' + Object.keys(bins).sort((a, b) => a - b).map((b) => { const a = bins[b].sort((x, y) => x - y); return `${b * 0.5}km:${q(a, .5).toFixed(2)}±${((q(a, .9) - q(a, .1)) / 2).toFixed(2)}`; }).join('  '));
  // vnitřní buňky (≥3 od břehu) s velkou odchylkou: kde leží?
  const out = cells.filter((i) => dist[i] >= 3 && Math.abs(g.data[i] - zm) > 0.5);
  if (out.length) {
    const pts = out.slice(0, 2000).map((i) => g.center(i));
    const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length, cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    console.log(`  vnitřní odchylky >0,5 m: ${out.length} buněk, těžiště [${cx.toFixed(0)}, ${cy.toFixed(0)}], dz p5/p95 ${q(out.map((i) => g.data[i] - zm).sort((a, b) => a - b), .05).toFixed(2)} / ${q(out.map((i) => g.data[i] - zm).sort((a, b) => a - b), .95).toFixed(2)}`);
  }
}
