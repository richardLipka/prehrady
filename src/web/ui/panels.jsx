// Panely postupu: 1 hráz → 2 nádrž → 3 dopady → 4 přítok a plnění → 5 protržení.
import { Fragment, useMemo, useState } from 'react';
import { useApp, store, LIMITS, validParam } from '../store.js';
import { engine, isStale, fmt, fmtDur, fmtKm } from '../engine.js';
import { strengthColor } from '../streams.js';
import { atLevel } from '../../core/reservoir.js';
import { HAZARD_CLASSES } from '../../core/hazard.js';
import { damType, roadType } from '../../core/codeLists.js';
import { lineName } from '../../core/lineTracker.js';
import { damBody, displacedWater } from '../../core/damBody.js';
import { streamName } from '../../core/riverNet.js';
import { lineChart, histogram, profileChart, sectionChart } from '../charts.js';
import { Chart, Field, Choice, Stats, Warn, Spinner, Impacts } from './common.jsx';
import { t as tr, say, plural } from '../../core/i18n.js';

const MNM = () => tr('m n. m.', 'm a.s.l.');
const MIL = () => tr('mil. m³', 'M m³');
const Kbd = ({ children }) => <kbd>{children}</kbd>;

// ================================================================ 1 · hráz
export function DamPanel() {
  const tab = useApp((s) => s.tab);
  return (
    <>
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'new'} className={tab === 'new' ? 'on' : ''} onClick={() => store.set({ tab: 'new' })}>{tr('Navrhnout novou hráz', 'Design a new dam')}</button>
        <button role="tab" aria-selected={tab === 'existing'} className={tab === 'existing' ? 'on' : ''} onClick={() => store.set({ tab: 'existing' })}>{tr('Existující nádrž', 'Existing reservoir')}</button>
      </div>
      {tab === 'new' ? <NewDam /> : <ExistingDam />}
    </>
  );
}

/** Typy nové hráze: [hodnota, název, popis, ikona] – řez, u klenby půdorys. */
const DAM_KINDS = () => [
  ['fill', tr('sypaný val', 'embankment'), tr('Hráz ze zeminy, nad 60 m výšky z kamene: vodě odolá svou tíhou, líce má proto velmi pozvolné', 'A dam of earth, or of rock when over 60 m high: its weight withstands the water, so the faces are very gentle'), <polygon points="1,13 12,3 16,3 27,13" />],
  ['gravity', tr('betonová zeď', 'concrete wall'), tr('Přímá tížná hráz: vodě odolá svou tíhou, u paty je široká 0,8 své výšky', 'A straight gravity dam: its weight withstands the water, the base is 0.8 of the height wide'), <polygon points="9,1 13,1 13,4 20,13 9,13" />],
  ['arch', tr('betonová klenba', 'concrete arch'), tr('Skořepina parabolicky vyklenutá proti vodě: tlak vody přenáší do svahů, proto stačí tenká; hodí se do úzkých údolí', 'A shell curved as a parabola against the water: it carries the water pressure into the slopes, so it can be thin; suits narrow valleys'), <path d="M1,12 Q14,-7 27,12 L23.5,13 Q14,-2 4.5,13 Z" />],
];
const kindName = (type) => DAM_KINDS().find(([k]) => k === type)[1];
/** Objem nebo hmotnost hráze zaokrouhleně, od milionu v milionech. */
const rounded = (v, unit) => (v >= 1e6 ? `${fmt(v / 1e6, 2)} ${tr('mil.', 'M')} ${unit}` : `${fmt(+v.toPrecision(3))} ${unit}`);
const width = (m) => fmt(m, m < 20 ? 1 : 0);
/** Rozměry tělesa nové hráze jako řádky tabulky. */
const bodyRows = (b) => [
  [tr('Tloušťka v koruně / u paty', 'Thickness at the crest / at the base'), `${width(b.section.crest)} / ${width(b.base)} m`],
  [tr('Objem hráze', 'Dam volume'), rounded(b.volume, 'm³')],
  [tr('Hmotnost hráze', 'Dam mass'), rounded(b.mass, 't')],
];
/** Předběžný návrh tělesa nad terénem v nakreslené ose. */
function DamBody() {
  const type = useApp((s) => s.params.damType);
  const fb = useApp((s) => s.params.freeboard);
  const p = useApp((s) => s.profile);
  const b = useMemo(() => (p?.an?.crestLevel ? damBody(type, p.prof, p.an.crestLevel, true) : null), [p, type]);
  if (!b) return null;
  return (
    <>
      <Chart deps={[b, fb]} draw={(el) => sectionChart(el, b, +fb)} />
      <Stats rows={bodyRows(b)} />
      {b.wide && <Warn level="info">{tr(`Údolí je na klenbu široké: rozpětí je ${fmt(b.span / b.height, 1)}násobek výšky, klenba se hodí nejvýš do pětinásobku. Vodu by tu držela hlavně vlastní tíha, vhodnější je přímá zeď.`, `The valley is wide for an arch: the span is ${fmt(b.span / b.height, 1)} times the height, an arch suits at most five times. Its own weight would have to hold most of the water here, a straight wall is a better choice.`)}</Warn>}
    </>
  );
}

function NewDam() {
  const drawing = useApp((s) => s.drawing);
  const nPts = useApp((s) => s.nPts);
  const computing = useApp((s) => s.computing);
  const breakRunning = useApp((s) => s.breakState === 'running');
  const hasRes = useApp((s) => !!s.res && !s.res.existing);
  return (
    <>
      {drawing ? (
        <div className="draw-help">
          <b>{tr('Kreslení osy hráze', 'Drawing the dam axis')}</b> – {tr('klikejte do mapy napříč údolím.', 'click on the map across the valley.')}
          <div className="keys"><Kbd>{tr('dvojklik', 'double-click')}</Kbd>/<Kbd>Enter</Kbd> {tr('dokončit', 'finish')} · <Kbd>Backspace</Kbd> {tr('zpět', 'undo')} · <Kbd>Esc</Kbd> {tr('zrušit', 'cancel')}</div>
          <div className="row">
            <button className="primary-sm" onClick={() => engine.finishDrawing()} disabled={nPts < 2}>{tr('Dokončit', 'Finish')} ({nPts} {plural(nPts, 'bod', 'body', 'bodů', 'point')})</button>
            <button className="ghost" onClick={engine.undoPoint} disabled={!nPts}>{tr('Zpět bod', 'Undo point')}</button>
            <button className="ghost" onClick={engine.cancelDrawing}>{tr('Zrušit', 'Cancel')}</button>
          </div>
        </div>
      ) : (
        <>
          <p className="hint">{nPts >= 2
            ? tr('Body osy jde v mapě přetáhnout. Konce hráze musí sahat do svahů nad úroveň koruny.', 'The axis points can be dragged on the map. The dam ends must reach into the slopes above the crest level.')
            : tr('Najděte v mapě údolí a nakreslete osu hráze. Konce hráze musí sahat do svahů nad úroveň koruny.', 'Find a valley on the map and draw the dam axis. The dam ends must reach into the slopes above the crest level.')}</p>
          <div className="row">
            <button onClick={engine.startDrawing}>{nPts >= 2 ? tr('Nakreslit znovu', 'Redraw') : tr('Nakreslit hráz', 'Draw a dam')}</button>
            {nPts > 0 && <button className="ghost" onClick={engine.clearDam}>{tr('Smazat', 'Delete')}</button>}
          </div>
        </>
      )}
      <Field k="damType" label={tr('Typ hráze', 'Dam type')} onChange={engine.damTypeChanged}
        options={DAM_KINDS().map(([k, name, tip, icon]) => [k, <><svg className="dam-icon" viewBox="0 0 28 14" aria-hidden="true">{icon}</svg>{name}</>, tip])} />
      <div className="grid2">
        <Field k="height" label={tr('Výška hráze nad patou [m]', 'Dam height above the toe [m]')} type="number" step="0.5" onChange={engine.paramsChanged} help={tr('Výška koruny nad nejnižším bodem terénu v ose', 'Crest height above the lowest terrain point on the axis')} />
        <Field k="freeboard" label={tr('Bezpečnostní převýšení [m]', 'Freeboard [m]')} type="number" step="0.1" onChange={engine.paramsChanged} help={tr('Rozdíl koruny a výchozí hladiny', 'Difference between the crest and the default water level')} />
        <Field k="res" label={tr('Rozlišení DMR', 'DEM resolution')} onChange={engine.paramsChanged} help={tr('Jemnější rozlišení je přesnější, ale výpočet trvá déle', 'A finer resolution is more accurate but takes longer')}
          options={[['2', '2 m', tr('DMR 5G – přesné, pomalejší', 'DMR 5G – accurate, slower')], ['5', '5 m', 'DMR 4G'], ['10', '10 m', tr('rychlý náhled', 'quick preview')]]} />
        <Field k="side" label={tr('Strana nádrže', 'Reservoir side')} help={tr('Automaticky podle směru toku DIBAVOD, jinak podle terénu', 'Automatically from the DIBAVOD flow direction, otherwise from the terrain')}
          options={[['auto', 'auto', tr('podle směru toku, jinak terénu', 'by flow direction, otherwise terrain')], ['1', tr('vlevo', 'left'), tr('vlevo od osy (ve směru kreslení)', 'left of the axis (in drawing direction)')], ['-1', tr('vpravo', 'right'), tr('vpravo od osy (ve směru kreslení)', 'right of the axis (in drawing direction)')]]} />
      </div>
      <Profile />
      <DamBody />
      <button className="primary" disabled={nPts < 2 || drawing || computing || breakRunning} onClick={engine.compute}>
        {computing ? <><Spinner /> {tr('Počítám zátopu…', 'Computing the flood…')}</> : hasRes ? tr('Přepočítat zátopu', 'Recompute the flood') : tr('Spočítat zátopu', 'Compute the flood')}
      </button>
      {nPts < 2 && !drawing && <p className="hint center">{tr('Nejprve nakreslete hráz (alespoň 2 body).', 'First draw a dam (at least 2 points).')}</p>}
    </>
  );
}

function Profile() {
  const p = useApp((s) => s.profile);
  const fb = useApp((s) => s.params.freeboard);
  if (!p) return null;
  if (p.error) return <Warn level="error">{say(p.error)}</Warn>;
  const { prof, an, fixed } = p;
  if (!an.segments.length) return null;
  return (
    <div className="profile">
      <div className="prof-sum">
        {tr('Pata', 'Toe')} <b>{fmt(an.zFoot, 1)}</b> · {tr('koruna', 'crest')} <b>{fmt(an.crestLevel, 1)}</b> {MNM()} · {tr('osa', 'axis')} {fmt(prof.at(-1).s)} m, {tr('v koruně', 'at crest')} {fmt(an.crestLength)} m
        {an.segments.length > 1 && <div className="hint">{an.segments.map((s, k) => `S${k + 1}: ${fmt(s.len)} m, max ${fmt(s.hmax, 1)} m`).join(' · ')}</div>}
      </div>
      <Chart deps={[p, fb]} draw={(el) => profileChart(el, prof, an, { sFixed: fixed, freeboard: +fb, onHover: (i) => engine.hoverProfile(i == null ? null : prof[i]) })} />
      {an.warnings.map((w, i) => <Warn key={i} level={w.level}>{w.text}</Warn>)}
    </div>
  );
}

function ExistingDam() {
  const list = useApp((s) => s.nadrze);
  const pending = useApp((s) => s.existingPending);
  const loaded = useApp((s) => s.res?.existing?.nazev);
  const [q, setQ] = useState('');
  const norm = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const hits = useMemo(() => {
    if (!list) return [];
    const n = norm(q.trim());
    return n ? list.filter((x) => norm(`${x.label} ${x.tok ?? ''}`).includes(n)) : list;
  }, [list, q]);
  return (
    <>
      <p className="hint">{tr('Osa hráze ze ZABAGED, kóty a objemy z DIBAVOD A05. Laserový DMR nevidí pod hladinu – dno se dopočte jako syntetická batymetrie kalibrovaná na oficiální objem.', 'Dam axis from ZABAGED, levels and volumes from DIBAVOD A05. The laser DEM cannot see below the water surface – the bed is computed as synthetic bathymetry calibrated to the official volume.')}</p>
      <input className="search" type="search" placeholder={list ? tr(`Hledat mezi ${list.length} nádržemi (název nebo tok)…`, `Search ${list.length} reservoirs (name or river)…`) : tr('Načítám seznam…', 'Loading the list…')} value={q} onChange={(e) => setQ(e.target.value)} disabled={!list} />
      <ul className="pick-list" aria-label={tr('Existující nádrže', 'Existing reservoirs')}>
        {list && !hits.length && <li className="hint">{tr('Nic nenalezeno.', 'Nothing found.')}</li>}
        {hits.slice(0, 200).map((n) => (
          <li key={n.id}>
            <button className={pending === n.id ? 'busy' : ''} onClick={() => engine.loadExisting(n)} disabled={!!pending}>
              <span className="pl-name">{n.label}{pending === n.id && <> <Spinner /></>}</span>
              <span className="pl-meta">{n.tok} · {fmt(n.volume, 1)} {MIL()}</span>
            </button>
          </li>
        ))}
      </ul>
      {loaded && <p className="hint">{tr('Načteno', 'Loaded')}: <b>{loaded}</b>. {tr('Pokračujte nádrží (2) nebo protržením (5).', 'Continue with the reservoir (2) or the dam break (5).')}</p>}
    </>
  );
}

// ================================================================ 2 · nádrž
/** Číselné pole hladiny: platná hodnota se použije hned, rozepsaná se nechá dopsat (Enter / opuštění pole). */
function LevelInput({ value, min, max, disabled }) {
  const [text, setText] = useState(null);
  const change = (e) => { const v = e.target.value; setText(v); if (v !== '' && +v >= min && +v <= max) engine.setLevel(+v); };
  const commit = () => { if (text) engine.setLevel(+text); setText(null); };
  return <input type="number" step="0.05" min={min.toFixed(2)} max={max.toFixed(2)} value={text ?? value.toFixed(2)} disabled={disabled} onChange={change} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit(); }} aria-label={tr('Hladina [m n. m.]', 'Level [m a.s.l.]')} />;
}
const SIDE = () => ({ spill: tr('z terénu (kam voda neodteče)', 'from terrain (where water cannot drain)'), 'terrain-tie': tr('z terénu (výše položená strana) – ověřte', 'from terrain (higher side) – please check') });
export function ReservoirPanel() {
  const r = useApp((s) => s.res);
  const level = useApp((s) => s.level);
  const warnings = useApp((s) => s.warnings);
  const sharpInfo = useApp((s) => s.sharpInfo);
  const fb = useApp((s) => s.params.freeboard);
  const locked = useApp((s) => s.breakState === 'running'); // vlna se počítá pro hladinu při spuštění
  if (!r) return null;
  const at = atLevel(r.curve, level);
  const e = r.existing, body = r.dam.body;
  const under = body?.type === 'fill' ? displacedWater(body.section, r.dam.profile, r.crestLevel, level) : 0;
  const presets = e
    ? [[tr('stálá', 'dead storage'), e.official.kota_stal], [tr('zásobní', 'conservation'), e.official.kota_zas], [tr('ovl. retence', 'flood control'), e.official.kota_ovl]]
    : [[tr('koruna − převýšení', 'crest − freeboard'), r.crestLevel - +fb], [tr('max. bez přelivu', 'max. without spill'), r.maxLevel]];
  // chyby (voda obtéká hráz, neúplná data) patří nahoru, poznámky ke zpracování dat až pod výsledky
  const errors = warnings.filter((w) => w.level === 'error'), notes = warnings.filter((w) => w.level !== 'error');
  return (
    <>
      {errors.map((w, i) => <Warn key={i} level="error">{say(w.text)}</Warn>)}
      {e && <p className="exist-head"><b>{e.nazev}</b> ({e.tok}) – {[damType(e.typ), `${tr('hráz', 'dam')} ${fmt(e.vyska, 1)} m`].filter(Boolean).join(', ')}</p>}
      <div className="level">
        <div className="level-head">
          <span>{tr('Hladina', 'Level')}</span>
          <LevelInput value={level} min={r.minLevel} max={r.maxLevel} disabled={locked} />
          <span>{MNM()}</span>
        </div>
        <input type="range" step="0.05" min={r.minLevel} max={r.maxLevel} value={level} disabled={locked} onChange={(ev) => engine.setLevel(+ev.target.value)} aria-label={tr('Hladina', 'Level')} />
        <div className="chips">
          {presets.filter(([, v]) => v != null && isFinite(v)).map(([t, v]) => (
            <button key={t} className="chip" disabled={locked} onClick={() => engine.setLevel(v)} title={`${fmt(v, 2)} ${MNM()}`}>{t}</button>
          ))}
        </div>
        {locked && <p className="hint">{tr('Během simulace protržení hladinu měnit nelze.', 'The level cannot be changed while the dam break is being simulated.')}</p>}
      </div>
      <Stats rows={[
        [tr('Objem nádrže', 'Reservoir volume'), `${fmt(at.volume / 1e6, 3)} ${MIL()}`],
        under > 0.005 * at.volume && [tr('z toho zabere návodní svah hráze', 'of which the upstream dam face takes up'), `${fmt(under / 1e6, 3)} ${MIL()} (${fmt(100 * under / at.volume, under < 0.1 * at.volume ? 1 : 0)} %)`],
        [tr('Zatopená plocha', 'Flooded area'), `${fmt(at.area / 1e4, 1)} ha`],
        [tr('Hloubka u hráze', 'Depth at the dam'), `${fmt(level - r.zFoot, 1)} m`],
        [e ? tr('Dno u hráze (syntetické)', 'Bed at the dam (synthetic)') : tr('Pata hráze (koryto)', 'Dam toe (channel)'), `${fmt(r.zFoot, 2)} ${MNM()}`],
        [tr('Koruna hráze', 'Dam crest'), `${fmt(r.crestLevel, 2)} ${MNM()}`],
        [tr('Max. hladina bez přelivu', 'Max. level without spill'), `${fmt(r.maxLevel, 2)} ${MNM()}`],
        [tr('Délka hráze v koruně', 'Dam crest length'), `${fmt(r.dam.crestLength)} m`],
        body && [tr('Typ hráze', 'Dam type'), kindName(body.type)],
        ...(body ? bodyRows(body) : []),
        !e && [tr('Strana nádrže', 'Reservoir side'), r.sideMethod === 'flow' ? tr(`proti proudu${r.flowName ? ` (${r.flowName})` : ''} – směr toku DIBAVOD`, `upstream${r.flowName ? ` (${r.flowName})` : ''} – DIBAVOD flow direction`) : SIDE()[r.sideMethod] ?? tr('zadaná ručně', 'set manually')],
      ]} />
      <Field k="sharp" type="checkbox" label={tr('Ostrý okraj podle DMR 5G (2 m) a břehová čára', 'Sharp edge from DMR 5G (2 m) and shoreline')} onChange={engine.setSharp} />
      {sharpInfo && <p className="hint">{tr('Okraj zpřesněn', 'Edge refined')} ({sharpInfo.dmr5g ? 'DMR 5G 2 m' : tr('subpixelové čáry', 'sub-pixel lines')}): {tr('plocha', 'area')} {fmt(sharpInfo.area / 1e4, 1)} ha.</p>}
      {notes.length > 0 && (
        <details className="sub-details notes">
          <summary>{tr('Poznámky k datům a výpočtu', 'Notes on the data and computation')} ({notes.length})</summary>
          {notes.map((w, i) => <Warn key={i} level={w.level}>{say(w.text)}</Warn>)}
        </details>
      )}
      {e && (
        <div className="exist-info">
          <Stats rows={[
            [e.scan?.empty ? tr('Hladina v DMR (sken, nádrž prázdná)', 'Water level in the DEM (scan, reservoir empty)') : e.scan?.drawdown ? tr('Hladina v DMR (sken, snížená)', 'Water level in the DEM (scan, drawn down)') : tr('Hladina v DMR (sken)', 'Water level in the DEM (scan)'), `${fmt(e.zs, 2)} ${MNM()}`],
            ...(e.scan?.drawdown && e.scan.shore != null ? [[tr('Břeh vodní plochy ZABAGED v DMR', 'ZABAGED water-body shore in the DEM'), `${fmt(e.scan.shore, 2)} ${MNM()} (${tr('obnažené dno', 'exposed bed')} ${fmt(e.scan.keptArea / 1e4, 1)} ha ${tr('= změřený terén', '= measured terrain')})`]] : []),
            [tr('Syntetické dno u hráze', 'Synthetic bed at the dam'), `${fmt(e.bed, 1)} ${MNM()} (${tr('hloubka', 'depth')} ${fmt(e.fit.Dd, 1)} m, b = ${fmt(e.fit.b, 2)})`],
          ]} />
          <ExistingCompare r={r} e={e} />
        </div>
      )}
      <h3>{tr('Čára zatopených ploch a objemů', 'Area–volume curve')}</h3>
      <Chart deps={[r, level]} draw={(el) => lineChart(el, {
        x: r.curve.h, xLabel: tr('hladina [m n. m.]', 'level [m a.s.l.]'), marker: level, xFmt: (v) => fmt(v),
        series: [
          { y: r.curve.area.map((a) => a / 1e4), color: '#2a9d8f', label: tr('plocha [ha]', 'area [ha]'), points: e && officialPoints(e).area },
          { y: r.curve.volume.map((v) => v / 1e6), color: '#1f63c6', label: tr('objem [mil. m³]', 'volume [M m³]'), axis: 'right', points: e && officialPoints(e).volume },
        ],
        pointsLabel: e ? tr('údaje A05 (DIBAVOD)', 'A05 data (DIBAVOD)') : null,
      })} />
      <div className="row">
        <button className="ghost" onClick={engine.exportCsv}>⬇ {tr('Čára H–A–V (CSV)', 'H–A–V curve (CSV)')}</button>
        <button className="ghost" onClick={engine.exportGeojson}>⬇ {tr('Zátopa (GeoJSON)', 'Flood extent (GeoJSON)')}</button>
      </div>
      {!e && <HeightChoice />}
    </>
  );
}

// ---- nová hráz: jak se s výškou mění nádrž a hráz
const TOP_WHY = (top) => ({
  tied: tr(`Vyšší hráz než ${fmt(top, 1)} m by v této ose nesahala do svahů.`, `A dam higher than ${fmt(top, 1)} m would not reach into the slopes on this axis.`),
  spill: tr(`Nad ${fmt(top, 1)} m by voda přetekla jinudy, mimo hráz.`, `Above ${fmt(top, 1)} m the water would spill elsewhere, around the dam.`),
  edge: tr(`Nad ${fmt(top, 1)} m by zátopa přesáhla výškový model.`, `Above ${fmt(top, 1)} m the flood would exceed the elevation model.`),
});
function HeightChoice() {
  const v = useApp((s) => s.heights);
  const r = useApp((s) => s.res);
  const fb = +useApp((s) => s.params.freeboard);
  const busy = useApp((s) => s.computing || s.breakState === 'running');
  const stale = useApp(isStale);
  const [picked, setPicked] = useState(null);
  const d = v?.data;
  const opts = useMemo(() => (d ? engine.heightOptions(d, fb) : []), [d, fb, r]);
  const now = useMemo(() => (d && r.height <= d.top + 0.05 ? engine.heightOption(d, r.height, fb) : null), [d, fb, r]);
  const top = opts.at(-1)?.h, from = opts[0]?.h;
  const h = Math.min(top, Math.max(from, picked ?? r.height));
  const sel = useMemo(() => (opts.length ? engine.heightOption(d, h, fb) : null), [opts, h]);
  const button = <button onClick={engine.compareHeights} disabled={busy || stale}>{v?.error ? tr('Zkusit znovu', 'Try again') : tr('Porovnat výšky hráze', 'Compare dam heights')}</button>;
  let body;
  if (!v) body = <><p className="hint">{tr('Ukáže, kolik vody a jakou stavbu by v téže ose znamenala nižší nebo vyšší hráz.', 'Shows how much water and how large a structure a lower or higher dam on the same axis would mean.')}</p>{button}</>;
  else if (v.loading) body = <p className="hint"><Spinner /> {tr('Počítám zátopu pro vyšší hráz…', 'Computing the flood for a higher dam…')}</p>;
  else if (v.error) body = <><Warn level="error">{say(v.error)}</Warn>{button}</>;
  else if (!sel || opts.length < 3) body = <p className="hint">{tr('V této ose není mezi čím vybírat: vyšší hráz už do údolí nevejde.', 'There is nothing to choose from on this axis: no higher dam fits the valley.')} {TOP_WHY(d.top)[d.why]}</p>;
  else {
    const best = opts.reduce((a, b) => (b.ratio > a.ratio ? b : a)), x = opts.map((o) => o.h);
    const same = Math.abs(h - r.height) < 0.05;
    const row = (label, get, unit) => [label, same || !now ? `${get(sel)} ${unit}` : <><span className="muted">{get(now)} → </span>{get(sel)} {unit}</>];
    const xLabel = tr('výška hráze [m]', 'dam height [m]');
    body = (
      <>
        <Chart deps={[opts, h]} draw={(el) => lineChart(el, { x, xLabel, marker: h, height: 165, series: [
          { y: opts.map((o) => o.volume / 1e6), color: '#1f63c6', label: tr('objem nádrže [mil. m³]', 'reservoir volume [M m³]') },
          { y: opts.map((o) => o.area / 1e4), color: '#2a9d8f', label: tr('zatopená plocha [ha]', 'flooded area [ha]'), axis: 'right' }] })} />
        <Chart deps={[opts, h]} draw={(el) => lineChart(el, { x, xLabel, marker: h, height: 165, series: [
          { y: opts.map((o) => o.dam / 1e3), color: '#7d5a3c', label: tr('objem hráze [tis. m³]', 'dam volume [thousand m³]') },
          { y: opts.map((o) => o.ratio), color: '#8e44ad', label: tr('voda na 1 m³ hráze [m³]', 'water per 1 m³ of dam [m³]'), axis: 'right' }] })} />
        <div className="level">
          <div className="level-head"><span>{tr('Výška hráze', 'Dam height')}</span><b>{fmt(h, 1)} m</b>{same && <span className="muted">{tr('(spočtená)', '(computed)')}</span>}</div>
          <input type="range" min={from} max={top} step="0.5" value={h} onChange={(ev) => setPicked(+ev.target.value)} aria-label={tr('Výška hráze k porovnání', 'Dam height to compare')} />
        </div>
        <Stats rows={[
          row(tr('Objem nádrže', 'Reservoir volume'), (o) => fmt(o.volume / 1e6, 2), MIL()),
          row(tr('Zatopená plocha', 'Flooded area'), (o) => fmt(o.area / 1e4, 1), 'ha'),
          row(tr('Objem hráze', 'Dam volume'), (o) => fmt(o.dam / 1e3, 1), tr('tis. m³', 'thousand m³')),
          row(tr('Voda na 1 m³ hráze', 'Water per 1 m³ of dam'), (o) => fmt(o.ratio, 1), 'm³'),
          row(tr('Délka hráze v koruně', 'Dam crest length'), (o) => fmt(o.crestLength), 'm'),
        ]} />
        {same ? <p className="hint">{tr('Posuvníkem vyberte jinou výšku a porovnejte ji se spočtenou.', 'Pick another height with the slider to compare it with the computed one.')}</p>
          : <button className="primary-sm" disabled={busy || stale} onClick={() => { setPicked(null); engine.applyHeight(Math.round(h * 10) / 10); }}>{tr(`Spočítat zátopu pro hráz ${fmt(h, 1)} m`, `Compute the flood for a ${fmt(h, 1)} m dam`)}</button>}
        <p className="hint">{best === opts.at(-1)
          ? tr('Vody na 1 m³ hráze přibývá v celém rozsahu, vyšší hráz tu tedy stavbu využije lépe.', 'Water per 1 m³ of dam grows over the whole range, so a higher dam uses the structure better here.')
          : best === opts[0]
            ? tr('Vody na 1 m³ hráze s výškou ubývá, každý další metr tu stojí víc stavby než předchozí.', 'Water per 1 m³ of dam falls with height, every further metre costs more structure than the previous one.')
            : tr(`Nejvíc vody na 1 m³ hráze vychází při výšce ${fmt(best.h, 1)} m.`, `The most water per 1 m³ of dam comes at a height of ${fmt(best.h, 1)} m.`)}
          {' '}{TOP_WHY(top)[d.why]} {tr(`Hladina je vždy ${fmt(fb, 1)} m pod korunou.`, `The level is always ${fmt(fb, 1)} m below the crest.`)}</p>
        {engine.canCompareHigher(d) && <button className="ghost" disabled={busy || stale} onClick={engine.compareHeights}>{tr('Porovnat i vyšší hráze', 'Compare higher dams too')}</button>}
      </>
    );
  }
  return <><h3>{tr('Volba výšky hráze', 'Choosing the dam height')}</h3>{body}</>;
}

// ---- existující nádrž: načtené údaje (DIBAVOD A05, ZABAGED) vs. vypočtené modelem
/** Oficiální body čáry H–A–V: kumulativní objemy a plochy při kótách prostorů. */
function officialLevels(e) {
  // body po fyzikálním výkladu A05 (src/core/a05.js): správný význam objemů, nespolehlivé označeny
  if (e.a05?.points) {
    const name = { stal: tr('stálé nadržení', 'dead storage'), zas: tr('zásobní prostor', 'conservation pool'), ovl: tr('ovl. retence', 'flood control') };
    return e.a05.points.map((p) => ({ k: name[p.key], L: p.level, V: p.volume != null ? p.volume / 1e6 : null, A: p.area != null ? p.area / 1e4 : null, badV: !p.volumeOk, badA: !p.areaOk }))
      .filter((q) => q.V != null || q.A != null);
  }
  const o = e.official;
  const vz = o.obj_stal != null && o.obj_zas != null ? o.obj_stal + o.obj_zas : null;
  return [
    { k: tr('stálé nadržení', 'dead storage'), L: o.kota_stal, V: o.obj_stal, A: o.pl_stal },
    { k: tr('zásobní prostor', 'conservation pool'), L: o.kota_zas, V: vz, A: o.pl_zas },
    { k: tr('ovl. retence', 'flood control'), L: o.kota_ovl, V: o.obj_celk, A: o.pl_ovl },
  ].filter((q) => q.L != null && (q.V != null || q.A != null));
}
function officialPoints(e) {
  const lv = officialLevels(e);
  return {
    area: lv.filter((q) => q.A).map((q) => [q.L, q.A, `${q.k}: ${fmt(q.A, 1)} ha ${tr('při', 'at')} ${fmt(q.L, 2)} ${MNM()} (A05)`]),
    volume: lv.filter((q) => q.V).map((q) => [q.L, q.V, `${q.k}: ${fmt(q.V, 3)} ${MIL()} ${tr('při', 'at')} ${fmt(q.L, 2)} ${MNM()} (A05)`]),
  };
}
function ExistingCompare({ r, e }) {
  const o = e.official;
  const inRange = (L) => L != null && L >= r.minLevel - 1e-6 && L <= r.maxLevel + 1e-6;
  const diff = (m, ofc) => {
    if (m == null || ofc == null || !ofc) return null;
    return (m - ofc) / ofc * 100;
  };
  const cls = (d) => (d == null ? '' : Math.abs(d) <= 5 ? 'ok' : Math.abs(d) <= 15 ? 'warn' : 'bad');
  const pctTxt = (d) => (d == null ? '' : `${d >= 0.05 ? '+' : ''}${fmt(d, 1)} %`);
  const calibrated = (q) => Math.abs(q.L - e.ref.level) < 0.01 && q.V != null && Math.abs(q.V * 1e6 - e.ref.volume) < 1;
  const rows = [];
  for (const q of officialLevels(e)) {
    const ok = inRange(q.L), m = ok ? atLevel(r.curve, q.L) : null;
    const note = !ok ? (q.L > r.maxLevel ? tr(`nad max. hladinou modelu ${fmt(r.maxLevel, 2)}`, `above the model max. level ${fmt(r.maxLevel, 2)}`) : tr('pod dnem modelu', 'below the model bed')) : null;
    if (q.V != null) {
      const mv = m ? m.volume / 1e6 : null, d = diff(mv, q.V);
      rows.push({ g: `${q.k} (${fmt(q.L, 2)} ${MNM()})`, k: tr('objem', 'volume'), a: `${fmt(q.V, 3)} ${MIL()}`, m: mv != null ? `${fmt(mv, 3)} ${MIL()}` : '–', d: q.badV ? null : d, note: q.badV ? tr('údaj A05 v rozporu s ostatními kótami a plochami – nehodnotí se', 'A05 value contradicts the other levels and areas – not evaluated') : note ?? (calibrated(q) ? tr('kalibrace dna', 'bed calibration') : null) });
    }
    if (q.A != null) {
      const ma = m ? m.area / 1e4 : null, d = diff(ma, q.A);
      rows.push({ g: q.V == null ? `${q.k} (${fmt(q.L, 2)} ${MNM()})` : null, k: tr('plocha', 'area'), a: `${fmt(q.A, 1)} ha`, m: ma != null ? `${fmt(ma, 1)} ha` : '–', d: q.badA ? null : d, note: q.badA ? tr('plocha A05 v rozporu s plochami při ostatních kótách', 'A05 area contradicts the areas at the other levels') : note });
    }
  }
  if (e.waterPolyArea) {
    // vodní plocha ZABAGED patří k hladině, při níž byla zmapována: u nádrže snímkované za
    // snížené hladiny k jejímu břehu v DMR, ne k vodě při skenování
    const dd = e.scan?.drawdown && e.scan.shore != null, L = dd ? e.scan.shore : e.zs;
    const m = inRange(L) ? atLevel(r.curve, L + 0.01).area / 1e4 : null;
    rows.push({
      g: dd ? tr(`břeh vodní plochy ZABAGED v DMR (${fmt(L, 2)} m n. m.)`, `ZABAGED water-body shore in the DEM (${fmt(L, 2)} m a.s.l.)`) : tr(`hladina při skenování (${fmt(L, 2)} m n. m.)`, `level at scanning (${fmt(L, 2)} m a.s.l.)`),
      k: tr('plocha – vodní plocha ZABAGED', 'area – ZABAGED water body'), a: `${fmt(e.waterPolyArea / 1e4, 1)} ha`, m: m != null ? `${fmt(m, 1)} ha` : '–', d: diff(m, e.waterPolyArea / 1e4),
      note: dd ? tr(`při skenování byla voda jen na ${fmt(e.scan.wetArea / 1e4, 1)} ha (${fmt(e.zs, 2)} m n. m.)`, `at scanning the water covered only ${fmt(e.scan.wetArea / 1e4, 1)} ha (${fmt(e.zs, 2)} m a.s.l.)`) : null,
    });
  }
  if (o.vyska_hraze) {
    const mh = r.crestLevel - r.zFoot;
    rows.push({ g: tr('hráz', 'dam'), k: tr('výška (koruna − dno u hráze)', 'height (crest − bed at the dam)'), a: `${fmt(o.vyska_hraze, 1)} m`, m: `${fmt(mh, 1)} m`, d: diff(mh, o.vyska_hraze), note: tr('koruna z DMR, dno odhad', 'crest from the DEM, bed estimated') });
  }
  if (o.delka_hraze) rows.push({ g: o.vyska_hraze ? null : tr('hráz', 'dam'), k: tr('délka v koruně', 'crest length'), a: `${fmt(o.delka_hraze)} m`, m: `${fmt(r.dam.crestLength)} m`, d: diff(r.dam.crestLength, o.delka_hraze), note: tr('osa ZABAGED', 'ZABAGED axis') });
  if (!e.a05 && o.kota_stal != null && o.kota_stal === o.kota_zas) rows[0] && (rows[0].note = `${rows[0].note ? `${rows[0].note}; ` : ''}${tr('kóta stálého nadržení v A05 je shodná se zásobní – údaj zřejmě chybný', 'the A05 dead-storage level equals the conservation level – probably an error')}`);
  if (o.kota_zas != null) rows.push({ g: tr('hladina', 'water level'), k: tr('kóta zás. prostoru vs. hladina v DMR', 'conservation level vs. DEM water level'), a: `${fmt(o.kota_zas, 2)} ${MNM()}`, m: `${fmt(e.zs, 2)} ${MNM()}`, d: null, note: `${e.zs >= o.kota_zas ? '+' : ''}${fmt(e.zs - o.kota_zas, 2)} m (${tr('stav při skenování', 'state at scanning')})` });
  return (
    <div className="compare">
      <h3>{tr('Načtené údaje a výpočet', 'Loaded data and model')}</h3>
      <table className="obj-table cmp-table">
        <thead><tr><th>{tr('veličina', 'quantity')}</th><th title="DIBAVOD A05 / ZABAGED">{tr('načteno', 'loaded')}</th><th>{tr('model', 'model')}</th><th>{tr('rozdíl', 'difference')}</th></tr></thead>
        <tbody>
          {rows.map((x, i) => (
            <Fragment key={i}>
              {x.g && <tr className="grp"><td colSpan={4}>{x.g}</td></tr>}
              <tr>
                <td>{x.k}{x.note && <div className="muted note">{x.note}</div>}</td>
                <td>{x.a}</td><td>{x.m}</td>
                <td className={cls(x.d)}>{pctTxt(x.d)}</td>
              </tr>
            </Fragment>
          ))}
        </tbody>
      </table>
      {e.a05?.notes?.length > 0 && <ul className="hint">{e.a05.notes.map((t, i) => <li key={i}>{tr('Údaje A05', 'A05 data')}: {say(t)}.</li>)}</ul>}
      {e.fit?.shape && <p className="hint">{tr('Tvar dna', 'Bed shape')}: {e.fit.shape === 'river' ? tr('nejhlubší místo řezu na ose toku ZABAGED', 'deepest point of the section on the ZABAGED stream axis') : tr('nejhlubší místo uprostřed vodní plochy', 'deepest point in the middle of the water body')}, {tr('podélný exponent', 'longitudinal exponent')} a = {fmt(e.fit.a, 2)}, {tr('příčný', 'transverse')} b = {fmt(e.fit.b, 2)}, {tr('hloubka u hráze', 'depth at the dam')} {fmt(e.fit.Dd, 1)} m{e.bathySource ? tr(' (parametry z dávkového zpracování)', ' (parameters from batch processing)') : ''}.</p>}
      <p className="hint">{tr(`Objem „${say(e.ref.what)}“ slouží ke kalibraci syntetického dna (shoda je vynucená); ostatní řádky jsou nezávislá kontrola. Plochy a objemy nad hladinou při skenování počítá model přímo z DMR, pod ní z odhadnutého dna. Body A05 jsou vyznačeny i v grafu čáry H–A–V.`, `The volume “${say(e.ref.what)}” is used to calibrate the synthetic bed (the match is enforced); the other rows are an independent check. Areas and volumes above the level at scanning come directly from the DEM, below it from the estimated bed. The A05 points are also marked in the H–A–V chart.`)}</p>
    </div>
  );
}

// ================================================================ 3 · dopady
export function ImpactsPanel() {
  const v = useApp((s) => s.impacts);
  const level = useApp((s) => s.level);
  const old = v?.data && Math.abs(v.data.level - level) > 0.005;
  return (
    <>
      <p className="hint">{tr('Budovy, silnice, železnice a obce, které při zvolené hladině leží v zátopě.', 'Buildings, roads, railways and municipalities within the flooded area at the chosen level.')}</p>
      {old && <Warn>{tr(`Výsledek platí pro hladinu ${fmt(v.data.level, 2)} m n. m., teď je zvolená ${fmt(level, 2)}.`, `The result is for a level of ${fmt(v.data.level, 2)} m a.s.l., the chosen one is now ${fmt(level, 2)}.`)} <button className="ghost" onClick={engine.impacts}>{tr('Přepočítat', 'Recompute')}</button></Warn>}
      <Impacts v={v} label={tr('Zjistit, co se zaplaví', 'Find what gets flooded')} onRun={engine.impacts} onRoad={engine.focusObject} />
    </>
  );
}

// ================================================================ 4 · přítok a plnění
/** Verdikt průměrné bilance a z čeho se skládá. */
function WaterBalance({ b }) {
  const ls = (q, sign) => `${sign}${fmt(q * 1000, q < 0.01 ? 1 : 0)} l/s`;
  const enough = b.maxArea === Infinity ? null : b.maxArea / b.fullArea;
  return (
    <>
      {b.fills ? <Warn level="info">{tr('V průměrných letech se nádrž naplní za', 'In average years the reservoir fills in')} <b>≈ {fmt(b.days)} {tr('dní', 'days')}</b>{b.days > 730 && <> ({fmt(b.days / 365.25, 1)} {tr('roku', 'years')})</>}. {enough != null && enough < 100 && tr(`Přítok by udržel ${fmt(enough, 1)}× větší hladinu.`, `The inflow could sustain a water surface ${fmt(enough, 1)}× larger.`)}</Warn>
        : <Warn>{b.level == null
          ? tr('Nádrž se v průměru nezačne plnit: přítok nestačí na odtok MZP a ztráty z hladiny.', 'On average the reservoir does not start filling: the inflow does not cover the residual flow and the surface losses.')
          : <>{tr('Na zvolenou hladinu se nádrž v průměru nenaplní. Ustálí se kolem', 'On average the reservoir does not reach the chosen level. It settles at about')} <b>{fmt(b.level, 1)} {tr('m n. m.', 'm a.s.l.')}</b> ({fmt(b.area / 1e4, 1)} ha, {fmt(b.volume / 1e6, 2)} {tr('mil. m³', 'million m³')}).</>}</Warn>}
      <Stats rows={[
        [tr('Přítok po odečtení MZP', 'Inflow after the residual flow'), ls(b.supply, '')],
        [tr(`Déšť na plnou hladinu (${fmt(b.fullArea / 1e4, 1)} ha)`, `Rain on the full surface (${fmt(b.fullArea / 1e4, 1)} ha)`), ls(b.rain, '+ ')],
        [tr('Výpar z plné hladiny', 'Evaporation from the full surface'), ls(b.evap, '− ')],
        [<span title={tr('Přítok počítaný z plochy povodí zahrnuje i odtok z území, které teď bude pod hladinou. Aby se déšť nepočítal dvakrát, odečítá se.', 'The inflow computed from the catchment area includes runoff from the land now under water. It is subtracted so that rain is not counted twice.')}>{tr('Dřívější odtok ze zatopené půdy', 'Former runoff from the flooded land')}</span>, ls(b.land, '− ')],
        [<b>{tr('Zbývá na plnění', 'Left for filling')}</b>, <b>{ls(Math.abs(b.net), b.net < 0 ? '− ' : '')}</b>],
      ]} />
    </>
  );
}

export function FillPanel() {
  const ws = useApp((s) => s.ws);
  const wsError = useApp((s) => s.wsError);
  const analogs = useApp((s) => s.analogs);
  const station = useApp((s) => s.params.station);
  const fill = useApp((s) => s.fill);
  const busy = useApp((s) => s.fillBusy);
  const clim = useApp((s) => s.clim);
  const rain = useApp((s) => s.params.rain), evap = useApp((s) => s.params.evap);
  const trib = useApp((s) => s.trib);
  const st = analogs[+station];
  const edited = clim && (+rain !== clim.rain || +evap !== clim.evap);
  return (
    <>
      {wsError ? <Warn>{say(wsError)}</Warn> : !ws ? <p className="hint"><Spinner /> {tr('Hledám povodí a vodoměrné stanice…', 'Looking up the basin and gauging stations…')}</p>
        : ws.none ? <p className="hint">{tr('Profil leží mimo připravená povodí ČHMÚ – zadejte plochu povodí ručně.', 'The profile lies outside the prepared ČHMÚ basins – enter the catchment area manually.')}</p>
          : <p className="hint">{tr('Povodí ČHMÚ', 'ČHMÚ basin')} <b>{ws.chp}</b> ({ws.tok ?? '–'}): {ws.stream ? tr(`hráz leží na menším toku uvnitř tohoto povodí, platí jeho vlastní plocha ${fmt(ws.stream, 1)} km² ze sítě toků.`, `the dam lies on a smaller stream inside this basin, so its own area of ${fmt(ws.stream, 1)} km² from the stream network applies.`) : <>{tr('plocha k profilu', 'area at the profile')} ≈ <b>{fmt(ws.area.est, 1)} km²</b> ({fmt(ws.area.min, 1)}–{fmt(ws.area.max, 1)}).</>}</p>}
      <Tributaries />
      <h3>{tr('Plnění nádrže', 'Reservoir filling')}</h3>
      <div className="grid2 first-wide">
        <Field k="station" label={tr('Průběh průtoku podle stanice', 'Flow variation from station')} onChange={engine.stationChanged} help={tr('Průměrný průtok dává říční síť. Stanice k němu dodá denní řadu a malé průtoky. Nabízejí se jen stanice, které měří tok nádrže: v jejím povodí nebo pod hrází.', 'The river network gives the mean flow. The station adds the daily series and the low flows. Only stations gauging the reservoir stream are offered: in its basin or below the dam.')}>
          <option value="-1">{tr('bez stanice, jen průměrný průtok', 'no station, mean flow only')}</option>
          {analogs.map((s, i) => <option key={s.id} value={i}>{s.below ? tr('pod hrází: ', 'below the dam: ') : ''}{s.nazev} ({s.tok}), {fmt(s.plocha, 0)} km², {fmt(s.distKm, 0)} km{s.daily ? '' : tr(' – bez denní řady', ' – no daily series')}</option>)}
        </Field>
        <Field k="area" label={tr('Plocha povodí v profilu [km²]', 'Catchment area at the profile [km²]')} type="number" step="0.1" onChange={engine.areaChanged} />
        <Field k="mzp" label={tr('MZP – odtok při plnění [m³/s]', 'Min. residual flow during filling [m³/s]')} type="number" step="0.001" onChange={engine.mzpChanged} help={tr('Minimální zůstatkový průtok pod hrází; výchozí hodnota z Q355', 'Minimum residual flow below the dam; default from Q355')} />
        <Field k="rain" label={tr('Průměrné srážky [mm/rok]', 'Mean precipitation [mm/yr]')} type="number" step="10" placeholder={clim?.rain} onChange={engine.mzpChanged} help={tr('Déšť a sníh, které spadnou přímo na hladinu', 'Rain and snow falling directly on the surface')} />
        <Field k="evap" label={tr('Výpar z hladiny [mm/rok]', 'Evaporation from the surface [mm/yr]')} type="number" step="10" placeholder={clim?.evap} onChange={engine.mzpChanged} help={tr('Průměrný výpar z volné vodní hladiny', 'Mean evaporation from an open water surface')} />
      </div>
      {clim && (
        <p className="hint">
          {clim.near
            ? tr(`Odhad pro toto místo z měření ČHMÚ 1991–2020: srážky ${fmt(clim.rain)} mm, výpar ${fmt(clim.evap)} mm za rok (nejbližší stanice ${clim.near[0].name}, ${fmt(clim.near[0].km, 0)} km). Hodnoty můžete přepsat.`, `Estimate for this place from ČHMÚ measurements 1991–2020: precipitation ${fmt(clim.rain)} mm, evaporation ${fmt(clim.evap)} mm per year (nearest station ${clim.near[0].name}, ${fmt(clim.near[0].km, 0)} km). You can overwrite the values.`)
            : tr('Data ČHMÚ se nenačetla, vyplněn je průměr ČR. Zadejte místní hodnoty, pokud je znáte.', 'The ČHMÚ data did not load, so the Czech average is filled in. Enter local values if you know them.')}
          {edited && <> <button className="link" onClick={engine.resetClimate}>{tr('Vrátit odhad', 'Restore the estimate')}</button></>}
        </p>
      )}
      {fill && (
        <Stats rows={[
          [tr('Průměrný přítok Qa v profilu', 'Mean inflow Qa at the profile'), `${fmt(fill.qaSite, 3)} m³/s`],
          ...(fill.qaStation != null ? [[tr('Qa vybrané stanice', 'Qa of the selected station'), `${fmt(fill.qaStation, 3)} m³/s`]] : []),
          [fill.qaStation != null ? tr('Q355 v profilu', 'Q355 at the profile') : tr('Q355 v profilu (obvyklý podíl z Qa)', 'Q355 at the profile (typical share of Qa)'), `${fmt(fill.q355, 3)} m³/s`],
        ]} />
      )}
      {fill?.balance && <WaterBalance b={fill.balance} />}
      <button className="primary" onClick={engine.simulateFill} disabled={!st || busy || st.daily === false}>
        {busy ? <><Spinner /> {tr('Simuluji…', 'Simulating…')}</> : tr('Simulovat plnění z denní řady ČHMÚ', 'Simulate filling from the ČHMÚ daily series')}
      </button>
      {!st && fill && trib && !trib.loading && <p className="hint center">{analogs.length
        ? tr('Simulace potřebuje denní průtoky – vyberte nahoře stanici.', 'The simulation needs daily flows – pick a station above.')
        : tr('Tok nádrže neměří žádná vhodná stanice ČHMÚ, denní průtoky proto chybí. Výpočet vychází z průměrného průtoku.', 'No suitable ČHMÚ station gauges the reservoir stream, so daily flows are missing. The calculation uses the mean flow.')}</p>}
      {st && st.daily === false && <p className="hint center">{tr('Pro tuto stanici není denní řada k dispozici – zvolte jinou.', 'No daily series is available for this station – pick another one.')}</p>}
      {fill?.stats && (
        <>
          <Stats rows={[
            [tr(`Simulací (start každý měsíc od ${fill.stats.start})`, `Simulations (start every month from ${fill.stats.start})`), fill.stats.runs],
            [tr('Medián doby plnění', 'Median filling time'), `${fmt(fill.stats.median)} ${tr('dní', 'days')}`],
            [tr('90 % případů do', '90 % of cases within'), `${fmt(fill.stats.p90)} ${tr('dní', 'days')}`],
            [tr('Nejkratší / nejdelší', 'Shortest / longest'), `${fmt(fill.stats.min)} / ${fmt(fill.stats.max)} ${tr('dní', 'days')}`],
            [tr('Nenaplněno do konce řady', 'Not filled by the end of the series'), fill.stats.unfilled],
          ]} />
          <Chart deps={[fill.hist]} draw={(el) => histogram(el, fill.hist, { xLabel: tr('doba plnění [dny]', 'filling time [days]') })} />
        </>
      )}
    </>
  );
}

function Tributaries() {
  const t = useApp((s) => s.trib);
  const sel = useApp((s) => s.tribSel);
  if (!t) return null;
  if (t.loading) return <p className="hint"><Spinner /> {say(t.loading)}</p>;
  if (t.error) return <p className="hint">{say(t.error)}</p>;
  const { sum } = t, main = streamName(t.main);
  const ctx = { sum, sel, minA: Math.max(0.5, sum.total * 0.003) };
  return (
    <>
      <h3>{tr('Vodní toky v povodí nádrže', 'Streams in the reservoir basin')}</h3>
      <p className="hint">
        {tr('Hráz přehrazuje tok', 'The dam crosses the stream')} <b>{main}</b>{t.crossing ? (main.endsWith('.') ? '' : '.') : tr(` (osa síť nekříží, nejbližší úsek ${fmt(t.dist)} m).`, ` (the axis does not cross the network, nearest reach ${fmt(t.dist)} m).`)}{' '}
        {tr('Povodí podle DIBAVOD', 'DIBAVOD basin')} <b>{fmt(t.total, 1)} km²</b>{t.wsArea ? ` (ČHMÚ ${fmt(t.wsArea, 1)} km²)` : ''}, {tr(`${t.count} toků (${t.named} pojmenovaných), ${fmt(t.totalLen / 1000, 0)} km koryt.`, `${t.count} streams (${t.named} named), ${fmt(t.totalLen / 1000, 0)} km of channels.`)}
        {tr(' Qa je průtok toku v jeho ústí a přítoky pod ním už obsahuje, nesčítá se s nimi.', ' Qa is the flow of the stream at its mouth. It already includes the tributaries listed below it, do not add them up.')}
        {t.minOrder > 1 ? tr(` V mapě jen toky od ${t.minOrder}. řádu (Strahler).`, ` The map shows only streams of order ${t.minOrder} and higher (Strahler).`) : ''}
      </p>
      <div className="trib">
        <div className="t-row t-head"><span>{tr('tok – kliknutím ukáže v mapě', 'stream – click to show on the map')}</span><span>km</span><span>km²</span><span>%</span><span>Qa m³/s</span></div>
        <ul>{sum.roots.map((e) => <TribNode key={e.tok} e={e} depth={0} c={ctx} />)}</ul>
      </div>
      {t.stations.length ? (
        <details className="sub-details">
          <summary>{tr('Vodoměrné stanice v povodí', 'Gauging stations in the basin')} ({t.stations.length})</summary>
          <Stats rows={t.stations.map((s) => [`${s.nazev} (${s.tok})`, `${fmt(s.plocha, 1)} km²${s.qa ? ` · Qa ${fmt(s.qa, 3)} m³/s` : ''}`])} />
        </details>
      ) : <p className="hint">{tr('V povodí není vodoměrná stanice ČHMÚ.', 'There is no ČHMÚ gauging station in the basin.')}</p>}
    </>
  );
}

function TribRow({ e, c }) {
  const { sum, sel } = c;
  return (
    <span className={`t-row${e.tok === sum.main ? ' t-main' : ''}${sel === e.tok ? ' sel' : ''}`}>
      <span><i className="sw" style={{ background: strengthColor(e.qa) }} />{streamName(e.name)}</span>
      <span>{fmt(e.length / 1000, 1)}</span><span>{fmt(e.area, 1)}</span>
      <span>{fmt(100 * e.area / sum.total, e.area / sum.total < 0.1 ? 1 : 0)}</span>
      <span>{fmt(e.qa, e.qa < 1 ? 3 : 2)}</span>
    </span>
  );
}
function TribNode({ e, depth, c }) {
  const kids = e.children.filter((k) => k.area >= c.minA);
  const rest = e.children.filter((k) => k.area < c.minA);
  const click = (ev) => { ev.preventDefault(); engine.selectTok(e.tok); };
  if (!kids.length && !rest.length) return <li><div className="t-leaf" onClick={click}><TribRow e={e} c={c} /></div></li>;
  return (
    <li>
      <details open={depth < 1 || undefined}>
        <summary onClick={(ev) => { if (!ev.target.closest('.tw')) click(ev); }}><i className="tw" /><TribRow e={e} c={c} /></summary>
        <ul>
          {kids.map((k) => <TribNode key={k.tok} e={k} depth={depth + 1} c={c} />)}
          {rest.length > 0 && <li className="t-more">+ {rest.length} {plural(rest.length, 'menší přítok', 'menší přítoky', 'menších přítoků', 'smaller tributary', 'smaller tributaries')} ({fmt(rest.reduce((a, k) => a + k.area, 0), 1)} km²)</li>}
        </ul>
      </details>
    </li>
  );
}

// ================================================================ 5 · protržení
const OBJ_FILTERS = () => [['vyz', tr('významné', 'important')], ['obyt', tr('obytné', 'residential')], ['all', tr('vše', 'all')], ['road', tr('doprava', 'transport')]];
/** Zasažené objekty: průběžný souhrn a seznam s časem prvního zaplavení a hloubkou. */
function BreakObjects() {
  const bo = useApp((s) => s.breakObjects);
  const st = useApp((s) => s.breakState);
  const play = useApp((s) => s.params.view === 'play');
  const [flt, setFlt] = useState('vyz');
  const [limit, setLimit] = useState(50);
  if (!bo) return null;
  const { summary: m, list, tiles } = bo;
  const roads = bo.roads ?? [];
  const rows = flt === 'road' ? [] : list.filter((o) => flt === 'all' || (flt === 'vyz' ? o.vyznamna : o.obytna));
  const cnt = (k) => (k === 'road' ? roads.length : k === 'all' ? list.length : list.filter((o) => (k === 'vyz' ? o.vyznamna : o.obytna)).length);
  const live = st === 'running' || play;
  return (
    <div className="objects">
      <h3>{tr('Zasažené objekty', 'Affected objects')} {live && <span className="muted">– {tr('v čase', 'at time')} {fmtDur(m.t)}</span>}</h3>
      <Stats rows={[
        [tr('Zasažené budovy (RÚIAN)', 'Affected buildings (RÚIAN)'), fmt(m.hit)],
        ...(live ? [[tr('Právě pod vodou', 'Under water now'), fmt(m.wet)]] : []),
        [tr('Z toho významné objekty', 'Of which important objects'), fmt(m.vyznamne)],
        [tr('Přerušené silnice / železnice (> 0,3 m)', 'Cut roads / railways (> 0.3 m)'), `${fmt(roads.filter((r) => r.kind === 'silnice').length)} / ${fmt(roads.filter((r) => r.kind === 'zeleznice').length)}`],
      ]} />
      {tiles?.pending > 0 && <p className="hint"><Spinner /> {tr('Dotahuji budovy pro nově zaplavené území', 'Fetching buildings for newly flooded area')} ({tiles.pending} {plural(tiles.pending, 'dlaždice', 'dlaždice', 'dlaždic', 'tile')} 1 × 1 km)…</p>}
      {tiles?.failed > 0 && <Warn>{tr('Nepodařilo se stáhnout budovy pro', 'Buildings could not be downloaded for')} {tiles.failed} {plural(tiles.failed, 'dlaždici', 'dlaždice', 'dlaždic', 'tile')} – {tr('počty mohou být nižší.', 'the counts may be lower.')}</Warn>}
      <div className="row">
        <Choice value={flt} onChange={(v) => { setFlt(v); setLimit(50); }} options={OBJ_FILTERS().map(([k, t]) => [k, `${t} (${cnt(k)})`])} />
        <span className="grow" />
        <button className="ghost" onClick={engine.exportObjects} disabled={!list.length} title={tr('Seznam zasažených objektů do CSV', 'Export the affected objects to CSV')}>⬇ CSV</button>
      </div>
      {flt === 'road' ? (roads.length ? (
        <table className="obj-table">
          <thead><tr><th>{tr('přerušeno', 'cut')}</th><th>{tr('komunikace', 'road / railway')}</th><th title={tr('délka úseku s hloubkou nad 0,3 m', 'length of the section with depth above 0.3 m')}>{tr('zaplaveno', 'flooded')}</th><th>max.</th></tr></thead>
          <tbody>
            {roads.map((r) => (
              <tr key={r.id} onClick={() => engine.focusObject(r)} className={r.cutNow && live ? 'wet' : ''} title={tr('Zobrazit v mapě', 'Show on the map')}>
                <td>{fmtDur(r.t)}</td><td>{lineName(r)}{r.typ && r.kind === 'silnice' ? <span className="muted"> {roadType(r.typ)}</span> : ''}</td>
                <td>{r.length >= 1000 ? `${fmt(r.length / 1000, 1)} km` : `${fmt(r.length)} m`}</td><td>{fmt(r.maxD, 1)} m</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="hint">{tr('Žádná silnice I.–III. třídy ani železnice zatím není přerušena.', 'No class I–III road or railway is cut yet.')}</p>) : rows.length ? (
        <table className="obj-table">
          <thead><tr><th>{tr('čas', 'time')}</th><th>{tr('objekt', 'object')}</th><th>{tr('obec', 'municipality')}</th><th title={tr('maximální hloubka u objektu', 'maximum depth at the object')}>max.</th></tr></thead>
          <tbody>
            {rows.slice(0, limit).map((o) => (
              <tr key={o.id} onClick={() => engine.focusObject(o)} className={o.now > 0.05 && live ? 'wet' : ''} title={tr('Zobrazit v mapě', 'Show on the map')}>
                <td>{fmtDur(o.t)}</td>
                <td>{o.typ}{o.name ? <> – <b>{o.name}</b></> : ''}{o.cp ? <span className="muted"> {tr('č. p.', 'no.')} {o.cp}</span> : ''}</td>
                <td>{o.obec ?? '–'}</td>
                <td>{fmt(o.maxD, 1)} m</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="hint">{flt === 'vyz' ? tr('Žádný významný objekt (škola, zdravotnictví, hasiči, úřad, kostel, infrastruktura…) zatím zasažen není.', 'No important object (school, healthcare, fire station, office, church, infrastructure…) is affected yet.') : tr('Zatím nic.', 'Nothing yet.')}</p>}
      {rows.length > limit && <button className="ghost" onClick={() => setLimit(limit + 100)}>{tr('Zobrazit další', 'Show more')} ({rows.length - limit})</button>}
      <p className="hint">{tr('Budovy v mapě: červeně pod vodou, oranžově již zasažené; fialový obrys = významný objekt. Druh objektu podle ZABAGED, využití a č. p. podle RÚIAN.', 'Buildings on the map: red under water, orange already affected; purple outline = important object. Object type from ZABAGED, use and house number from RÚIAN.')}</p>
    </div>
  );
}

/** Největší výtok z nádrže v řadě [t, Q, hladina] z 2D modelu. */
const peakOf = (outflow) => outflow.reduce((a, p) => (p[1] > a[1] ? p : a), [0, 0]);
/** Výsledek běhu: výtok z nádrže a voda, která odtekla za mez oblasti nebo přes státní hranici. */
function BreakResults({ st }) {
  const { opt, left, Vw, grid } = useApp((s) => s.breakInfo);
  const outflow = useApp((s) => s.outflow);
  const { limit, border } = left ?? {}, km = fmtKm(opt.downstreamKm);
  const after = (t) => `${tr('za', 'after')} ${fmtDur(t)}`;
  const water = (o) => `${fmt(o.volume / 1e6, 2)} ${MIL()} (${fmt(Math.min(100, 100 * o.volume / Vw))} %)`;
  const lv = (outflow ?? []).filter((p) => p[2] != null && isFinite(p[2])), top = outflow && peakOf(outflow);
  const further = Math.min(LIMITS.km[1], 2 * opt.downstreamKm), res = engine.modelRes(further, opt.res);
  return (
    <>
      <h3>{tr('Výsledek', 'Result')}</h3>
      <Stats rows={[
        top && [tr('Max. výtok z nádrže', 'Max. reservoir outflow'), `${fmt(top[1])} m³/s ${after(top[0])}`],
        lv.length > 1 && [tr('Pokles hladiny v nádrži', 'Reservoir drawdown'), `${fmt(lv[0][2] - lv.at(-1)[2], 1)} m (${tr('na', 'to')} ${fmt(lv.at(-1)[2], 1)} ${MNM()})`],
        border && [tr('Vlna na státní hranici', 'Wave at the state border'), after(border.t)],
        border && [tr('Odteklo přes státní hranici', 'Flowed across the state border'), water(border)],
        (limit || !border) && [tr(`Vlna na mezi ${km}`, `Wave at the ${km} limit`), limit ? after(limit.t) : st === 'done' ? tr('nedošla', 'did not get there') : tr('zatím nedošla', 'not there yet')],
        limit && [tr('Odteklo za mez dál údolím', 'Flowed on past the limit'), water(limit)],
      ]} />
      {border && <p className="hint">{tr('Za státní hranicí nejsou výšková data – voda tam odtéká, ale vlnu dál sledovat nelze.', 'There are no elevation data beyond the state border – the water flows there, but the wave cannot be followed further.')}</p>}
      {limit && st !== 'running' && further > opt.downstreamKm && (
        <button onClick={() => engine.followFurther(further)} title={tr('Spočítá vlnu znovu od začátku s větším dosahem', 'Computes the wave again from the start with a longer reach')}>
          {tr('Sledovat vlnu dál', 'Follow the wave further')} ({fmtKm(further)}{res !== grid.res ? tr(`, síť ${res} m`, `, ${res} m grid`) : ''})
        </button>
      )}
      {outflow && <Chart deps={[outflow]} draw={(el) => lineChart(el, {
        x: outflow.map((p) => p[0] / 3600), xLabel: tr('čas [h]', 'time [h]'),
        series: [
          { y: outflow.map((p) => p[1]), color: '#c4312b', label: tr('výtok [m³/s]', 'outflow [m³/s]') },
          ...(lv.length > 1 ? [{ y: outflow.map((p) => p[2]), color: '#1f63c6', label: tr('hladina [m n. m.]', 'level [m a.s.l.]'), axis: 'right', zero: false }] : []),
        ],
      })} />}
    </>
  );
}
/** Parametry průlomu, síť modelu a kulminace podle empirických vzorců. */
function BreachDetails() {
  const { Vw, hb, breach, peaks, grid } = useApp((s) => s.breakInfo);
  const outflow = useApp((s) => s.outflow);
  return (
    <details className="sub-details">
      <summary>{tr('Parametry průlomu a srovnání se vzorci', 'Breach parameters and comparison with formulas')}</summary>
      <Stats rows={[
        [tr('Objem vody Vw / výška hb', 'Water volume Vw / height hb'), `${fmt(Vw / 1e6, 2)} ${MIL()} / ${fmt(hb, 1)} m`],
        [tr('Šířka průlomu (Froehlich 2008)', 'Breach width (Froehlich 2008)'), isFinite(breach.bottomWidth) ? `${fmt(breach.avgWidth)} m` : tr('celá hráz', 'whole dam')],
        [tr('Doba vzniku průlomu', 'Breach formation time'), fmtDur(breach.failureTime)],
        [tr('Výpočetní síť (zobrazená oblast)', 'Computational grid (displayed area)'), tr(`${grid.res} m, ${fmt(grid.cells / 1e6, 2)} mil. buněk`, `${grid.res} m, ${fmt(grid.cells / 1e6, 2)} M cells`)],
        outflow && [tr('Qmax – tento model', 'Qmax – this model'), `${fmt(peakOf(outflow)[1])} m³/s`],
        ...Object.entries(peaks).map(([k, v]) => [`Qmax – ${k}`, `${fmt(v)} m³/s`]),
      ]} />
    </details>
  );
}

const VIEWS = () => [
  ['hmax', tr('max. hloubka', 'max. depth'), tr('Maximální hloubka během simulace', 'Maximum depth during the simulation')],
  ['vmax', tr('max. rychlost', 'max. velocity'), tr('Maximální rychlost proudění', 'Maximum flow velocity')],
  ['hazard', tr('ohrožení', 'hazard'), tr('Třídy ohrožení H1–H6 z hloubky, rychlosti a jejich součinu (AIDR 7-3)', 'Hazard classes H1–H6 from depth, velocity and their product (AIDR 7-3)')],
  ['arrival', tr('první zaplavení', 'first flooding'), tr('Čas, kdy hloubka poprvé přesáhne 10 cm', 'Time when the depth first exceeds 10 cm')],
  ['tpeak', tr('kulminace', 'peak'), tr('Čas nejvyšší hladiny – potom už voda jen klesá', 'Time of the highest level – afterwards the water only recedes')],
  ['duration', tr('doba zaplavení', 'flood duration'), tr('Jak dlouho je místo pod vodou (> 10 cm)', 'How long the place is under water (> 10 cm)')],
  ['h', tr('poslední stav', 'last state'), tr('Hloubka v posledním spočteném okamžiku', 'Depth at the last computed moment')],
  ['play', `▶ ${tr('animace', 'animation')}`, tr('Přehrávání vlny v čase', 'Playback of the wave over time')],
];
/** Co se z vlny ukazuje v mapě. */
function WaveViews() {
  const view = useApp((s) => s.params.view);
  const shown = useApp((s) => s.shown);
  const ensReady = useApp((s) => (s.ensemble?.results?.length ?? 0) > 1);
  return (
    <>
      <h3>{tr('Zobrazení v mapě', 'Map view')}</h3>
      {shown === 'reservoir' && <p className="hint">{tr('Mapa teď ukazuje nádrž při zvolené hladině. Vlnu do ní vrátí kterékoli zobrazení:', 'The map now shows the reservoir at the chosen level. Any of the views brings the wave back:')}</p>}
      <div className="seg" role="group" aria-label={tr('Zobrazení v mapě', 'Map view')}>
        {[...VIEWS(), ...(ensReady ? UNC_VIEWS() : [])].map(([k, t, tip]) => {
          const on = shown === 'wave' && view === k;
          return <button key={k} className={on ? 'on' : ''} aria-pressed={on} title={tip} onClick={() => engine.setView(k)}>{t}</button>;
        })}
      </div>
    </>
  );
}
/** Pásmo nejistoty: základní a dva mezní scénáře průlomu a drsnosti. */
function Uncertainty() {
  const en = useApp((s) => s.ensemble);
  const st = useApp((s) => s.breakState);
  if (st !== 'done') return null;
  if (!en) {
    return (
      <div className="uncert">
        <h3>{tr('Nejistota výsledku', 'Result uncertainty')}</h3>
        <p className="hint">{tr('Vzorce pro průlom mají velký rozptyl: šířka ±⅓ řádu, doba vzniku ±⅔ řádu, kulminace ±½ až 1 řád (Wahl 2004). Pásmo nejistoty dopočítá dva mezní scénáře se stejnou oblastí a délkou simulace.', 'Breach formulas have a large spread: width ±⅓ order of magnitude, formation time ±⅔, peak ±½ to 1 order (Wahl 2004). The uncertainty band computes two limiting scenarios with the same area and simulation length.')}</p>
        <button onClick={engine.startEnsemble}>{tr('Spočítat pásmo nejistoty', 'Compute the uncertainty band')}</button>
      </div>
    );
  }
  const rows = en.results ?? [];
  const COL = { fast: '#d7301f', base: '#555', slow: '#2b8cbe' };
  return (
    <div className="uncert">
      <h3>{tr('Nejistota výsledku', 'Result uncertainty')}</h3>
      {en.running && (
        <div className="progress" title={tr('scénáře nejistoty', 'uncertainty scenarios')}>
          <div className="bar" style={{ width: `${100 * (en.k + (en.t ?? 0) / (en.tEnd || 1)) / (en.n || 1)}%` }} />
          <span>{tr('scénář', 'scenario')} {en.k + 1} / {en.n} · {fmtDur(en.t)}</span>
        </div>
      )}
      {rows.length > 0 && (
        <table className="obj-table unc-table">
          <thead><tr><th>{tr('scénář', 'scenario')}</th><th title={tr('průměrná šířka průlomu / doba vzniku', 'average breach width / formation time')}>{tr('průlom', 'breach')}</th><th>Qmax</th><th>{tr('plocha', 'area')}</th><th>{tr('budovy', 'buildings')}</th><th title={tr('první zasažená budova', 'first affected building')}>{tr('první', 'first')}</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} title={r.note}>
                <td><i className="sw" style={{ background: COL[r.key] }} />{r.label}</td>
                <td>{isFinite(r.width) ? `${fmt(r.width)} m` : tr('celá', 'full')} / {fmtDur(r.tf)}</td>
                <td>{fmt(r.qmax)} m³/s</td>
                <td>{fmt(r.area / 1e4)} ha</td>
                <td>{fmt(r.buildings)}</td>
                <td>{fmtDur(r.first)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {rows.length > 1 && (
        <Chart deps={[rows]} draw={(el) => lineChart(el, {
          x: rows[0].series.map((p) => p[0] / 3600), xLabel: tr('čas [h]', 'time [h]'), height: 160,
          series: rows.map((r) => ({ y: rows[0].series.map((p) => { const q = r.series.find((x) => Math.abs(x[0] - p[0]) < 1); return q ? q[1] : null; }), color: COL[r.key], label: `${tr('výtok', 'outflow')} – ${r.label} [m³/s]` })),
        })} />
      )}
      <p className="hint">{tr('Mapy „nejistota rozlivu“ a „nejdřívější zaplavení“ jsou v přepínači zobrazení. Pásmo ukazuje citlivost na parametry průlomu a drsnosti, nikoli pravděpodobnost; nezahrnuje chyby DMR ani zjednodušení modelu (local-inertial podhodnocuje rychlost čela vlny v nadkritickém proudění).', 'The “extent uncertainty” and “earliest flooding” maps are in the view switch. The band shows sensitivity to the breach and roughness parameters, not probability; it does not include DEM errors or model simplifications (local-inertial underestimates the wave-front speed in supercritical flow).')}</p>
    </div>
  );
}

const UNC_VIEWS = () => [
  ['unc', tr('nejistota rozlivu', 'extent uncertainty'), tr('Kde je zaplaveno ve všech scénářích a kde jen v nepříznivém', 'Where it floods in all scenarios and where only in the unfavourable one')],
  ['arrmin', tr('nejdřívější zaplavení', 'earliest flooding'), tr('Nejkratší čas příchodu vody ze všech scénářů', 'Shortest water arrival time over all scenarios')],
];
/** Průběh hloubky a rychlosti v připnutém bodě. */
function ProbeSeries() {
  const ps = useApp((s) => s.probeSeries);
  const nProbes = useApp((s) => s.nProbes);
  if (!nProbes) return <p className="hint">{tr('Průběh v čase: zapněte „Připínat body“ (📍 v mapě) a klikněte na místo pod hrází.', 'Time series: turn on “Pin points” (📍 on the map) and click a place below the dam.')}</p>;
  if (!ps) return null;
  const sel = ps.n > 1 && (
    <Choice value={ps.k} onChange={engine.selectProbeSeries} label={tr('Bod', 'Point')} options={Array.from({ length: ps.n }, (_, k) => [k, `${tr('bod', 'point')} ${k + 1}`])} />
  );
  if (ps.outside) return <>{sel}<p className="hint">{tr(`Bod ${ps.k + 1} leží mimo oblast 2D modelu.`, `Point ${ps.k + 1} lies outside the 2D model area.`)}</p></>;
  const d = ps.d, hz = d.hazard ? HAZARD_CLASSES[d.hazard - 1] : null;
  return (
    <div className="probe-series">
      <h3>{tr('Průběh v bodě', 'Time series at point')} {ps.k + 1}</h3>
      {sel}
      {ps.reservoir ? <p className="hint">{tr('Bod leží v nádrži – graf ukazuje pokles hladiny.', 'The point lies in the reservoir – the chart shows the level drawdown.')}</p> : d.arrival == null ? <p className="hint">{tr('Voda sem během simulace nedorazila (hloubka nepřesáhla 10 cm).', 'Water did not reach this place during the simulation (depth did not exceed 10 cm).')}</p> : (
        <Stats rows={[
          [tr('První zaplavení', 'First flooding'), fmtDur(d.arrival) + (d.range?.arrival ? ` (${tr('scénáře', 'scenarios')} ${fmtDur(d.range.arrival[0])} – ${fmtDur(d.range.arrival[1])}${d.range.missing ? tr(', v některém nedorazí', ', does not arrive in some') : ''})` : '')],
          [tr('Kulminace (nejvyšší stav)', 'Peak (highest level)'), `${fmtDur(d.tPeak)} · ${fmt(d.peak, 2)} m${ps.z != null ? ` (${fmt(ps.z + d.peak, 2)} ${MNM()})` : ''}`],
          ...(d.range ? [[tr('Max. hloubka ve scénářích', 'Max. depth in the scenarios'), `${fmt(d.range.peak[0], 2)} – ${fmt(d.range.peak[1], 2)} m`]] : []),
          [tr('Pokles pod 10 cm', 'Drop below 10 cm'), d.stillWet ? tr('během simulace nenastal', 'did not occur during the simulation') : fmtDur(d.end)],
          [tr('Doba zaplavení', 'Flood duration'), fmtDur(d.duration)],
          [tr('Max. rychlost', 'Max. velocity'), `${fmt(d.vmax, 1)} m/s`],
          ...(hz ? [[tr('Ohrožení', 'Hazard'), `${hz.k} – ${hz.text()}`]] : []),
        ]} />
      )}
      <Chart deps={[ps]} draw={(el) => lineChart(el, {
        x: ps.t.map((t) => t / 3600), xLabel: tr('čas [h]', 'time [h]'), height: 170,
        series: [
          { y: ps.h, color: '#1f63c6', label: tr('hloubka [m]', 'depth [m]') },
          { y: ps.v, color: '#d7301f', label: tr('rychlost [m/s]', 'velocity [m/s]'), axis: 'right' },
        ],
        marker: d.tPeak != null ? d.tPeak / 3600 : null,
      })} />
    </div>
  );
}
const MODES = () => [
  ['overtopping', tr('přelití', 'overtopping'), tr('sypaná hráz – přelití koruny', 'embankment dam – crest overtopping')],
  ['piping', tr('eroze', 'piping'), tr('sypaná hráz – vnitřní eroze', 'embankment dam – internal erosion')],
  ['instant', tr('okamžité', 'instant'), tr('betonová hráz – okamžité porušení', 'concrete dam – instant failure')],
];
const fmtHours = (h) => `${fmt(h, h % 1 ? 1 : 0)} h`;
/** Nastavení, se kterými je spočtená zobrazená vlna a která teď formulář (nebo krok 2) má jinak. */
function changedSettings(opt, p, level, km, hours) {
  return [
    Math.abs(opt.level - level) > 0.005 && `${tr('hladina', 'level')} ${fmt(opt.level, 2)} ${MNM()}`,
    opt.mode !== p.mode && `${tr('porušení', 'failure')} ${MODES().find(([k]) => k === opt.mode)[1]}`,
    opt.res !== +p.res2d && `${tr('rozlišení', 'resolution')} ${opt.res} m`,
    opt.downstreamKm !== km && `${tr('dosah', 'reach')} ${fmtKm(opt.downstreamKm)}`,
    hours < opt.hours && `${tr('délka', 'length')} ${fmtHours(opt.hours)}`,
  ].filter(Boolean);
}
export function BreakPanel() {
  const st = useApp((s) => s.breakState);
  const info = useApp((s) => s.breakInfo);
  const bt = useApp((s) => s.breakT);
  const imp = useApp((s) => s.breakImpacts);
  const p = useApp((s) => s.params);
  const level = useApp((s) => s.level);
  const running = st === 'running', has = st === 'paused' || st === 'done';
  const km = validParam('km', p.km), hours = validParam('hours', p.hours), res = engine.modelRes(km, p.res2d);
  const changed = has ? changedSettings(info.opt, p, level, km, st === 'done' ? hours : Infinity) : [];
  const longer = st === 'done' && hours > info.opt.hours;
  const tooShort = st === 'paused' && hours * 3600 <= info.t;
  return (
    <>
      <p className="hint">{tr('2D model mělké vody (local-inertial) pod hrází; průlom podle Froehlicha (2008).', '2D shallow-water model (local-inertial) below the dam; breach after Froehlich (2008).')}</p>
      <div className="grid2">
        <Field k="mode" label={tr('Typ porušení', 'Failure mode')} disabled={running} options={MODES()} />
        <Field k="res2d" label={tr('Rozlišení 2D modelu', '2D model resolution')} disabled={running} help={tr('Hrubší síť počítá rychleji', 'A coarser grid computes faster')}
          options={[['10', '10 m'], ['20', '20 m'], ['40', '40 m']]} />
        <Field k="km" label={tr('Dosah oblasti od hráze [km]', 'Area reach from the dam [km]')} type="number" disabled={running} />
        <Field k="hours" label={tr('Délka simulace [h]', 'Simulation length [h]')} type="number" step="0.5" disabled={running} />
      </div>
      {res !== +p.res2d && <p className="hint">{tr(`Pro dosah ${fmtKm(km)} se použije síť ${res} m, jemnější by se nevešla do paměti.`, `For a ${fmtKm(km)} reach the grid will be ${res} m, a finer one would not fit in memory.`)}</p>}
      <p className="hint">{tr('Dosah určuje jen to, kam až se vlna ukazuje. Na mezi ji nic nezadrží: voda odtéká dál údolím a z mapy zmizí.', 'The reach only sets how far the wave is shown. Nothing holds it back at the limit: the water flows on down the valley and leaves the map.')}</p>
      <div className="row run-bar">
        {st === 'idle' && <button className="danger grow" onClick={engine.startBreak}>{tr('Spustit simulaci', 'Run the simulation')}</button>}
        {running && <button className="grow" onClick={engine.pauseBreak} disabled={!info}>❚❚ {tr('Pozastavit', 'Pause')}</button>}
        {running && <button className="ghost" onClick={engine.resetBreak} title={tr('Zastaví výpočet a vlnu smaže', 'Stops the computation and clears the wave')}>{tr('Zrušit', 'Cancel')}</button>}
        {st === 'paused' && <button className="danger grow" onClick={engine.resumeBreak} disabled={tooShort} title={tooShort ? tr('Zvolená délka je kratší než už spočtený čas', 'The chosen length is shorter than the time already computed') : undefined}>▶ {tr('Pokračovat', 'Continue')}</button>}
        {longer && <button className="danger grow" onClick={engine.resumeBreak}>▶ {tr(`Pokračovat do ${fmtHours(hours)}`, `Continue to ${fmtHours(hours)}`)}</button>}
        {has && <button className={changed.length && !longer ? 'danger grow' : 'grow'} onClick={engine.startBreak} title={tr('Spočítá vlnu znovu od začátku', 'Computes the wave again from the start')}>{tr('Spustit znovu', 'Run again')}</button>}
        {has && <button className="ghost" onClick={engine.resetBreak} title={tr('Smaže vlnu i výsledky a vrátí do mapy nádrž před protržením', 'Removes the wave and its results and brings back the reservoir before the failure')}>{tr('Smazat vlnu', 'Clear the wave')}</button>}
      </div>
      {running && (bt ? (
        <div className="progress" title={tr('simulovaný čas', 'simulated time')}>
          <div className="bar" style={{ width: `${Math.min(100, 100 * bt.t / bt.tEnd)}%` }} />
          <span>{fmtDur(bt.t)} / {fmtDur(bt.tEnd)} · {tr('výpočet', 'computing')} {fmtDur(bt.wall / 1000)}</span>
        </div>
      ) : <p className="hint"><Spinner /> {tr('Připravuji 2D model…', 'Preparing the 2D model…')}</p>)}
      {changed.length > 0 && <Warn level="info">{tr('Zobrazená vlna platí pro jiné nastavení', 'The displayed wave belongs to different settings')}: {changed.join(', ')} – {tr('nové hodnoty se použijí po opětovném spuštění.', 'the new values apply once you run it again.')}</Warn>}
      {has && <WaveViews />}
      {info && <Field k="showVel" type="checkbox" label={tr('Zobrazit rychlost proudění (šipky)', 'Show flow velocity (arrows)')} onChange={engine.setShowVel} help={tr('Při přehrávání v daném čase, u map obálek směr v okamžiku největší rychlosti', 'During playback at the given time; on envelope maps the direction at the moment of the highest velocity')} />}
      {info && <BreakResults st={st} />}
      <BreakObjects />
      {has && imp && <Impacts v={imp} label={tr('Zasažené budovy a obce (RÚIAN)', 'Affected buildings and municipalities (RÚIAN)')} onRun={engine.breakImpacts} />}
      {info && <ProbeSeries />}
      <Uncertainty />
      {info && <BreachDetails />}
    </>
  );
}
