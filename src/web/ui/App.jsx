// Kořen rozhraní: mapa vlevo, postupový panel vpravo, ovládání nad mapou, zápatí.
import { useEffect, useRef, useState } from 'react';
import { useApp, store } from '../store.js';
import { engine, fmt } from '../engine.js';
import { Field, Spinner } from './common.jsx';
import { Section } from './common.jsx';
import { DamPanel, ReservoirPanel, ImpactsPanel, FillPanel, BreakPanel } from './panels.jsx';
import { About } from './About.jsx';

const BASE = import.meta.env.BASE_URL;

export function App() {
  return (
    <div className="app">
      <MapArea />
      <Panel />
      <About />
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
      <Legend />
      <Player />
      <View3D />
    </div>
  );
}

function MapTools() {
  const probeMode = useApp((s) => s.probeMode);
  const nProbes = useApp((s) => s.nProbes);
  const open = useApp((s) => s.v3.open);
  if (open) return null;
  return (
    <div className="map-tools">
      <button onClick={engine.open3D} title="Zobrazí aktuální výřez mapy ve 3D (terén, voda, hráz)">3D pohled</button>
      <button className={probeMode ? 'on' : ''} onClick={() => engine.setProbeMode(!probeMode)} title="Kliknutím do mapy připnete bod s hloubkou; kliknutím na bod jej smažete">
        📍 Připínat body
      </button>
      {nProbes > 0 && <button onClick={engine.clearProbes} title="Smaže všechny připnuté body">Smazat body ({nProbes})</button>}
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
      <b>Sonda hloubky</b>
      <div dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  );
}

function Legend() {
  const lg = useApp((s) => s.legend);
  if (!lg) return null;
  return (
    <div className="map-legend">
      <b>{lg.title}</b>
      {lg.stops.map(([c, t]) => <div key={t}><i style={{ background: typeof c === 'string' ? c : `rgba(${c[0]},${c[1]},${c[2]},${c[3] / 255})` }} />{t}</div>)}
    </div>
  );
}

function Player() {
  const p = useApp((s) => s.player);
  if (!p.visible) return null;
  const min = (t) => `${fmt(t / 60)} min`;
  return (
    <div className="player">
      <button className="play" onClick={engine.togglePlayback} title="Přehrát / pozastavit (mezerník)" aria-label={p.playing ? 'Pozastavit' : 'Přehrát'}>{p.playing ? '❚❚' : '▶'}</button>
      <input type="range" min={p.t0} max={p.t1} step="any" value={p.t} onChange={(e) => engine.seek(+e.target.value)} aria-label="Čas vlny" />
      <span className="tlabel">{min(p.t)} / {min(p.t1)}</span>
      <Field k="speed" label="" help="Rychlost přehrávání (minut simulace za sekundu)"
        options={[['60', '1×', '1 min/s'], ['180', '3×', '3 min/s'], ['600', '10×', '10 min/s'], ['1800', '30×', '30 min/s']]} />
      <Field k="loop" type="checkbox" label="smyčka" />
    </div>
  );
}

function View3D() {
  const v3 = useApp((s) => s.v3);
  const exag = useApp((s) => s.params.v3exag);
  const probeMode = useApp((s) => s.probeMode);
  const host = useRef(null), labels = useRef(null);
  useEffect(() => { engine.attach3D(host.current, labels.current); }, []);
  return (
    <div className="view3d" hidden={!v3.open}>
      <div className="v3-bar">
        <b>3D pohled</b>
        <label>Převýšení <input type="range" min="1" max="10" step="0.5" value={exag} onChange={(e) => { store.set((s) => ({ params: { ...s.params, v3exag: e.target.value } })); engine.setExaggeration(+e.target.value); }} /> <span className="v3-exag">{exag}×</span></label>
        <Field k="v3base" label="" help="Podklad terénu" onChange={engine.set3DTexture}
          options={[['ZTM', 'mapa'], ['ORTOFOTO', 'ortofoto'], ['', 'bez podkladu']]} />
        <Field k="v3water" label="" help="Zobrazená voda" onChange={engine.update3DWater}
          options={[['auto', 'nádrž / vlna'], ['reservoir', 'před průlomem', 'nádrž před průlomem'], ['none', 'bez vody']]} />
        <Field k="v3rivers" type="checkbox" label="přítoky" onChange={engine.set3DOverlays} />
        <button className={`ghost${probeMode ? ' on' : ''}`} onClick={() => engine.setProbeMode(!probeMode)} title="Kliknutím do 3D připnete bod s hloubkou">📍 Připínat body</button>
        <button className="ghost" onClick={engine.open3D} title="Načte výřez podle aktuálního zobrazení 2D mapy">Výřez z mapy</button>
        <span className="grow" />
        <button onClick={engine.close3D} title="Esc">✕ Zpět na mapu</button>
      </div>
      <div className="v3-canvas" ref={host}>
        <div className="v3-labels" ref={labels} />
        <div className="v3-probe">{v3.probeHtml ? <span dangerouslySetInnerHTML={{ __html: v3.probeHtml }} /> : <><b>Sonda</b> – najeďte kurzorem na terén nebo vodu.</>}</div>
        <div className="v3-help">Táhnutí: otáčení · pravé tlačítko: posun · kolečko: přiblížení</div>
      </div>
      <div className="v3-info">{v3.info}</div>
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
  const lock = 'Nejprve spočítejte zátopu nebo načtěte existující nádrž (krok 1).';
  return (
    <aside className="panel">
      <header className="panel-head">
        <h1>Přehrady ČR</h1>
        <p className="sub">Zátopa, plnění a protržení hypotetické i existující hráze</p>
        <ScenarioBar />
      </header>
      <div className="steps">
        <Section n={1} title={isExisting ? 'Hráz – existující nádrž' : 'Hráz'} open={open[1]} onToggle={() => tog(1)}><DamPanel /></Section>
        <Section n={2} title="Nádrž" locked={!hasRes} lockedHint={lock} open={open[2]} onToggle={() => tog(2)}><ReservoirPanel /></Section>
        <Section n={3} title="Co se zaplaví" locked={!hasRes} lockedHint={lock} open={open[3]} onToggle={() => tog(3)}><ImpactsPanel /></Section>
        <Section n={4} title="Přítok a plnění" locked={!hasRes} lockedHint={lock} open={open[4]} onToggle={() => tog(4)}><FillPanel /></Section>
        <Section n={5} title="Protržení hráze" locked={!hasRes} lockedHint={lock} open={open[5]} onToggle={() => tog(5)}
          badge={breakSt === 'running' ? 'běží' : breakSt === 'paused' ? 'pozastaveno' : breakSt === 'done' ? 'hotovo' : null}><BreakPanel /></Section>
      </div>
      <Status />
      <Footer />
    </aside>
  );
}

/** Scénář: odkaz ke sdílení, uložení a načtení souboru. */
function ScenarioBar() {
  const hasDam = useApp((s) => !!s.res);
  const file = useRef(null);
  return (
    <div className="scenario-bar">
      <button className="ghost" disabled={!hasDam} onClick={engine.copyLink} title="Zkopíruje odkaz s hrází, parametry, hladinou a body – po otevření se scénář sám přepočítá">🔗 Odkaz</button>
      <button className="ghost" disabled={!hasDam} onClick={engine.exportScenario} title="Uloží scénář do souboru JSON">Uložit scénář</button>
      <button className="ghost" onClick={() => file.current.click()} title="Načte scénář ze souboru JSON">Načíst…</button>
      <input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files[0]; if (f) engine.importScenario(f); e.target.value = ''; }} />
    </div>
  );
}

function Status() {
  const st = useApp((s) => s.status);
  return (
    <div className={`status ${st.kind}`} role="status" aria-live="polite">
      {st.kind === 'busy' && <Spinner />} {st.text}
    </div>
  );
}

function Footer() {
  const cache = useApp((s) => s.cache);
  return (
    <footer className="foot">
      <p className="hint">Orientační model pro vizualizaci, nikoli projekční podklad.</p>
      <div className="foot-links">
        <button className="link" onClick={() => store.set({ about: true })}>O aplikaci, zdroje dat a algoritmy</button>
        <a href="https://github.com/richardLipka/prehrady" target="_blank" rel="noopener">Zdrojový kód</a>
        <a href={`${BASE}LICENSE.txt`} target="_blank" rel="noopener">Licence MIT</a>
      </div>
      <div className="foot-author">
        © 2026 <a href="https://home.zcu.cz/~lipka/" target="_blank" rel="noopener">Richard Lipka</a>, Katedra informatiky a výpočetní techniky, FAV ZČU v Plzni
      </div>
      <div className="logos">
        <a href="https://www.kiv.zcu.cz/" target="_blank" rel="noopener" title="Katedra informatiky a výpočetní techniky" className="logo-kiv"><img src={`${BASE}img/kiv-logo.svg`} alt="FAV" /><img src={`${BASE}img/kiv-department.svg`} alt="Katedra informatiky a výpočetní techniky" /></a>
        <a href="https://fav.zcu.cz/" target="_blank" rel="noopener" title="Fakulta aplikovaných věd ZČU"><img src={`${BASE}img/fav-logo.svg`} alt="Fakulta aplikovaných věd Západočeské univerzity v Plzni" /></a>
      </div>
      {cache && (
        <p className="hint cache">
          Mezipaměť výškových dat: {fmt(cache.count)} dlaždic, {fmt(cache.bytes / 1e6)} / {fmt(cache.limit / 1e6)} MB ·{' '}
          <button className="link" onClick={engine.clearCache}>vymazat</button>
        </p>
      )}
    </footer>
  );
}
