// Drobné sdílené komponenty rozhraní.
import { useEffect, useRef, useState } from 'react';
import { useApp, setParam, LIMITS, validParam } from '../store.js';
import { fmt, fmtDur } from '../engine.js';
import { buildingUse, roadType } from '../../core/codeLists.js';
import { lineName } from '../../core/lineTracker.js';
import { t as tr, say } from '../../core/i18n.js';

/** Hostitel pro imperativní SVG graf z charts.js; překreslí se při změně deps i šířky. */
export function Chart({ draw, deps, className = 'chart-host' }) {
  const ref = useRef(null);
  const [w, setW] = useState(0);
  const lang = useApp((s) => s.lang); // popisky os a legendy v jazyce rozhraní
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  useEffect(() => { if (ref.current && w) draw(ref.current); }, [...deps, w, lang]); // eslint-disable-line react-hooks/exhaustive-deps
  return <div ref={ref} className={className} />;
}

/** Řada přepínačů s místním stavem (bez parametru ve store). */
export function Choice({ value, onChange, options, label }) {
  return (
    <div className="opts" role="radiogroup" aria-label={label}>
      {options.map(([val, text]) => (
        <label key={val} className={value === val ? 'on' : ''}>
          <input type="radio" checked={value === val} onChange={() => onChange(val)} />{text}
        </label>
      ))}
    </div>
  );
}

/**
 * Vstup navázaný na parametr ve store. S `options` ([[hodnota, popisek, nápověda?], …]) se volba
 * zobrazí jako řada přepínačů – všechny možnosti jsou vidět a vybírají se jedním kliknutím
 * (rozbalovací seznam zůstává jen pro dlouhé seznamy). Číslo mimo meze parametru (LIMITS) se
 * srovná při opuštění pole nebo klávesou Enter, ne už během psaní.
 */
export function Field({ k, label, help, onChange, children, options, ...rest }) {
  const v = useApp((s) => s.params[k]);
  const pick = (val) => { setParam(k, val); onChange?.(val); };
  if (options) {
    return (
      <div className={`seg-field${label ? '' : ' bare'}`} title={help} role="radiogroup" aria-label={label || help}>
        {label && <span>{label}</span>}
        <div className="opts">
          {options.map(([val, text, tip]) => (
            <label key={val} className={String(v) === String(val) ? 'on' : ''} title={tip}>
              <input type="radio" name={k} value={val} checked={String(v) === String(val)} disabled={rest.disabled} onChange={() => pick(val)} />
              {text}
            </label>
          ))}
        </div>
      </div>
    );
  }
  const change = (e) => pick(e.target.type === 'checkbox' ? e.target.checked : e.target.value);
  const lim = LIMITS[k], range = lim && {
    min: lim[0], max: lim[1],
    onBlur: (e) => { const x = validParam(k, e.target.value); if (String(x) !== e.target.value) pick(x); },
    onKeyDown: (e) => { if (e.key === 'Enter') e.target.blur(); },
  };
  const input = children
    ? <select value={v} onChange={change} {...rest}>{children}</select>
    : rest.type === 'checkbox'
      ? <input checked={!!v} onChange={change} {...rest} />
      : <input value={v} onChange={change} {...range} {...rest} />;
  if (rest.type === 'checkbox') return <label className="chk" title={help}>{input} {label}</label>;
  return (
    <label title={help}>
      <span>{label}</span>
      {input}
    </label>
  );
}

export function Stats({ rows }) {
  return (
    <table className="stats"><tbody>
      {rows.filter(Boolean).map(([a, b], i) => <tr key={i}><td>{a}</td><td>{b}</td></tr>)}
    </tbody></table>
  );
}

export function Warn({ level = '', children }) {
  return <div className={`warn ${level}`}>{children}</div>;
}

export function Spinner() { return <span className="spinner" aria-hidden="true" />; }

/** Číslovaná sekce panelu; zamčená ukáže jen záhlaví (co ji odemkne, je napsané jednou nad nimi). */
export function Section({ n, title, locked, lockedHint, open, onToggle, badge, children }) {
  return (
    <section className={`step${locked ? ' locked' : ''}${open ? ' open' : ''}`}>
      <button className="step-head" onClick={onToggle} disabled={locked} aria-expanded={!locked && !!open} title={locked ? lockedHint : undefined}>
        <span className="step-n">{n}</span>
        <span className="step-title">{title}</span>
        {badge && <span className="step-badge">{badge}</span>}
        <span className="step-chev">{locked ? '🔒' : open ? '▾' : '▸'}</span>
      </button>
      {!locked && open && <div className="step-body">{children}</div>}
    </section>
  );
}

const metres = (m) => (m >= 1000 ? `${fmt(m / 1000, 1)} km` : `${fmt(m)} m`);
/** Silnice a železnice pod trvalou hladinou. */
function FloodedRoads({ roads, onRoad }) {
  if (!roads) return <Warn>{tr('Silnice a železnice se nepodařilo stáhnout (ČÚZK neodpověděl).', 'Roads and railways could not be downloaded (ČÚZK did not respond).')}</Warn>;
  if (!roads.length) return <p className="hint">{tr('Žádná silnice I.–III. třídy ani železnice v zátopě neleží.', 'No class I–III road or railway lies in the flooded area.')}</p>;
  return (
    <>
      <h3>{tr('Silnice a železnice v zátopě', 'Flooded roads and railways')}</h3>
      <table className="obj-table">
        <thead><tr><th>{tr('komunikace', 'road / railway')}</th><th>{tr('pod vodou', 'under water')}</th><th title={tr('největší hloubka', 'greatest depth')}>max.</th></tr></thead>
        <tbody>{roads.map((r) => (
          <tr key={r.id} onClick={() => onRoad?.(r)} title={tr('Zobrazit v mapě', 'Show on the map')}>
            <td>{lineName(r)}{r.typ && r.kind === 'silnice' ? <span className="muted"> {roadType(r.typ)}</span> : ''}</td><td>{metres(r.length)}</td><td>{fmt(r.maxD, 1)} m</td>
          </tr>))}</tbody>
      </table>
      <p className="hint">{tr('Délka přeložek vyjde jinak, vedou jinudy. Most se počítá jako suchý, leží-li terén u obou jeho konců nad hladinou. Místní a polní cesty tu nejsou.', 'Relocated roads will differ in length, as they take another route. A bridge counts as dry if the terrain at both its ends lies above the water level. Local and field roads are not included.')}</p>
    </>
  );
}

export function Impacts({ v, label, onRun, onRoad }) {
  if (!v) return <button onClick={onRun}>{label}</button>;
  if (v.loading) {
    const p = v.progress;
    return <p className="hint"><Spinner /> {onRoad ? tr('Načítám budovy a komunikace', 'Loading buildings and roads') : tr('Načítám budovy z RÚIAN', 'Loading buildings from RÚIAN')}{p?.total ? tr(` – dlaždice ${p.done} / ${p.total} (1 × 1 km), ${fmt(p.n)} budov`, ` – tile ${p.done} / ${p.total} (1 × 1 km), ${fmt(p.n)} buildings`) : '…'}</p>;
  }
  if (v.error) return <><Warn level="error">{say(v.error)}</Warn><button onClick={onRun}>{tr('Zkusit znovu', 'Try again')}</button></>;
  const d = v.data;
  return (
    <div className="impacts">
      <Stats rows={[
        [tr('Zasažené budovy (RÚIAN)', 'Affected buildings (RÚIAN)'), fmt(d.buildings)],
        [tr('Byty v obytných budovách', 'Dwellings in residential buildings'), fmt(d.dwellings)],
        [tr('Odhad obyvatel (2,3 os./byt)', 'Estimated residents (2.3 per dwelling)'), fmt(d.people)],
        [tr('Hloubka < 0,5 / 0,5–1,5 / 1,5–3 / > 3 m', 'Depth < 0.5 / 0.5–1.5 / 1.5–3 / > 3 m'), d.byDepth.join(' / ')],
        ...(d.first ? [
          [tr('První zaplavená budova', 'First flooded building'), d.first.t != null ? `${tr('za', 'after')} ${fmtDur(d.first.t)}` : '–'],
          [tr('Budov zaplaveno do 15 / 30 / 60 min', 'Buildings flooded within 15 / 30 / 60 min'), d.first.within.map(([, n]) => fmt(n)).join(' / ')],
        ] : []),
      ]} />
      {d.failedTiles > 0 && <Warn>{tr(`Budovy pro ${d.failedTiles} z ${d.tiles} dlaždic se nepodařilo stáhnout (ČÚZK neodpověděl) – počty jsou nižší.`, `Buildings for ${d.failedTiles} of ${d.tiles} tiles could not be downloaded (ČÚZK did not respond) – the counts are lower.`)} <button className="ghost" onClick={onRun}>{tr('Zkusit znovu', 'Try again')}</button></Warn>}
      {d.roads !== undefined && <FloodedRoads roads={d.roads} onRoad={onRoad} />}
      {d.uses.length > 0 && <><h3>{tr('Podle využití', 'By use')}</h3><ul className="list">{d.uses.map(([k, n]) => <li key={k}>{n} × {k ? buildingUse(k) : tr('využití neuvedeno', 'use not stated')}</li>)}</ul></>}
      {d.areas.length > 0 && <><h3>{tr('Zatopená plocha v obcích', 'Flooded area by municipality')}</h3><ul className="list">{d.areas.map(([k, a, t]) => <li key={k}>{k}: {fmt(a / 1e4, 1)} ha{t != null ? <span className="muted"> · {tr('zaplavení za', 'flooded after')} {fmtDur(t)}</span> : ''}</li>)}</ul></>}
      {d.buildings > 0 && <p className="hint">{tr('Budovy jsou v mapě zvýrazněny červeně (najetím zobrazíte detail).', 'Buildings are highlighted in red on the map (hover for details).')}</p>}
    </div>
  );
}
