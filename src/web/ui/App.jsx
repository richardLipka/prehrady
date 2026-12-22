// Kořen rozhraní: mapa vlevo, postupový panel vpravo, ovládání nad mapou, zápatí.
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useApp, store } from '../store.js';
import { engine, isStale, fmt, fmtDur } from '../engine.js';
import { STRENGTH, strengthRange } from '../streams.js';
import { Field, Section, Spinner } from './common.jsx';
import { DamPanel, ReservoirPanel, ImpactsPanel, FillPanel, BreakPanel } from './panels.jsx';
import { t as tr, say } from '../../core/i18n.js';

const BASE = import.meta.env.BASE_URL;
const About = lazy(() => import('./About.jsx').then((m) => ({ default: m.About }))); // dlouhý text s literaturou, načte se až při otevření

export function App() {
  // jazyk: změna překreslí celé rozhraní (komponenty čtou texty přes tr() při vykreslení)
  const lang = useApp((s) => s.lang), about = useApp((s) => s.about);
  return (
    <div className="app" lang={lang}>
      <MapArea />
      <Panel />
      {about && <Suspense fallback={null}><About /></Suspense>}
    </div>
  );
}

// ================================================================ mapa a ovládání nad ní
function MapArea() {
  const ref = useRef(null);
  useEffect(() => { engine.init(ref.current); }, []);
  return (
    <div className="map-area">
      <div id="map" ref={ref} />
      <MapTools />
      <ProbeBox />
      <Legends />
      <Player />
      <View3D />
    </div>
  );
}

function MapTools() {
  const rivers = useApp((s) => s.streams.rivers);
  const probeMode = useApp((s) => s.probeMode);
  const nProbes = useApp((s) => s.nProbes);
  const open = useApp((s) => s.v3.open);
  const wave = useApp((s) => !!s.breakInfo);
  if (open) return null;
  return (
    <div className="map-tools">
      {wave && <button onClick={engine.showWave} title={tr('Přiblíží mapu na celé území, kam vlna dosud dotekla', 'Zooms the map to everything the wave has reached so far')}>{tr('Celá vlna', 'Whole wave')}</button>}
      <button className={rivers ? 'on' : ''} aria-pressed={rivers} onClick={engine.toggleRivers} title={tr('Zobrazí vodní toky; barva a šířka čáry ukazují průměrný průtok. Nejlépe vyniknou na prázdné mapě (přepínač vrstev vlevo nahoře).', 'Shows the streams; colour and line width give the mean flow. They stand out best on the blank map (layer switch at the top left).')}>{tr('Toky', 'Streams')}</button>
      <button onClick={engine.open3D} title={tr('Zobrazí aktuální výřez mapy ve 3D (terén, voda, hráz)', 'Shows the current map extent in 3D (terrain, water, dam)')}>{tr('3D pohled', '3D view')}</button>
      <button className={probeMode ? 'on' : ''} onClick={() => engine.setProbeMode(!probeMode)} title={tr('Kliknutím do mapy připnete bod s hloubkou; kliknutím na bod jej smažete', 'Click the map to pin a depth point; click a point to delete it')}>
        📍 {tr('Připínat body', 'Pin points')}
      </button>
      {nProbes > 0 && <button onClick={engine.clearProbes} title={tr('Smaže všechny připnuté body', 'Deletes all pinned points')}>{tr('Smazat body', 'Delete points')} ({nProbes})</button>}
    </div>
  );
}

function ProbeBox() {
  const html = useApp((s) => s.probeHtml);
  const hasData = useApp((s) => !!s.res || s.breakState !== 'idle');
  const open = useApp((s) => s.v3.open);
  if (!hasData || open) return null;
  return (
    <div className="probe-box" aria-live="polite">
      <b>{tr('Sonda hloubky', 'Depth probe')}</b>
      <div dangerouslySetInnerHTML={{ __html: say(html) }} />
    </div>
  );
}

/** Síla toků: barva a šířka čáry podle průměrného průtoku. */
function StreamLegend() {
  return (
    <details className="map-legend" open={window.innerWidth > 900}>
      <summary>{tr('Průtok toků Qa', 'Stream flow Qa')}</summary>
      {STRENGTH.map(([, c, w], k) => <div key={k}><i className="line"><b style={{ background: c, height: w }} /></i>{strengthRange(k)}</div>)}
    </details>
  );
}
function Legends() {
  const lg = useApp((s) => s.legend), streams = useApp((s) => s.streams.map);
  return <div className="map-legends">{lg && <Legend lg={lg} />}{streams && <StreamLegend />}</div>;
}
function Legend({ lg }) {
  return (
    <div className="map-legend">
      <b>{say(lg.title)}</b>
      {lg.stops.map(([c, t], i) => <div key={i}><i style={{ background: typeof c === 'string' ? c : `rgba(${c[0]},${c[1]},${c[2]},${c[3] / 255})` }} />{say(t)}</div>)}
    </div>
  );
}

function Player() {
  const p = useApp((s) => s.player);
  if (!p.visible) return null;
  return (
    <div className="player">
      <button className="play" onClick={engine.togglePlayback} title={tr('Přehrát / pozastavit (mezerník)', 'Play / pause (space)')} aria-label={p.playing ? tr('Pozastavit', 'Pause') : tr('Přehrát', 'Play')}>{p.playing ? '❚❚' : '▶'}</button>
      <input type="range" min={p.t0} max={p.t1} step="any" value={p.t} onChange={(e) => engine.seek(+e.target.value)} aria-label={tr('Čas vlny', 'Wave time')} />
      <span className="tlabel">{fmtDur(p.t)} / {fmtDur(p.t1)}</span>
      <Field k="speed" label="" help={tr('Rychlost přehrávání (minut simulace za sekundu)', 'Playback speed (simulated minutes per second)')}
        options={[['60', '1×', '1 min/s'], ['180', '3×', '3 min/s'], ['600', '10×', '10 min/s'], ['1800', '30×', '30 min/s']]} />
      <Field k="loop" type="checkbox" label={tr('smyčka', 'loop')} />
    </div>
  );
}

function View3D() {
  const v3 = useApp((s) => s.v3);
  const exag = useApp((s) => s.params.v3exag);
  const probeMode = useApp((s) => s.probeMode);
  const hasRes = useApp((s) => !!s.res);
  const rivers = useApp((s) => s.params.v3rivers);
  const host = useRef(null), labels = useRef(null);
  useEffect(() => { engine.attach3D(host.current, labels.current); }, []);
  return (
    <div className="view3d" hidden={!v3.open}>
      <div className="v3-bar">
        <b>{tr('3D pohled', '3D view')}</b>
        <label>{tr('Převýšení', 'Exaggeration')} <input type="range" min="1" max="10" step="0.5" value={exag} onChange={(e) => { store.set((s) => ({ params: { ...s.params, v3exag: e.target.value } })); engine.setExaggeration(+e.target.value); }} /> <span className="v3-exag">{exag}×</span></label>
        <Field k="v3base" label="" help={tr('Podklad terénu', 'Terrain texture')} onChange={engine.set3DTexture}
          options={[['ZTM', tr('mapa', 'map')], ['ORTOFOTO', tr('ortofoto', 'orthophoto')], ['', tr('prázdná', 'blank')]]} />
        <Field k="v3water" label="" help={tr('Zobrazená voda', 'Displayed water')} onChange={engine.update3DWater}
          options={[['auto', tr('nádrž / vlna', 'reservoir / wave')], ['reservoir', tr('před průlomem', 'before breach'), tr('nádrž před průlomem', 'reservoir before the breach')], ['none', tr('bez vody', 'no water')]]} />
        <Field k="v3rivers" type="checkbox" label={tr('toky', 'streams')} onChange={engine.draw3DLines} />
        <button className={`ghost${probeMode ? ' on' : ''}`} onClick={() => engine.setProbeMode(!probeMode)} title={tr('Kliknutím do 3D připnete bod s hloubkou', 'Click in 3D to pin a depth point')}>📍 {tr('Připínat body', 'Pin points')}</button>
        {hasRes && <button className="ghost" onClick={engine.viewDam} title={tr('Pohled na hráz od vzdušní strany', 'View of the dam from downstream')}>{tr('Na hráz', 'To the dam')}</button>}
        <button className="ghost" onClick={engine.open3D} title={tr('Načte výřez podle aktuálního zobrazení 2D mapy', 'Loads the extent of the current 2D map view')}>{tr('Výřez z mapy', 'Extent from map')}</button>
        <span className="grow" />
        <button onClick={engine.close3D} title="Esc">✕ {tr('Zpět na mapu', 'Back to map')}</button>
      </div>
      <div className="v3-canvas" ref={host}>
        <div className="v3-labels" ref={labels} />
        <div className="v3-probe">{v3.probeHtml ? <span dangerouslySetInnerHTML={{ __html: v3.probeHtml }} /> : <><b>{tr('Sonda', 'Probe')}</b> – {tr('najeďte kurzorem na terén nebo vodu.', 'hover over the terrain or water.')}</>}</div>
        {rivers && <div className="map-legends"><StreamLegend /></div>}
        <div className="v3-help">{tr('Táhnutí: otáčení · pravé tlačítko: posun · kolečko: přiblížení', 'Drag: rotate · right button: pan · wheel: zoom')}</div>
      </div>
      <div className="v3-info">{say(v3.info)}</div>
    </div>
  );
}

// ================================================================ panel s postupem
function Panel() {
  const hasRes = useApp((s) => !!s.res);
  const isExisting = useApp((s) => !!s.res?.existing);
  const breakSt = useApp((s) => s.breakState);
  const [open, setOpen] = useState({ 1: true });
  const prevRes = useRef(false);
  // po výpočtu nádrže sbalit hráz a otevřít nádrž; po resetu zpět na začátek
  useEffect(() => {
    if (hasRes && !prevRes.current) setOpen({ 1: false, 2: true });
    if (!hasRes && prevRes.current) setOpen({ 1: true });
    prevRes.current = hasRes;
  }, [hasRes]);
  useEffect(() => { if (breakSt === 'running') setOpen((o) => ({ ...o, 5: true })); }, [breakSt]);
  const tog = (k) => setOpen((o) => ({ ...o, [k]: !o[k] }));
  const lock = tr('Další kroky se odemknou po výpočtu zátopy nebo načtení existující nádrže.', 'The next steps unlock once the flood is computed or an existing reservoir is loaded.');
  return (
    <aside className="panel">
      <header className="panel-head">
        <div className="head-row">
          <h1>{tr('Přehrady ČR', 'Czech Dams')}</h1>
          <LangSwitch />
        </div>
        <p className="sub">{tr('Zátopa, plnění a protržení hypotetické i existující hráze', 'Flooding, filling and failure of hypothetical and existing dams')}</p>
        <ScenarioBar />
      </header>
      <div className="steps">
        <Section n={1} title={isExisting ? tr('Hráz – existující nádrž', 'Dam – existing reservoir') : tr('Hráz', 'Dam')} open={open[1]} onToggle={() => tog(1)}><DamPanel /></Section>
        {!hasRes && <p className="hint step-lock">🔒 {lock}</p>}
        <Section n={2} title={tr('Nádrž', 'Reservoir')} locked={!hasRes} lockedHint={lock} open={open[2]} onToggle={() => tog(2)}><ReservoirPanel /></Section>
        <Section n={3} title={tr('Co se zaplaví', 'What gets flooded')} locked={!hasRes} lockedHint={lock} open={open[3]} onToggle={() => tog(3)}><ImpactsPanel /></Section>
        <Section n={4} title={tr('Přítok a plnění', 'Inflow and filling')} locked={!hasRes} lockedHint={lock} open={open[4]} onToggle={() => tog(4)}><FillPanel /></Section>
        <Section n={5} title={tr('Protržení hráze', 'Dam break')} locked={!hasRes} lockedHint={lock} open={open[5]} onToggle={() => tog(5)}
          badge={breakSt === 'running' ? tr('běží', 'running') : breakSt === 'paused' ? tr('pozastaveno', 'paused') : breakSt === 'done' ? tr('hotovo', 'done') : null}><BreakPanel /></Section>
      </div>
      <Stale />
      <Status />
      <Footer />
    </aside>
  );
}

/** Přepínač jazyka rozhraní (čeština / angličtina). */
function LangSwitch() {
  const lang = useApp((s) => s.lang);
  return (
    <div className="lang-switch" role="radiogroup" aria-label="Jazyk / Language">
      {[['cs', 'CZ', 'Čeština'], ['en', 'EN', 'English']].map(([k, label, title]) => (
        <button key={k} className={lang === k ? 'on' : ''} aria-checked={lang === k} role="radio" title={title} lang={k} onClick={() => engine.setLang(k)}>{label}</button>
      ))}
    </div>
  );
}

/** Scénář: odkaz ke sdílení, uložení a načtení souboru. */
function ScenarioBar() {
  const hasDam = useApp((s) => !!s.res);
  const file = useRef(null);
  return (
    <div className="scenario-bar">
      <button className="ghost" disabled={!hasDam} onClick={engine.copyLink} title={tr('Zkopíruje odkaz s hrází, parametry, hladinou a body – po otevření se scénář sám přepočítá', 'Copies a link with the dam, parameters, level and points – the scenario recomputes itself when opened')}>🔗 {tr('Odkaz', 'Link')}</button>
      <button className="ghost" disabled={!hasDam} onClick={engine.exportScenario} title={tr('Uloží scénář do souboru JSON', 'Saves the scenario to a JSON file')}>{tr('Uložit scénář', 'Save scenario')}</button>
      <button className="ghost" onClick={() => file.current.click()} title={tr('Načte scénář ze souboru JSON', 'Loads a scenario from a JSON file')}>{tr('Načíst…', 'Open…')}</button>
      <input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files[0]; if (f) engine.importScenario(f); e.target.value = ''; }} />
    </div>
  );
}

/** Osa nebo nastavení hráze se změnily, výsledky v krocích 2–5 platí pro předchozí. */
function Stale() {
  const stale = useApp(isStale), busy = useApp((s) => s.computing || s.drawing || s.breakState === 'running');
  if (!stale || busy) return null;
  return (
    <div className="stale" role="status">
      <span>{tr('Hráz se od výpočtu změnila. Výsledky platí pro předchozí.', 'The dam has changed since the computation. The results are for the previous one.')}</span>
      <div className="row">
        <button className="primary-sm" onClick={engine.compute}>{tr('Přepočítat zátopu', 'Recompute the flood')}</button>
        <button className="ghost" onClick={engine.restoreDesign}>{tr('Vrátit změny', 'Undo changes')}</button>
      </div>
    </div>
  );
}

function Status() {
  const st = useApp((s) => s.status);
  return (
    <div className={`status ${st.kind}`} role="status" aria-live="polite">
      {st.kind === 'busy' && <Spinner />} {say(st.text)}
    </div>
  );
}

function Footer() {
  const cache = useApp((s) => s.cache);
  return (
    <footer className="foot">
      <p className="hint">{tr('Orientační model pro vizualizaci, nikoli projekční podklad.', 'An indicative model for visualisation, not a basis for design.')}</p>
      <div className="foot-links">
        <button className="link" onClick={() => store.set({ about: true })}>{tr('O aplikaci, zdroje dat a algoritmy', 'About, data sources and algorithms')}</button>
        <a href={`https://github.com/richardLipka/prehrady/releases/tag/v${__VERSION__}`} target="_blank" rel="noopener">{tr('Verze', 'Version')} {__VERSION__.replace(/\.0$/, '')}</a>
        <a href="https://github.com/richardLipka/prehrady" target="_blank" rel="noopener">{tr('Zdrojový kód', 'Source code')}</a>
        <a href={`${BASE}LICENSE.txt`} target="_blank" rel="noopener">{tr('Licence MIT', 'MIT licence')}</a>
      </div>
      <div className="foot-author">
        © 2026 <a href="https://home.zcu.cz/~lipka/" target="_blank" rel="noopener">Richard Lipka</a>, {tr('Katedra informatiky a výpočetní techniky, FAV ZČU v Plzni', 'Department of Computer Science and Engineering, Faculty of Applied Sciences, University of West Bohemia, Pilsen')}
      </div>
      <div className="logos">
        <a href="https://www.kiv.zcu.cz/" target="_blank" rel="noopener" title={tr('Katedra informatiky a výpočetní techniky', 'Department of Computer Science and Engineering')} className="logo-kiv"><img src={`${BASE}img/kiv-logo.svg`} alt="FAV" /><img src={`${BASE}img/kiv-department.svg`} alt={tr('Katedra informatiky a výpočetní techniky', 'Department of Computer Science and Engineering')} /></a>
        <a href="https://fav.zcu.cz/" target="_blank" rel="noopener" title={tr('Fakulta aplikovaných věd ZČU', 'Faculty of Applied Sciences, University of West Bohemia')}><img src={`${BASE}img/fav-logo.svg`} alt={tr('Fakulta aplikovaných věd Západočeské univerzity v Plzni', 'Faculty of Applied Sciences, University of West Bohemia in Pilsen')} /></a>
      </div>
      {cache && (
        <p className="hint cache">
          {tr('Mezipaměť výškových dat', 'Elevation data cache')}: {fmt(cache.count)} {tr('dlaždic', 'tiles')}, {fmt(cache.bytes / 1e6)} / {fmt(cache.limit / 1e6)} MB ·{' '}
          <button className="link" onClick={engine.clearCache}>{tr('vymazat', 'clear')}</button>
        </p>
      )}
    </footer>
  );
}
