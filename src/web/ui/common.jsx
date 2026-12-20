// Drobné sdílené komponenty rozhraní.
import { useEffect, useRef, useState } from 'react';
import { useApp, setParam } from '../store.js';
import { fmt } from '../engine.js';

/** Hostitel pro imperativní SVG graf z charts.js; překreslí se při změně deps i šířky. */
export function Chart({ draw, deps, className = 'chart-host' }) {
  const ref = useRef(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  useEffect(() => { if (ref.current && w) draw(ref.current); }, [...deps, w]); // eslint-disable-line react-hooks/exhaustive-deps
  return <div ref={ref} className={className} />;
}

/** Vstup navázaný na parametr ve store. */
export function Field({ k, label, help, onChange, children, ...rest }) {
  const v = useApp((s) => s.params[k]);
  const change = (e) => {
    const t = e.target;
    setParam(k, t.type === 'checkbox' ? t.checked : t.value);
    onChange?.(t.type === 'checkbox' ? t.checked : t.value);
  };
  const input = children
    ? <select value={v} onChange={change} {...rest}>{children}</select>
    : rest.type === 'checkbox'
      ? <input checked={!!v} onChange={change} {...rest} />
      : <input value={v} onChange={change} {...rest} />;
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

/** Číslovaná sekce panelu; zamčená sekce ukáže jen nápovědu, co ji odemkne. */
export function Section({ n, title, locked, lockedHint, open, onToggle, badge, children }) {
  return (
    <section className={`step${locked ? ' locked' : ''}${open ? ' open' : ''}`}>
      <button className="step-head" onClick={onToggle} disabled={locked} aria-expanded={open}>
        <span className="step-n">{n}</span>
        <span className="step-title">{title}</span>
        {badge && <span className="step-badge">{badge}</span>}
        <span className="step-chev">{locked ? '🔒' : open ? '▾' : '▸'}</span>
      </button>
      {locked ? <p className="hint step-lock">{lockedHint}</p> : open && <div className="step-body">{children}</div>}
    </section>
  );
}

export function Impacts({ v, label, onRun }) {
  if (!v) return <button onClick={onRun}>{label}</button>;
  if (v.loading) return <p className="hint"><Spinner /> Načítám budovy a obce z RÚIAN…</p>;
  if (v.error) return <><Warn level="error">{v.error}</Warn><button onClick={onRun}>Zkusit znovu</button></>;
  const d = v.data;
  return (
    <div className="impacts">
      <Stats rows={[
        ['Zasažené budovy (RÚIAN)', fmt(d.buildings)],
        ['Byty v obytných budovách', fmt(d.dwellings)],
        ['Odhad obyvatel (2,3 os./byt)', fmt(d.people)],
        ['Hloubka < 0,5 / 0,5–1,5 / 1,5–3 / > 3 m', d.byDepth.join(' / ')],
      ]} />
      {d.uses.length > 0 && <><h3>Podle využití</h3><ul className="list">{d.uses.map(([k, n]) => <li key={k}>{n} × {k}</li>)}</ul></>}
      {d.areas.length > 0 && <><h3>Zatopená plocha v obcích</h3><ul className="list">{d.areas.map(([k, a]) => <li key={k}>{k}: {fmt(a / 1e4, 1)} ha</li>)}</ul></>}
      <p className="hint">Budovy jsou v mapě zvýrazněny červeně (najetím zobrazíte detail).</p>
    </div>
  );
}
