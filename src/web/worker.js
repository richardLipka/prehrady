// Web Worker: těžké výpočty mimo hlavní vlákno (stahování DMR, zátopa, 2D model).
import { DemProvider } from '../data/demProvider.js';
import { computeReservoirAuto } from '../core/autoReservoir.js';
import { setupDamBreak, departures } from '../core/damBreak.js';
import { levelForVolume } from '../core/reservoir.js';
import { prepareExistingDam } from '../core/existingDam.js';
import { vectorProvider, loadDamData } from '../data/staticVector.js';
import { setLangCore, t as tr, fail } from '../core/i18n.js';

setLangCore('both'); // hlášení, varování i chyby nesou obě jazykové verze, rozhraní si vybere (i18n.js)

const dem = new DemProvider({ maxTilesInMemory: 64 });
let lastReservoir = null;
let sim = null; // běžící / pozastavená simulace protržení
let prep = 0; // pořadí příprav 2D modelu: nové spuštění i zrušení ukončí tu rozdělanou
// Číslo běhu (nová hráz = nový běh). Každá odpověď ho nese, hlavní vlákno zahodí zprávy
// starých běhů; probíhající výpočet starého běhu se při nejbližším hlášení stavu přeruší.
let run = 0;
const STALE = '__stale_run__';
const post = (msg, r = run) => postMessage({ ...msg, run: r });

function resVolume(s, g) {
  let v = 0;
  for (let i = 0; i < s.h.length; i++) if (s.initialWet[i]) v += s.h[i];
  return v * g.res * g.res;
}

/**
 * Smyčka 2D modelu. Počítá po dávkách ~100 ms a mezi nimi vrací řízení, aby se zpracovaly
 * zprávy stop / reset (dřív se kontrolovalo až po každém snímku, což při jemné síti
 * trvalo desítky sekund). Stav řešiče zůstává ve workeru, takže jde pokračovat.
 */
function runSim() {
  const S = sim;
  S.running = true; S.stop = null;
  S.done = (async () => {
    const { s, g, view } = S;
    let nextFrame = (Math.floor(s.t / S.frameEvery) + 1) * S.frameEvery;
    const frame = () => {
      const vRes = resVolume(s, g);
      // [čas, výtok z nádrže, hladina v nádrži]: hladina z čáry objemů – objem ve 2D síti
      // přepočtený na měřítko čáry (síť 2D modelu je hrubší než DMR nádrže)
      S.series.push([s.t, (S.lastV - vRes) / Math.max(1, s.t - S.lastT), S.curve ? levelForVolume(S.curve, vRes * S.vScale) : null]);
      S.lastV = vRes; S.lastT = s.t;
      const { h, u, v } = frameOf(s, view);
      postMessage({ type: 'frame', run: S.run, t: s.t, h, u, v, wallMs: S.wall, outflow: S.series, left: departures(S.sb, h) }, [h.buffer, u.buffer, v.buffer]);
    };
    while (s.t < S.tEnd - 1e-6 && !S.stop) {
      const w0 = performance.now();
      while (performance.now() - w0 < 100 && s.t < S.tEnd - 1e-6) {
        s.step(Math.min(10, nextFrame - s.t + 1e-6, S.tEnd - s.t + 1e-6));
        if (s.t >= nextFrame - 1e-6) { frame(); nextFrame += S.frameEvery; }
      }
      S.wall += performance.now() - w0;
      post({ type: 'progress', t: s.t, tEnd: S.tEnd, wallMs: S.wall }, S.run);
      await new Promise((r) => setTimeout(r, 0));
    }
    S.running = false;
    if (S.stop === 'reset') return;
    if (S.series.length === 0 || S.series[S.series.length - 1][0] < s.t - 1e-6) frame();
    post({
      type: S.stop === 'pause' ? 'dambreak-paused' : 'dambreak-done',
      t: s.t, initialWet: view.cut(s.initialWet), left: departures(S.sb), ...envelopes(s, view),
    }, S.run);
  })();
}

/**
 * Scénáře nejistoty: stejná 2D úloha s jinou šířkou a dobou vzniku průlomu a drsností.
 * Výsledkem každého scénáře jsou obálky (max. hloubka, čas zaplavení, rychlost) a výtok.
 */
let ens = null;
async function runEnsemble(m, my) {
  if (ens) ens.cancel = true;
  const E = (ens = { cancel: false });
  const tEnd = m.opt.hours * 3600, every = m.opt.frameEvery ?? 300, wanted = () => !E.cancel && my === run;
  for (let k = 0; k < m.scenarios.length; k++) {
    const sc = m.scenarios[k];
    const sb = await setupDamBreak(dem, lastReservoir, { ...m.opt, ...sc, onStatus: statusFor(wanted) });
    if (!wanted()) return;
    const s = sb.solver, g = sb.grid, { hmax, arrival, vmax, hvmax, tPeak } = s;
    let lastV = resVolume(s, g), lastT = 0, next = every;
    const series = [[0, 0]];
    const w0 = performance.now();
    while (s.t < tEnd - 1e-6) {
      const b0 = performance.now();
      while (performance.now() - b0 < 100 && s.t < tEnd - 1e-6) {
        s.step(Math.min(10, next - s.t + 1e-6, tEnd - s.t + 1e-6));
        if (s.t >= next - 1e-6) { const v = resVolume(s, g); series.push([s.t, (lastV - v) / Math.max(1, s.t - lastT)]); lastV = v; lastT = s.t; next += every; }
      }
      post({ type: 'ensemble-progress', k, n: m.scenarios.length, key: sc.key, t: s.t, tEnd, wallMs: performance.now() - w0 }, my);
      await new Promise((r) => setTimeout(r, 0));
      if (!wanted()) return;
    }
    post({ type: 'ensemble-result', k, n: m.scenarios.length, key: sc.key, breach: sb.breach, series, ...cutAll({ hmax, arrival, vmax, hvmax, tPeak }, sb.view) }, my);
  }
  if (ens === E) ens = null;
}

/** Pole řešiče oříznutá na oblast, která se ukazuje (kus údolí za mezí se jen počítá). */
const cutAll = (o, view) => Object.fromEntries(Object.entries(o).map(([k, a]) => [k, view.cut(a)]));
/** Snímek: hloubky a rychlosti v zobrazené oblasti. */
const frameOf = (s, view) => cutAll({ h: s.h, ...s.velocity() }, view);
/** Obálky pro mapy hloubky, zaplavení, rychlosti, ohrožení, kulminace a doby zaplavení. */
const envelopes = ({ hmax, arrival, vmax, vxAtMax, vyAtMax, hvmax, tPeak, wetTime }, view) =>
  cutAll({ hmax, arrival, vmax, vxAtMax, vyAtMax, hvmax, tPeak, wetTime }, view);

const status = (msg) => post({ type: 'status', msg });
/** Hlášení stavu z výpočtu – zároveň místo, kde se výpočet, který už nikdo nechce, přeruší. */
const statusFor = (wanted) => (msg) => { if (!wanted()) throw new Error(STALE); status(msg); };

function postReservoir(r, extra = {}, rr = run) {
  const g = r.grid;
  // kopie (structured clone) – worker si výsledek ponechá pro 2D model
  post({
    type: 'reservoir', ...extra,
    grid: { width: g.width, height: g.height, xmin: g.xmin, ymax: g.ymax, res: g.res, data: g.data },
    levels: r.levels, order: r.order, damLine: r.damLine,
    result: {
      zFoot: r.zFoot, zSeed: r.zSeed, valley: r.valley, crestLevel: r.crestLevel, maxLevel: r.maxLevel, side: r.side, sideMethod: r.sideTest?.method,
      spill: r.spill, edge: { level: r.edge.level }, curve: r.curve, footXY: r.footXY,
      dam: { ...r.dam, profile: r.dam.profile.map((p) => [p.s, p.z]) }, complete: r.complete, log: r.log, ms: r.ms,
    },
  }, rr);
}

async function stopSim() {
  if (sim?.running) { sim.stop = 'reset'; await sim.done; }
  sim = null;
}

onmessage = async (e) => {
  const m = e.data;
  if (m.run != null && m.run > run) run = m.run;
  const my = run, wanted = () => my === run;
  try {
    if (m.type === 'clear') {
      // nová hráz: zahodit simulaci, nádrž i syntetické dno předchozí
      if (ens) ens.cancel = true;
      await stopSim();
      lastReservoir = null;
      dem.patches = [];
    } else if (m.type === 'reservoir') {
      await stopSim();
      dem.patches = []; // navržená hráz: bez syntetického dna existující nádrže
      const r = await computeReservoirAuto(dem, m.damLine, { ...m.opt, onStatus: statusFor(wanted) });
      if (!wanted()) return;
      lastReservoir = r;
      postReservoir(r, {}, my);
    } else if (m.type === 'heights') {
      // zátopa za nejvyšší hrází, která se do osy vejde; nádrž pro 2D model zůstává
      const r = await computeReservoirAuto(dem, m.damLine, { ...m.opt, onStatus: statusFor(wanted) });
      if (!wanted()) return;
      const { curve, spill, complete, edge } = r;
      post({ type: 'heights', key: m.key, curve, prof: r.dam.profile, spill: spill?.level ?? null, edge: complete ? null : edge.level, res: r.grid.res }, my);
    } else if (m.type === 'existing') {
      await stopSim();
      dem.patches = [];
      // vektory ZABAGED předpřipravené (public/data/nadrze), jinak živý dotaz
      const data = m.dataBase ? await loadDamData(m.dataBase, m.nadrz.id) : null;
      const vector = vectorProvider(data);
      const { r } = await prepareExistingDam(dem, m.nadrz, { onStatus: statusFor(wanted), vector });
      if (vector.stats.live) console.info('live ZABAGED queries:', vector.stats.live, m.nadrz.nazev);
      if (!wanted()) return;
      lastReservoir = r;
      postReservoir(r, { existing: r.existing }, my);
    } else if (m.type === 'dambreak') {
      if (!lastReservoir) throw fail(() => tr('Nejprve spočítejte nádrž.', 'Compute the reservoir first.'));
      if (ens) ens.cancel = true;
      const turn = ++prep, last = () => wanted() && turn === prep;
      await stopSim();
      const sb = await setupDamBreak(dem, lastReservoir, { ...m.opt, onStatus: statusFor(last) });
      if (!last()) return;
      const g = sb.grid, s = sb.solver, view = sb.view, vg = view.grid;
      post({
        type: 'dambreak-init',
        grid: { width: vg.width, height: vg.height, xmin: vg.xmin, ymax: vg.ymax, res: vg.res },
        z: vg.data, opening: view.opening, // terén s celou hrází a buňky, které v průlomu klesnou – pro výšku hladiny
        breach: sb.breach, Vw: sb.Vw, hb: sb.hb, peakEstimates: sb.peakEstimates,
      }, my);
      const V0 = resVolume(s, g);
      sim = { s, g, sb, view, run: my, tEnd: m.opt.hours * 3600, frameEvery: m.opt.frameEvery ?? 300, series: [], lastV: V0, lastT: 0, wall: 0,
        curve: lastReservoir.curve, vScale: V0 > 0 ? sb.Vw / V0 : 1 };
      sim.series.push([0, 0, levelForVolume(sim.curve, sb.Vw)]);
      post({ type: 'frame', t: 0, ...frameOf(s, view), wallMs: 0, outflow: sim.series.slice() }, my); // výchozí stav pro přehrávání
      runSim();
    } else if (m.type === 'stop') {
      if (sim?.running) sim.stop = 'pause';
    } else if (m.type === 'resume') {
      if (sim && !sim.running) {
        if (ens) ens.cancel = true;
        sim.tEnd = m.hours * 3600;
        runSim();
      }
    } else if (m.type === 'ensemble') {
      if (!lastReservoir) throw fail(() => tr('Nejprve spočítejte nádrž.', 'Compute the reservoir first.'));
      await runEnsemble(m, my);
    } else if (m.type === 'reset') {
      prep++;
      if (ens) ens.cancel = true;
      await stopSim();
      post({ type: 'dambreak-reset' }, my);
    }
  } catch (err) {
    if (err?.message === STALE) return; // výpočet předchozí hráze přerušen
    post({ type: 'error', msg: err.message ?? String(err) }, my);
  }
};
