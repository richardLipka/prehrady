// Panely postupu: 1 hráz → 2 nádrž → 3 dopady → 4 přítok a plnění → 5 protržení.
import { Fragment, useMemo, useState } from 'react';
import { useApp, store } from '../store.js';
import { engine, fmt, fmtDur, tribColor } from '../engine.js';
import { atLevel } from '../../core/reservoir.js';
import { HAZARD_CLASSES } from '../../core/hazard.js';
import { lineChart, histogram, profileChart } from '../charts.js';
import { Chart, Field, Choice, Stats, Warn, Spinner, Impacts } from './common.jsx';

const plural = (n, one, few, many) => (n === 1 ? one : n > 1 && n < 5 ? few : many);
const Kbd = ({ children }) => <kbd>{children}</kbd>;

// ================================================================ 1 · hráz
export function DamPanel() {
  const tab = useApp((s) => s.tab);
  return (
    <>
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'new'} className={tab === 'new' ? 'on' : ''} onClick={() => store.set({ tab: 'new' })}>Navrhnout novou hráz</button>
        <button role="tab" aria-selected={tab === 'existing'} className={tab === 'existing' ? 'on' : ''} onClick={() => store.set({ tab: 'existing' })}>Existující nádrž</button>
      </div>
      {tab === 'new' ? <NewDam /> : <ExistingDam />}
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
          <b>Kreslení osy hráze</b> – klikejte do mapy napříč údolím.
          <div className="keys"><Kbd>dvojklik</Kbd>/<Kbd>Enter</Kbd> dokončit · <Kbd>Backspace</Kbd> zpět · <Kbd>Esc</Kbd> zrušit</div>
          <div className="row">
            <button className="primary-sm" onClick={() => engine.finishDrawing()} disabled={nPts < 2}>Dokončit ({nPts} {plural(nPts, 'bod', 'body', 'bodů')})</button>
            <button className="ghost" onClick={engine.undoPoint} disabled={!nPts}>Zpět bod</button>
            <button className="ghost" onClick={engine.cancelDrawing}>Zrušit</button>
          </div>
        </div>
      ) : (
        <>
          <p className="hint">Najděte v mapě údolí a nakreslete osu hráze. Konce hráze musí sahat do svahů nad úroveň koruny.</p>
          <div className="row">
            <button onClick={engine.startDrawing}>{nPts >= 2 ? 'Nakreslit znovu' : 'Nakreslit hráz'}</button>
            {nPts > 0 && <button className="ghost" onClick={engine.clearDam}>Smazat</button>}
          </div>
        </>
      )}
      <div className="grid2">
        <Field k="height" label="Výška hráze nad patou [m]" type="number" min="2" max="150" step="0.5" onChange={engine.paramsChanged} help="Výška koruny nad nejnižším bodem terénu v ose" />
        <Field k="freeboard" label="Bezpečnostní převýšení [m]" type="number" min="0" max="10" step="0.1" onChange={engine.paramsChanged} help="Rozdíl koruny a výchozí hladiny" />
        <Field k="res" label="Rozlišení DMR" onChange={engine.paramsChanged} help="Jemnější rozlišení je přesnější, ale výpočet trvá déle"
          options={[['2', '2 m', 'DMR 5G – přesné, pomalejší'], ['5', '5 m', 'DMR 4G'], ['10', '10 m', 'rychlý náhled']]} />
        <Field k="side" label="Strana nádrže" help="Automaticky podle směru toku DIBAVOD, jinak podle terénu"
          options={[['auto', 'auto', 'podle směru toku, jinak terénu'], ['1', 'vlevo', 'vlevo od osy (ve směru kreslení)'], ['-1', 'vpravo', 'vpravo od osy (ve směru kreslení)']]} />
      </div>
      <Profile />
      <button className="primary" disabled={nPts < 2 || drawing || computing || breakRunning} onClick={engine.compute}>
        {computing ? <><Spinner /> Počítám zátopu…</> : hasRes ? 'Přepočítat zátopu' : 'Spočítat zátopu'}
      </button>
      {nPts < 2 && !drawing && <p className="hint center">Nejprve nakreslete hráz (alespoň 2 body).</p>}
    </>
  );
}

function Profile() {
  const p = useApp((s) => s.profile);
  const fb = useApp((s) => s.params.freeboard);
  if (!p) return null;
  if (p.error) return <Warn level="error">{p.error}</Warn>;
  const { prof, an, fixed } = p;
  if (!an.segments.length) return null;
  return (
    <div className="profile">
      <div className="prof-sum">
        Pata <b>{fmt(an.zFoot, 1)}</b> · koruna <b>{fmt(an.crestLevel, 1)}</b> m n. m. · osa {fmt(prof.at(-1).s)} m, v koruně {fmt(an.crestLength)} m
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
      <p className="hint">Osa hráze ze ZABAGED, kóty a objemy z DIBAVOD A05. Laserový DMR nevidí pod hladinu – dno se dopočte jako syntetická batymetrie kalibrovaná na oficiální objem.</p>
      <input className="search" type="search" placeholder={list ? `Hledat mezi ${list.length} nádržemi (název nebo tok)…` : 'Načítám seznam…'} value={q} onChange={(e) => setQ(e.target.value)} disabled={!list} />
      <ul className="pick-list" role="listbox">
        {list && !hits.length && <li className="hint">Nic nenalezeno.</li>}
        {hits.slice(0, 200).map((n) => (
          <li key={n.id}>
            <button className={pending === n.id ? 'busy' : ''} onClick={() => engine.loadExisting(n)} disabled={!!pending}>
              <span className="pl-name">{n.label}{pending === n.id && <> <Spinner /></>}</span>
              <span className="pl-meta">{n.tok} · {fmt(n.volume, 1)} mil. m³</span>
            </button>
          </li>
        ))}
      </ul>
      {loaded && <p className="hint">Načteno: <b>{loaded}</b>. Pokračujte nádrží (2) nebo protržením (5).</p>}
    </>
  );
}

// ================================================================ 2 · nádrž
const SIDE = { spill: 'z terénu (kam voda neodteče)', 'terrain-tie': 'z terénu (výše položená strana) – ověřte' };
export function ReservoirPanel() {
  const r = useApp((s) => s.res);
  const level = useApp((s) => s.level);
  const warnings = useApp((s) => s.warnings);
  const sharpInfo = useApp((s) => s.sharpInfo);
  const fb = useApp((s) => s.params.freeboard);
  if (!r) return null;
  const at = atLevel(r.curve, level);
  const e = r.existing;
  const presets = e
    ? [['stálá', e.official.kota_stal], ['zásobní', e.official.kota_zas], ['ovl. retence', e.official.kota_ovl]]
    : [['koruna − převýšení', r.crestLevel - +fb], ['max. bez přelivu', r.maxLevel]];
  return (
    <>
      {warnings.map((w, i) => <Warn key={i} level={w.level}>{w.text}</Warn>)}
      {e && (
        <div className="exist-info">
          <b>{e.nazev}</b> ({e.tok}) – {e.typ ?? ''}, hráz {fmt(e.vyska, 1)} m
          <Stats rows={[
            ['Hladina v DMR (sken)', `${fmt(e.zs, 2)} m n. m.`],
            ['Syntetické dno u hráze', `${fmt(e.bed, 1)} m n. m. (hloubka ${fmt(e.fit.Dd, 1)} m, b = ${fmt(e.fit.b, 2)})`],
          ]} />
          <ExistingCompare r={r} e={e} />
        </div>
      )}
      <div className="level">
        <div className="level-head">
          <span>Hladina</span>
          <input type="number" step="0.05" value={level.toFixed(2)} min={r.minLevel} max={r.maxLevel} onChange={(ev) => engine.setLevel(+ev.target.value)} aria-label="Hladina [m n. m.]" />
          <span>m n. m.</span>
        </div>
        <input type="range" step="0.05" min={r.minLevel} max={r.maxLevel} value={level} onChange={(ev) => engine.setLevel(+ev.target.value)} aria-label="Hladina" />
        <div className="chips">
          {presets.filter(([, v]) => v != null && isFinite(v)).map(([t, v]) => (
            <button key={t} className="chip" onClick={() => engine.setLevel(v)} title={`${fmt(v, 2)} m n. m.`}>{t}</button>
          ))}
        </div>
      </div>
      <Field k="sharp" type="checkbox" label="Ostrý okraj podle DMR 5G (2 m) a břehová čára" onChange={engine.setSharp} />
      {sharpInfo && <p className="hint">Okraj zpřesněn ({sharpInfo.src}): plocha {fmt(sharpInfo.area / 1e4, 1)} ha.</p>}
      <Stats rows={[
        [e ? 'Dno u hráze (syntetické)' : 'Pata hráze (koryto)', `${fmt(r.zFoot, 2)} m n. m.`],
        ['Koruna hráze', `${fmt(r.crestLevel, 2)} m n. m.`],
        ['Max. hladina bez přelivu', `${fmt(r.maxLevel, 2)} m n. m.`],
        ['Hloubka u hráze', `${fmt(level - r.zFoot, 1)} m`],
        ['Zatopená plocha', `${fmt(at.area / 1e4, 1)} ha`],
        ['Objem nádrže', `${fmt(at.volume / 1e6, 3)} mil. m³`],
        ['Délka hráze v koruně', `${fmt(r.dam.crestLength)} m`],
        !e && ['Objem sypané hráze (orient.)', `${fmt(r.dam.fillVolume / 1e6, 2)} mil. m³`],
        !e && ['Strana nádrže', r.sideMethod === 'flow' ? `proti proudu${r.flowName ? ` (${r.flowName})` : ''} – směr toku DIBAVOD` : SIDE[r.sideMethod] ?? 'zadaná ručně'],
      ]} />
      <h3>Čára zatopených ploch a objemů</h3>
      <Chart deps={[r, level]} draw={(el) => lineChart(el, {
        x: r.curve.h, xLabel: 'hladina [m n. m.]', marker: level, xFmt: (v) => fmt(v),
        series: [
          { y: r.curve.area.map((a) => a / 1e4), color: '#2a9d8f', label: 'plocha [ha]', points: e && officialPoints(e).area },
          { y: r.curve.volume.map((v) => v / 1e6), color: '#1f63c6', label: 'objem [mil. m³]', axis: 'right', points: e && officialPoints(e).volume },
        ],
        pointsLabel: e ? 'údaje A05 (DIBAVOD)' : null,
      })} />
      <div className="row">
        <button className="ghost" onClick={engine.exportCsv}>⬇ Čára H–A–V (CSV)</button>
        <button className="ghost" onClick={engine.exportGeojson}>⬇ Zátopa (GeoJSON)</button>
      </div>
    </>
  );
}

// ---- existující nádrž: načtené údaje (DIBAVOD A05, ZABAGED) vs. vypočtené modelem
/** Oficiální body čáry H–A–V: kumulativní objemy a plochy při kótách prostorů. */
function officialLevels(e) {
  // body po fyzikálním výkladu A05 (src/core/a05.js): správný význam objemů, nespolehlivé označeny
  if (e.a05?.points) {
    const name = { stal: 'stálé nadržení', zas: 'zásobní prostor', ovl: 'ovl. retence' };
    return e.a05.points.map((p) => ({ k: name[p.key], L: p.level, V: p.volume != null ? p.volume / 1e6 : null, A: p.area != null ? p.area / 1e4 : null, badV: !p.volumeOk, badA: !p.areaOk }))
      .filter((q) => q.V != null || q.A != null);
  }
  const o = e.official;
  const vz = o.obj_stal != null && o.obj_zas != null ? o.obj_stal + o.obj_zas : null;
  return [
    { k: 'stálé nadržení', L: o.kota_stal, V: o.obj_stal, A: o.pl_stal },
    { k: 'zásobní prostor', L: o.kota_zas, V: vz, A: o.pl_zas },
    { k: 'ovl. retence', L: o.kota_ovl, V: o.obj_celk, A: o.pl_ovl },
  ].filter((q) => q.L != null && (q.V != null || q.A != null));
}
function officialPoints(e) {
  const lv = officialLevels(e);
  return {
    area: lv.filter((q) => q.A).map((q) => [q.L, q.A, `${q.k}: ${fmt(q.A, 1)} ha při ${fmt(q.L, 2)} m n. m. (A05)`]),
    volume: lv.filter((q) => q.V).map((q) => [q.L, q.V, `${q.k}: ${fmt(q.V, 3)} mil. m³ při ${fmt(q.L, 2)} m n. m. (A05)`]),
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
  const pctTxt = (d) => (d == null ? '' : `${d >= 0 ? '+' : ''}${fmt(d, 1)} %`);
  const calibrated = (q) => Math.abs(q.L - e.ref.level) < 0.01 && q.V != null && Math.abs(q.V * 1e6 - e.ref.volume) < 1;
  const rows = [];
  for (const q of officialLevels(e)) {
    const ok = inRange(q.L), m = ok ? atLevel(r.curve, q.L) : null;
    const note = !ok ? (q.L > r.maxLevel ? `nad max. hladinou modelu ${fmt(r.maxLevel, 2)}` : 'pod dnem modelu') : null;
    if (q.V != null) {
      const mv = m ? m.volume / 1e6 : null, d = diff(mv, q.V);
      rows.push({ g: `${q.k} (${fmt(q.L, 2)} m n. m.)`, k: 'objem', a: `${fmt(q.V, 3)} mil. m³`, m: mv != null ? `${fmt(mv, 3)} mil. m³` : '–', d: q.badV ? null : d, note: q.badV ? 'údaj A05 v rozporu s ostatními kótami a plochami – nehodnotí se' : note ?? (calibrated(q) ? 'kalibrace dna' : null) });
    }
    if (q.A != null) {
      const ma = m ? m.area / 1e4 : null, d = diff(ma, q.A);
      rows.push({ g: q.V == null ? `${q.k} (${fmt(q.L, 2)} m n. m.)` : null, k: 'plocha', a: `${fmt(q.A, 1)} ha`, m: ma != null ? `${fmt(ma, 1)} ha` : '–', d: q.badA ? null : d, note: q.badA ? 'plocha A05 v rozporu s plochami při ostatních kótách' : note });
    }
  }
  if (e.waterPolyArea) {
    const m = inRange(e.zs) ? atLevel(r.curve, e.zs + 0.01).area / 1e4 : null;
    rows.push({ g: `hladina při skenování (${fmt(e.zs, 2)} m n. m.)`, k: 'plocha – vodní plocha ZABAGED', a: `${fmt(e.waterPolyArea / 1e4, 1)} ha`, m: m != null ? `${fmt(m, 1)} ha` : '–', d: diff(m, e.waterPolyArea / 1e4) });
  }
  if (o.vyska_hraze) {
    const mh = r.crestLevel - r.zFoot;
    rows.push({ g: 'hráz', k: 'výška (koruna − dno u hráze)', a: `${fmt(o.vyska_hraze, 1)} m`, m: `${fmt(mh, 1)} m`, d: diff(mh, o.vyska_hraze), note: 'koruna z DMR, dno odhad' });
  }
  if (o.delka_hraze) rows.push({ g: o.vyska_hraze ? null : 'hráz', k: 'délka v koruně', a: `${fmt(o.delka_hraze)} m`, m: `${fmt(r.dam.crestLength)} m`, d: diff(r.dam.crestLength, o.delka_hraze), note: 'osa ZABAGED' });
  if (!e.a05 && o.kota_stal != null && o.kota_stal === o.kota_zas) rows[0] && (rows[0].note = `${rows[0].note ? `${rows[0].note}; ` : ''}kóta stálého nadržení v A05 je shodná se zásobní – údaj zřejmě chybný`);
  if (o.kota_zas != null) rows.push({ g: 'hladina', k: 'kóta zás. prostoru vs. hladina v DMR', a: `${fmt(o.kota_zas, 2)} m n. m.`, m: `${fmt(e.zs, 2)} m n. m.`, d: null, note: `${e.zs >= o.kota_zas ? '+' : ''}${fmt(e.zs - o.kota_zas, 2)} m (stav při skenování)` });
  return (
    <div className="compare">
      <h3>Načtené údaje a výpočet</h3>
      <table className="obj-table cmp-table">
        <thead><tr><th>veličina</th><th title="DIBAVOD A05 / ZABAGED">načteno</th><th>model</th><th>rozdíl</th></tr></thead>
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
      {e.a05?.notes?.length > 0 && <ul className="hint">{e.a05.notes.map((t, i) => <li key={i}>Údaje A05: {t}.</li>)}</ul>}
      {e.fit?.shape && <p className="hint">Tvar dna: {e.fit.shape === 'river' ? 'nejhlubší místo řezu na ose toku ZABAGED' : 'nejhlubší místo uprostřed vodní plochy'}, podélný exponent a = {fmt(e.fit.a, 2)}, příčný b = {fmt(e.fit.b, 2)}, hloubka u hráze {fmt(e.fit.Dd, 1)} m{e.bathySource ? ' (parametry z dávkového zpracování)' : ''}.</p>}
      <p className="hint">Objem „{e.ref.what}“ slouží ke kalibraci syntetického dna (shoda je vynucená); ostatní řádky jsou nezávislá kontrola. Plochy a objemy nad hladinou při skenování počítá model přímo z DMR, pod ní z odhadnutého dna. Body A05 jsou vyznačeny i v grafu čáry H–A–V.</p>
    </div>
  );
}

// ================================================================ 3 · dopady
export function ImpactsPanel() {
  const v = useApp((s) => s.impacts);
  return (
    <>
      <p className="hint">Budovy RÚIAN a katastry obcí, které leží v zátopě při zvolené hladině.</p>
      <Impacts v={v} label="Zjistit budovy a obce (RÚIAN)" onRun={engine.impacts} />
    </>
  );
}

// ================================================================ 4 · přítok a plnění
export function FillPanel() {
  const ws = useApp((s) => s.ws);
  const wsError = useApp((s) => s.wsError);
  const analogs = useApp((s) => s.analogs);
  const station = useApp((s) => s.params.station);
  const fill = useApp((s) => s.fill);
  const busy = useApp((s) => s.fillBusy);
  const st = analogs[+station];
  return (
    <>
      {wsError ? <Warn>{wsError}</Warn> : !ws ? <p className="hint"><Spinner /> Hledám povodí a vodoměrné stanice…</p>
        : ws.none ? <p className="hint">Profil leží mimo připravená povodí ČHMÚ – zadejte plochu povodí ručně.</p>
          : <p className="hint">Povodí ČHMÚ <b>{ws.chp}</b> ({ws.tok ?? '–'}): plocha k profilu ≈ <b>{fmt(ws.area.est, 1)} km²</b> ({fmt(ws.area.min, 1)}–{fmt(ws.area.max, 1)}).</p>}
      <Tributaries />
      <h3>Plnění nádrže</h3>
      <div className="grid2">
        <Field k="station" label="Analogová stanice ČHMÚ" onChange={engine.stationChanged} help="Průtoky se přenesou poměrem ploch povodí. ★ = stanice přímo v povodí nádrže">
          {!analogs.length && <option value="0">…</option>}
          {analogs.map((s, i) => <option key={s.id} value={i}>{s.inBasin ? '★ ' : ''}{s.nazev} ({s.tok}), {fmt(s.plocha, 0)} km², {fmt(s.distKm, 0)} km{s.daily ? '' : ' – bez denní řady'}</option>)}
        </Field>
        <Field k="area" label="Plocha povodí v profilu [km²]" type="number" step="0.1" onChange={engine.areaChanged} />
        <Field k="mzp" label="MZP – odtok při plnění [m³/s]" type="number" step="0.001" onChange={engine.mzpChanged} help="Minimální zůstatkový průtok pod hrází; výchozí hodnota z Q355" />
        <Field k="evap" label="Výpar z hladiny [mm/rok]" type="number" step="10" />
      </div>
      {fill && (
        <Stats rows={[
          ['Qa stanice / v profilu', `${fmt(fill.qaStation, 3)} / ${fmt(fill.qaSite, 3)} m³/s`],
          ['Q355 v profilu', `${fmt(fill.q355, 3)} m³/s`],
          ['Doba plnění z průměru (Qa − MZP)', `${fmt(fill.days)} dní`],
        ]} />
      )}
      <button className="primary" onClick={engine.simulateFill} disabled={!st || busy || st.daily === false}>
        {busy ? <><Spinner /> Simuluji…</> : 'Simulovat plnění z denní řady ČHMÚ'}
      </button>
      {st && st.daily === false && <p className="hint center">Pro tuto stanici není denní řada k dispozici – zvolte jinou.</p>}
      {fill?.stats && (
        <>
          <Stats rows={[
            [`Simulací (start každý měsíc od ${fill.stats.start})`, fill.stats.runs],
            ['Medián doby plnění', `${fmt(fill.stats.median)} dní`],
            ['90 % případů do', `${fmt(fill.stats.p90)} dní`],
            ['Nejkratší / nejdelší', `${fmt(fill.stats.min)} / ${fmt(fill.stats.max)} dní`],
            ['Nenaplněno do konce řady', fill.stats.unfilled],
          ]} />
          <Chart deps={[fill.hist]} draw={(el) => histogram(el, fill.hist, { xLabel: 'doba plnění [dny]' })} />
        </>
      )}
    </>
  );
}

function Tributaries() {
  const t = useApp((s) => s.trib);
  const sel = useApp((s) => s.tribSel);
  if (!t) return null;
  if (t.loading) return <p className="hint"><Spinner /> {t.loading}</p>;
  if (t.error) return <p className="hint">{t.error}</p>;
  const { sum, qs } = t;
  const ctx = { sum, qs, sel, minA: Math.max(0.5, sum.total * 0.003) };
  return (
    <>
      <h3>Vodní toky v povodí nádrže</h3>
      <p className="hint">
        Hráz přehrazuje tok <b>{t.main}</b>{t.crossing ? '' : ` (osa síť nekříží, nejbližší úsek ${fmt(t.dist)} m)`}.
        Povodí podle DIBAVOD <b>{fmt(t.total, 1)} km²</b>{t.wsArea ? ` (ČHMÚ ${fmt(t.wsArea, 1)} km²)` : ''}, {t.count} toků ({t.named} pojmenovaných), {fmt(t.totalLen / 1000, 0)} km koryt.
        {qs ? ` Průtoky přítoků ze specifického odtoku stanice ${t.qsStation} (${fmt(qs * 1000, 1)} l/s/km²).` : ''}
        {t.minOrder > 1 ? ` V mapě jen toky od ${t.minOrder}. řádu (Strahler).` : ''}
      </p>
      <div className="trib">
        <div className="t-row t-head"><span>tok – kliknutím ukáže v mapě</span><span>km</span><span>km²</span><span>%</span><span>Qa m³/s</span></div>
        <ul>{sum.roots.map((e) => <TribNode key={e.tok} e={e} depth={0} c={ctx} />)}</ul>
      </div>
      {t.stations.length ? (
        <details className="sub-details">
          <summary>Vodoměrné stanice v povodí ({t.stations.length})</summary>
          <Stats rows={t.stations.map((s) => [`${s.nazev} (${s.tok})`, `${fmt(s.plocha, 1)} km²${s.qa ? ` · Qa ${fmt(s.qa, 3)} m³/s` : ''}`])} />
        </details>
      ) : <p className="hint">V povodí není vodoměrná stanice ČHMÚ – průtoky se přenášejí z analogového povodí.</p>}
    </>
  );
}

function TribRow({ e, c }) {
  const { sum, qs, sel } = c;
  return (
    <span className={`t-row${e.tok === sum.main ? ' t-main' : ''}${sel === e.tok ? ' sel' : ''}`}>
      <span><i className="sw" style={{ background: tribColor(e, sum) }} />{e.name}</span>
      <span>{fmt(e.length / 1000, 1)}</span><span>{fmt(e.area, 1)}</span>
      <span>{fmt(100 * e.area / sum.total, e.area / sum.total < 0.1 ? 1 : 0)}</span>
      <span>{qs ? fmt(qs * e.area, e.area * qs < 1 ? 3 : 2) : '–'}</span>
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
          {rest.length > 0 && <li className="t-more">+ {rest.length} {plural(rest.length, 'menší přítok', 'menší přítoky', 'menších přítoků')} ({fmt(rest.reduce((a, k) => a + k.area, 0), 1)} km²)</li>}
        </ul>
      </details>
    </li>
  );
}

// ================================================================ 5 · protržení
const OBJ_FILTERS = [['vyz', 'významné'], ['obyt', 'obytné'], ['all', 'vše'], ['road', 'doprava']];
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
      <h3>Zasažené objekty {live && <span className="muted">– v čase {fmtDur(m.t)}</span>}</h3>
      <Stats rows={[
        ['Zasažené budovy (RÚIAN)', fmt(m.hit)],
        ...(live ? [['Právě pod vodou', fmt(m.wet)]] : []),
        ['Z toho významné objekty', fmt(m.vyznamne)],
        ['Přerušené silnice / železnice (> 0,3 m)', `${fmt(roads.filter((r) => r.kind === 'silnice').length)} / ${fmt(roads.filter((r) => r.kind === 'zeleznice').length)}`],
      ]} />
      {tiles?.pending > 0 && <p className="hint"><Spinner /> Dotahuji budovy pro nově zaplavené území ({tiles.pending} {plural(tiles.pending, 'dlaždice', 'dlaždice', 'dlaždic')} 1 × 1 km)…</p>}
      {tiles?.failed > 0 && <Warn>Budovy pro {tiles.failed} {plural(tiles.failed, 'dlaždici', 'dlaždice', 'dlaždic')} se nepodařilo stáhnout – počty mohou být nižší.</Warn>}
      <div className="row">
        <Choice value={flt} onChange={(v) => { setFlt(v); setLimit(50); }} options={OBJ_FILTERS.map(([k, t]) => [k, `${t} (${cnt(k)})`])} />
        <span className="grow" />
        <button className="ghost" onClick={engine.exportObjects} disabled={!list.length} title="Seznam zasažených objektů do CSV">CSV</button>
      </div>
      {flt === 'road' ? (roads.length ? (
        <table className="obj-table">
          <thead><tr><th>přerušeno</th><th>komunikace</th><th title="délka úseku s hloubkou nad 0,3 m">zaplaveno</th><th>max.</th></tr></thead>
          <tbody>
            {roads.map((r) => (
              <tr key={r.id} onClick={() => engine.focusObject(r)} className={r.cutNow && live ? 'wet' : ''} title="Zobrazit v mapě">
                <td>{fmtDur(r.t)}</td><td>{r.name}{r.typ && r.kind === 'silnice' ? <span className="muted"> {r.typ}</span> : ''}</td>
                <td>{r.length >= 1000 ? `${fmt(r.length / 1000, 1)} km` : `${fmt(r.length)} m`}</td><td>{fmt(r.maxD, 1)} m</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="hint">Žádná silnice I.–III. třídy ani železnice zatím není přerušena.</p>) : rows.length ? (
        <table className="obj-table">
          <thead><tr><th>čas</th><th>objekt</th><th>obec</th><th title="maximální hloubka u objektu">max.</th></tr></thead>
          <tbody>
            {rows.slice(0, limit).map((o) => (
              <tr key={o.id} onClick={() => engine.focusObject(o)} className={o.now > 0.05 && live ? 'wet' : ''} title="Zobrazit v mapě">
                <td>{fmtDur(o.t)}</td>
                <td>{o.typ}{o.name ? <> – <b>{o.name}</b></> : ''}{o.cp ? <span className="muted"> č. p. {o.cp}</span> : ''}</td>
                <td>{o.obec ?? '–'}</td>
                <td>{fmt(o.maxD, 1)} m</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="hint">{flt === 'vyz' ? 'Žádný významný objekt (škola, zdravotnictví, hasiči, úřad, kostel, infrastruktura…) zatím zasažen není.' : 'Zatím nic.'}</p>}
      {rows.length > limit && <button className="ghost" onClick={() => setLimit(limit + 100)}>Zobrazit další ({rows.length - limit})</button>}
      <p className="hint">Budovy v mapě: červeně pod vodou, oranžově již zasažené; fialový obrys = významný objekt. Druh objektu podle ZABAGED, využití a č. p. podle RÚIAN.</p>
    </div>
  );
}

/** Výtok z nádrže a pokles hladiny v čase (řada [t, Q, hladina] z 2D modelu). */
function Drawdown({ outflow }) {
  const lv = outflow.map((p) => p[2]).filter((v) => v != null && isFinite(v));
  const l0 = lv[0], l1 = lv[lv.length - 1];
  let qmax = 0, tq = 0;
  for (const [t, q] of outflow) if (q > qmax) { qmax = q; tq = t; }
  return (
    <>
      <Stats rows={[
        ['Max. výtok z nádrže (model)', `${fmt(qmax)} m³/s za ${fmtDur(tq)}`],
        ...(lv.length > 1 ? [['Hladina v nádrži', `${fmt(l0, 2)} → ${fmt(l1, 2)} m n. m. (pokles ${fmt(l0 - l1, 2)} m)`]] : []),
      ]} />
      <Chart deps={[outflow]} draw={(el) => lineChart(el, {
        x: outflow.map((p) => p[0] / 3600), xLabel: 'čas [h]',
        series: [
          { y: outflow.map((p) => p[1]), color: '#c4312b', label: 'výtok [m³/s]' },
          ...(lv.length > 1 ? [{ y: outflow.map((p) => p[2]), color: '#1f63c6', label: 'hladina [m n. m.]', axis: 'right', zero: false }] : []),
        ],
      })} />
    </>
  );
}

const VIEWS = [
  ['hmax', 'max. hloubka', 'Maximální hloubka během simulace'],
  ['vmax', 'max. rychlost', 'Maximální rychlost proudění'],
  ['hazard', 'ohrožení', 'Třídy ohrožení H1–H6 z hloubky, rychlosti a jejich součinu (AIDR 7-3)'],
  ['arrival', 'první zaplavení', 'Čas, kdy hloubka poprvé přesáhne 10 cm'],
  ['tpeak', 'kulminace', 'Čas nejvyšší hladiny – potom už voda jen klesá'],
  ['duration', 'doba zaplavení', 'Jak dlouho je místo pod vodou (> 10 cm)'],
  ['h', 'okamžitá', 'Hloubka v posledním spočteném okamžiku'],
  ['play', 'přehrávání', 'Animace vlny'],
];
/** Pásmo nejistoty: základní a dva mezní scénáře průlomu a drsnosti. */
function Uncertainty() {
  const en = useApp((s) => s.ensemble);
  const st = useApp((s) => s.breakState);
  if (st !== 'done') return null;
  if (!en) {
    return (
      <div className="uncert">
        <h3>Nejistota výsledku</h3>
        <p className="hint">Vzorce pro průlom mají velký rozptyl: šířka ±⅓ řádu, doba vzniku ±⅔ řádu, kulminace ±½ až 1 řád (Wahl 2004). Pásmo nejistoty dopočítá dva mezní scénáře se stejnou oblastí a délkou simulace.</p>
        <button onClick={engine.startEnsemble}>Spočítat pásmo nejistoty</button>
      </div>
    );
  }
  const rows = en.results ?? [];
  const COL = { fast: '#d7301f', base: '#555', slow: '#2b8cbe' };
  return (
    <div className="uncert">
      <h3>Nejistota výsledku</h3>
      {en.running && (
        <div className="progress" title="scénáře nejistoty">
          <div className="bar" style={{ width: `${100 * (en.k + (en.t ?? 0) / (en.tEnd || 1)) / (en.n || 1)}%` }} />
          <span>scénář {en.k + 1} / {en.n} · {fmtDur(en.t)}</span>
        </div>
      )}
      {rows.length > 0 && (
        <table className="obj-table unc-table">
          <thead><tr><th>scénář</th><th title="průměrná šířka průlomu / doba vzniku">průlom</th><th>Qmax</th><th>plocha</th><th>budovy</th><th title="první zasažená budova">první</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} title={r.note}>
                <td><i className="sw" style={{ background: COL[r.key] }} />{r.label}</td>
                <td>{isFinite(r.width) ? `${fmt(r.width)} m` : 'celá'} / {fmtDur(r.tf)}</td>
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
          x: rows[0].series.map((p) => p[0] / 3600), xLabel: 'čas [h]', height: 160,
          series: rows.map((r) => ({ y: rows[0].series.map((p) => { const q = r.series.find((x) => Math.abs(x[0] - p[0]) < 1); return q ? q[1] : null; }), color: COL[r.key], label: `výtok – ${r.label} [m³/s]` })),
        })} />
      )}
      <p className="hint">Mapy „nejistota rozlivu“ a „nejdřívější zaplavení“ jsou v přepínači zobrazení. Pásmo ukazuje citlivost na parametry průlomu a drsnosti, nikoli pravděpodobnost; nezahrnuje chyby DMR ani zjednodušení modelu (local-inertial podhodnocuje rychlost čela vlny v nadkritickém proudění).</p>
    </div>
  );
}

const UNC_VIEWS = [
  ['unc', 'nejistota rozlivu', 'Kde je zaplaveno ve všech scénářích a kde jen v nepříznivém'],
  ['arrmin', 'nejdřívější zaplavení', 'Nejkratší čas příchodu vody ze všech scénářů'],
];
/** Průběh hloubky a rychlosti v připnutém bodě. */
function ProbeSeries() {
  const ps = useApp((s) => s.probeSeries);
  const nProbes = useApp((s) => s.nProbes);
  if (!nProbes) return <p className="hint">Průběh v čase: zapněte „Připínat body“ (📍 v mapě) a klikněte na místo pod hrází.</p>;
  if (!ps) return null;
  const sel = ps.n > 1 && (
    <Choice value={ps.k} onChange={engine.selectProbeSeries} label="Bod" options={Array.from({ length: ps.n }, (_, k) => [k, `bod ${k + 1}`])} />
  );
  if (ps.outside) return <>{sel}<p className="hint">Bod {ps.k + 1} leží mimo oblast 2D modelu.</p></>;
  const d = ps.d, hz = d.hazard ? HAZARD_CLASSES[d.hazard - 1] : null;
  return (
    <div className="probe-series">
      <h3>Průběh v bodě {ps.k + 1}</h3>
      {sel}
      {ps.reservoir ? <p className="hint">Bod leží v nádrži – graf ukazuje pokles hladiny.</p> : d.arrival == null ? <p className="hint">Voda sem během simulace nedorazila (hloubka nepřesáhla 10 cm).</p> : (
        <Stats rows={[
          ['První zaplavení', fmtDur(d.arrival) + (d.range?.arrival ? ` (scénáře ${fmtDur(d.range.arrival[0])} – ${fmtDur(d.range.arrival[1])}${d.range.missing ? ', v některém nedorazí' : ''})` : '')],
          ['Kulminace (nejvyšší stav)', `${fmtDur(d.tPeak)} · ${fmt(d.peak, 2)} m${ps.z != null ? ` (${fmt(ps.z + d.peak, 2)} m n. m.)` : ''}`],
          ...(d.range ? [['Max. hloubka ve scénářích', `${fmt(d.range.peak[0], 2)} – ${fmt(d.range.peak[1], 2)} m`]] : []),
          ['Pokles pod 10 cm', d.stillWet ? 'během simulace nenastal' : fmtDur(d.end)],
          ['Doba zaplavení', fmtDur(d.duration)],
          ['Max. rychlost', `${fmt(d.vmax, 1)} m/s`],
          ...(hz ? [['Ohrožení', `${hz.k} – ${hz.text}`]] : []),
        ]} />
      )}
      <Chart deps={[ps]} draw={(el) => lineChart(el, {
        x: ps.t.map((t) => t / 3600), xLabel: 'čas [h]', height: 170,
        series: [
          { y: ps.h, color: '#1f63c6', label: 'hloubka [m]' },
          { y: ps.v, color: '#d7301f', label: 'rychlost [m/s]', axis: 'right' },
        ],
        marker: d.tPeak != null ? d.tPeak / 3600 : null,
      })} />
    </div>
  );
}
export function BreakPanel() {
  const st = useApp((s) => s.breakState);
  const info = useApp((s) => s.breakInfo);
  const bt = useApp((s) => s.breakT);
  const outflow = useApp((s) => s.outflow);
  const view = useApp((s) => s.params.view);
  const imp = useApp((s) => s.breakImpacts);
  const ensReady = useApp((s) => (s.ensemble?.results?.length ?? 0) > 1);
  const running = st === 'running';
  const has = st === 'paused' || st === 'done';
  return (
    <>
      <p className="hint">2D model mělké vody (local-inertial) pod hrází; průlom podle Froehlicha (2008).</p>
      <div className="grid2">
        <Field k="mode" label="Typ porušení" disabled={running}
          options={[['overtopping', 'přelití', 'sypaná hráz – přelití koruny'], ['piping', 'eroze', 'sypaná hráz – vnitřní eroze'], ['instant', 'okamžité', 'betonová hráz – okamžité porušení']]} />
        <Field k="res2d" label="Rozlišení 2D modelu" disabled={running} help="Hrubší síť počítá rychleji"
          options={[['10', '10 m'], ['20', '20 m'], ['40', '40 m']]} />
        <Field k="km" label="Dosah oblasti od hráze [km]" type="number" min="2" max="60" disabled={running} />
        <Field k="hours" label="Délka simulace [h]" type="number" min="0.5" max="48" step="0.5" />
      </div>
      <div className="row">
        <button className="danger grow" onClick={engine.startBreak} disabled={running}>{has ? 'Spustit znovu' : 'Spustit simulaci'}</button>
        <button className="ghost" onClick={engine.pauseResume} disabled={st === 'idle' || st === 'done'}>{st === 'paused' ? '▶ Pokračovat' : '❚❚ Pozastavit'}</button>
        <button className="ghost" onClick={engine.resetBreak} disabled={st === 'idle'} title="Smaže vodu z toku a vrátí zobrazení nádrže">Reset</button>
      </div>
      {running && bt && (
        <div className="progress" title="simulovaný čas">
          <div className="bar" style={{ width: `${Math.min(100, 100 * bt.t / bt.tEnd)}%` }} />
          <span>{fmt(bt.t / 60)} / {fmt(bt.tEnd / 60)} min · výpočet {fmt(bt.wall / 1000, 1)} s</span>
        </div>
      )}
      {info && (
        <Stats rows={[
          ['Objem vody Vw / výška hb', `${fmt(info.Vw / 1e6, 2)} mil. m³ / ${fmt(info.hb, 1)} m`],
          ['Šířka průlomu (Froehlich 2008)', isFinite(info.breach.avgWidth) ? `${fmt(info.breach.avgWidth)} m` : 'celá hráz'],
          ['Doba vzniku průlomu', `${fmt(info.breach.failureTime / 60)} min`],
          ...Object.entries(info.peaks).map(([k, v]) => [`Qmax – ${k}`, `${fmt(v)} m³/s`]),
        ]} />
      )}
      {has && (
        <div className="seg" role="radiogroup" aria-label="Zobrazení výsledku">
          {[...VIEWS, ...(ensReady ? UNC_VIEWS : [])].map(([k, t, tip]) => <button key={k} className={view === k ? 'on' : ''} title={tip} onClick={() => engine.setView(k)}>{t}</button>)}
        </div>
      )}
      {(has || running) && <Field k="showVel" type="checkbox" label="Zobrazit rychlost proudění (šipky)" onChange={engine.setShowVel} help="Při přehrávání v daném čase, u map obálek směr v okamžiku největší rychlosti" />}
      {(has || running) && <ProbeSeries />}
      <Uncertainty />
      {outflow && <Drawdown outflow={outflow} />}
      <BreakObjects />
      {has && imp && <Impacts v={imp} label="Zasažené budovy a obce (RÚIAN)" onRun={engine.breakImpacts} />}
    </>
  );
}

