// Jednoduché SVG grafy bez závislostí.
import { t as tr, locale, num } from '../core/i18n.js';
import { faces } from '../core/damBody.js';

const NS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs = {}, text) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  return e;
};

function niceTicks(min, max, n = 5) {
  const span = max - min || 1;
  const step0 = span / n, mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= step0);
  const out = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
}

/** Popisek osy: čitelně v jazyce rozhraní (tisíce, desetinná čárka), bez zbytečných nul. */
const tick = (v) => v.toLocaleString(locale(), { maximumFractionDigits: 3 });

/**
 * Čárový graf s jednou nebo dvěma osami Y.
 * @param {HTMLElement} host
 * @param {object} o
 * @param {number[]} o.x
 * @param {{y:number[], color:string, label:string, axis?:'left'|'right'}[]} o.series
 * @param {string} o.xLabel
 * @param {number} [o.marker] svislá značka na hodnotě x
 * @param {boolean} [o.swap] prohodit osy (x svisle) – pro čáru H–A–V
 */
export function lineChart(host, o) {
  host.innerHTML = '';
  const W = host.clientWidth || 320, H = o.height ?? 190;
  const m = { l: 46, r: o.series.some((s) => s.axis === 'right') ? 46 : 10, t: 10, b: 34 };
  const svg = el('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'chart' });
  const xs = o.x;
  const xmin = Math.min(...xs), xmax = Math.max(...xs);
  const sx = (v) => m.l + (v - xmin) / (xmax - xmin || 1) * (W - m.l - m.r);
  const axes = {};
  for (const side of ['left', 'right']) {
    const ss = o.series.filter((s) => (s.axis ?? 'left') === side);
    if (!ss.length) continue;
    const all = ss.flatMap((s) => s.y.filter((v) => v != null && isFinite(v)));
    // osa od nuly (průtoky, objemy); s `zero: false` (např. hladina v m n. m.) jen v rozsahu dat
    const free = ss.every((s) => s.zero === false);
    let ymin = free ? Math.min(...all) : Math.min(0, ...all), ymax = Math.max(...all) || 1;
    if (free) { const pad = Math.max(0.1, (ymax - ymin) * 0.08); ymin -= pad; ymax += pad; }
    axes[side] = { ymin, ymax, sy: (v) => H - m.b - (v - ymin) / (ymax - ymin || 1) * (H - m.t - m.b), color: ss[0].color, label: ss.map((s) => s.label).join(', ') };
  }
  const grid = el('g', { class: 'grid' });
  for (const v of niceTicks(xmin, xmax, 5)) {
    grid.append(el('line', { x1: sx(v), x2: sx(v), y1: m.t, y2: H - m.b }));
    grid.append(el('text', { x: sx(v), y: H - m.b + 13, 'text-anchor': 'middle' }, (o.xFmt ?? tick)(v)));
  }
  for (const [side, a] of Object.entries(axes)) {
    for (const v of niceTicks(a.ymin, a.ymax, 4)) {
      if (side === 'left') grid.append(el('line', { x1: m.l, x2: W - m.r, y1: a.sy(v), y2: a.sy(v) }));
      grid.append(el('text', { x: side === 'left' ? m.l - 4 : W - m.r + 4, y: a.sy(v) + 3, 'text-anchor': side === 'left' ? 'end' : 'start', fill: a.color }, (o.yFmt ?? tick)(v)));
    }
  }
  svg.append(grid);
  svg.append(el('text', { x: (m.l + W - m.r) / 2, y: H - 4, 'text-anchor': 'middle', class: 'axis-label' }, o.xLabel));
  for (const s of o.series) {
    const a = axes[s.axis ?? 'left'];
    let d = '';
    s.y.forEach((v, i) => { if (v == null || !isFinite(v)) return; d += `${d ? 'L' : 'M'}${sx(xs[i]).toFixed(1)},${a.sy(v).toFixed(1)}`; });
    svg.append(el('path', { d, stroke: s.color, fill: 'none', 'stroke-width': 2 }));
    // body k porovnání (např. oficiální údaje A05): [x, y, popisek]
    for (const [px, py, tip] of s.points ?? []) {
      if (px == null || py == null || px < xmin || px > xmax) continue;
      const c = el('circle', { cx: sx(px), cy: a.sy(py), r: 4.5, fill: '#fff', stroke: s.color, 'stroke-width': 2 });
      if (tip) { const t = el('title', {}); t.textContent = tip; c.append(t); }
      svg.append(c);
    }
  }
  if (o.marker != null) svg.append(el('line', { x1: sx(o.marker), x2: sx(o.marker), y1: m.t, y2: H - m.b, class: 'marker' }));
  host.append(svg);
  const leg = document.createElement('div');
  leg.className = 'legend';
  leg.innerHTML = o.series.map((s) => `<span><i style="background:${s.color}"></i>${s.label}</span>`).join('')
    + (o.pointsLabel ? `<span><i class="pt"></i>${o.pointsLabel}</span>` : '');
  host.append(leg);
}

/**
 * Podélný profil terénu pod osou hráze s tělesem hráze.
 * @param {HTMLElement} host
 * @param {{s:number,z:number}[]} prof
 * @param {object} an výsledek analyzeDamProfile
 * @param {object} [o]
 * @param {number} [o.sFixed] staničení posledního pevného vrcholu (dál je rozkreslený úsek)
 * @param {number} [o.freeboard]
 * @param {(i:number|null)=>void} [o.onHover] index bodu profilu pod kurzorem
 */
export function profileChart(host, prof, an, o = {}) {
  host.innerHTML = '';
  const W = host.clientWidth || 320, H = o.height ?? 200;
  const m = { l: 46, r: 10, t: 14, b: 30 };
  const svg = el('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'chart profile' });
  const S = prof[prof.length - 1].s || 1;
  const zs = prof.map((p) => p.z).filter(isFinite);
  const crest = an.crestLevel;
  let zlo = Math.min(...zs), zhi = Math.max(Math.max(...zs), crest);
  const pad = (zhi - zlo) * 0.08 || 2;
  zlo -= pad; zhi += pad;
  const sx = (s) => m.l + s / S * (W - m.l - m.r);
  const sy = (z) => H - m.b - (z - zlo) / (zhi - zlo) * (H - m.t - m.b);
  const g = el('g', { class: 'grid' });
  for (const v of niceTicks(0, S, 5)) {
    g.append(el('line', { x1: sx(v), x2: sx(v), y1: m.t, y2: H - m.b }));
    g.append(el('text', { x: sx(v), y: H - m.b + 13, 'text-anchor': 'middle' }, tick(v)));
  }
  for (const v of niceTicks(zlo, zhi, 4)) {
    g.append(el('line', { x1: m.l, x2: W - m.r, y1: sy(v), y2: sy(v) }));
    g.append(el('text', { x: m.l - 4, y: sy(v) + 3, 'text-anchor': 'end' }, tick(v)));
  }
  svg.append(g);
  svg.append(el('text', { x: (m.l + W - m.r) / 2, y: H - 4, 'text-anchor': 'middle', class: 'axis-label' }, tr('staničení po ose hráze [m] · výška [m n. m.]', 'chainage along the dam axis [m] · elevation [m a.s.l.]')));

  // těleso hráze: mezi terénem a korunou
  for (const b of an.bodies) {
    let d = `M${sx(prof[b.i0].s)},${sy(crest)}`;
    for (let i = b.i0; i <= b.i1; i++) d += `L${sx(prof[i].s).toFixed(1)},${sy(prof[i].z).toFixed(1)}`;
    d += `L${sx(prof[b.i1].s)},${sy(crest)}Z`;
    svg.append(el('path', { d, class: 'dam-body' }));
  }
  // terén
  let dT = '', dL = '';
  prof.forEach((p, i) => {
    if (!isFinite(p.z)) return;
    const c = `${sx(p.s).toFixed(1)},${sy(p.z).toFixed(1)}`;
    dL += `${dL ? 'L' : 'M'}${c}`;
    dT += `${dT ? 'L' : `M${sx(p.s).toFixed(1)},${H - m.b}L`}${c}`;
  });
  const lastOk = [...prof].reverse().find((p) => isFinite(p.z));
  dT += `L${sx(lastOk.s).toFixed(1)},${H - m.b}Z`;
  svg.append(el('path', { d: dT, class: 'terrain' }));
  svg.append(el('path', { d: dL, class: 'terrain-line' }));
  // rozkreslený (dočasný) úsek
  if (o.sFixed != null && o.sFixed < S) svg.append(el('rect', { x: sx(o.sFixed), y: m.t, width: sx(S) - sx(o.sFixed), height: H - m.t - m.b, class: 'pending' }));
  // max. hladina a koruna
  if (o.freeboard) {
    svg.append(el('line', { x1: m.l, x2: W - m.r, y1: sy(crest - o.freeboard), y2: sy(crest - o.freeboard), class: 'wl' }));
  }
  svg.append(el('line', { x1: m.l, x2: W - m.r, y1: sy(crest), y2: sy(crest), class: 'crest' }));
  svg.append(el('text', { x: W - m.r - 2, y: sy(crest) - 3, 'text-anchor': 'end', class: 'lbl crest-lbl' }, `${tr('koruna', 'crest')} ${num(crest, 1)}`));
  // pata
  svg.append(el('circle', { cx: sx(an.sFoot), cy: sy(an.zFoot), r: 3, class: 'foot' }));
  // lomy
  let lastX = -1e9, row = 0;
  for (const v of an.vertices.slice(1, -1)) {
    const x = sx(v.s);
    row = x - lastX < 70 ? (row + 1) % 3 : 0; // blízké popisky odstupňujeme pod sebe
    lastX = x;
    svg.append(el('line', { x1: x, x2: x, y1: m.t, y2: H - m.b, class: 'vertex' }));
    svg.append(el('text', { x: x + 2, y: m.t + 8 + row * 11, class: 'lbl' }, `${tr('lom', 'bend')} ${v.i}${v.angle >= 1 ? ` · ${v.angle.toFixed(0)}°` : ''}`));
  }
  // konce pod korunou
  const ends = [prof.find((p) => isFinite(p.z)), lastOk];
  for (const p of ends) if (p.z < crest) svg.append(el('circle', { cx: sx(p.s), cy: sy(p.z), r: 5, class: 'end-bad' }));

  // najetí myší
  const hv = el('line', { y1: m.t, y2: H - m.b, class: 'hover', visibility: 'hidden' });
  const ht = el('text', { y: m.t + 20, class: 'lbl hover-lbl', visibility: 'hidden' });
  svg.append(hv, ht);
  svg.addEventListener('mousemove', (e) => {
    const r = svg.getBoundingClientRect();
    const s = (e.clientX - r.left - m.l) / (W - m.l - m.r) * S;
    if (s < 0 || s > S) { hide(); return; }
    let i = 0;
    while (i + 1 < prof.length && prof[i + 1].s < s) i++;
    const p = prof[i];
    const x = sx(p.s);
    hv.setAttribute('x1', x); hv.setAttribute('x2', x); hv.setAttribute('visibility', 'visible');
    ht.setAttribute('x', x + (x > W / 2 ? -4 : 4)); ht.setAttribute('text-anchor', x > W / 2 ? 'end' : 'start');
    ht.setAttribute('visibility', 'visible');
    ht.textContent = isFinite(p.z) ? `${num(p.s)} m · ${tr('terén', 'terrain')} ${num(p.z, 1)} · ${tr('hráz', 'dam')} ${num(Math.max(0, crest - p.z), 1)} m` : tr('bez dat', 'no data');
    o.onHover?.(i);
  });
  const hide = () => { hv.setAttribute('visibility', 'hidden'); ht.setAttribute('visibility', 'hidden'); o.onHover?.(null); };
  svg.addEventListener('mouseleave', hide);
  host.append(svg);
  const leg = document.createElement('div');
  leg.className = 'legend';
  leg.innerHTML = `<span><i style="background:#b08d5b"></i>${tr('terén (DMR)', 'terrain (DEM)')}</span><span><i style="background:#7d8597"></i>${tr('těleso hráze', 'dam body')}</span><span><i style="background:#c4312b"></i>${tr('koruna', 'crest')}</span>${o.freeboard ? `<span><i style="background:#2a6fdb"></i>${tr('max. hladina', 'max. level')}</span>` : ''}`;
  host.append(leg);
}

/**
 * Příčný řez nové hráze v nejvyšším místě, v měřítku: voda vlevo, hráz i s částí pod terénem.
 * @param {HTMLElement} host
 * @param {object} body výsledek damBody
 * @param {number} freeboard převýšení koruny nad hladinou [m]
 */
export function sectionChart(host, { type, section, height, foundation, base }, freeboard) {
  host.innerHTML = '';
  const W = host.clientWidth || 320, side = 52, top = 18, deep = height + foundation;
  const k = Math.min((W - 2 * side) / base, 120 / deep); // stejné měřítko vodorovně i svisle
  const H = Math.ceil(top + deep * k + 38), [u, w] = faces(section, deep);
  const x = (n) => (W + (u - w) * k) / 2 + n * k, y = (d) => top + d * k;
  const path = (pts) => `M${pts.map(([n, d]) => `${n.toFixed(1)},${d.toFixed(1)}`).join('L')}Z`;
  const face = (i, d) => [x(i ? faces(section, d)[1] : -faces(section, d)[0]), y(d)];
  const m = (v) => `${num(v, v < 20 ? 1 : 0)} m`;
  const svg = el('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'chart section', role: 'img' });
  svg.append(el('rect', { x: 0, y: y(height), width: W, height: H - 14 - y(height), class: 'ground' }));
  if (freeboard < height) svg.append(el('path', { d: path([[0, y(freeboard)], face(0, freeboard), face(0, height), [0, y(height)]]), class: 'water' }));
  svg.append(el('path', { d: path([face(0, deep), face(0, 0), face(1, 0), face(1, Math.min(section.neck, deep)), face(1, deep)]), class: type === 'fill' ? 'fill' : 'concrete' }));
  // kóty: šířka koruny, výška nad terénem, tloušťka v základové spáře
  const xh = face(1, height)[0] + 12, yb = y(deep) + 6, [xa] = face(0, deep), [xb] = face(1, deep);
  svg.append(el('path', { d: `M${xh - 4},${y(0)}h8m-4,0V${y(height)}M${xa},${yb - 4}v8m0,-4H${xb}m0,-4v8`, class: 'dim' }));
  svg.append(el('text', { x: (face(0, 0)[0] + face(1, 0)[0]) / 2, y: top - 6, 'text-anchor': 'middle', class: 'lbl' }, m(section.crest)));
  svg.append(el('text', { x: xh + 5, y: y(height / 2) + 3, class: 'lbl' }, m(height)));
  svg.append(el('text', { x: (xa + xb) / 2, y: yb + 13, 'text-anchor': 'middle', class: 'lbl' }, m(base)));
  svg.append(el('text', { x: W / 2, y: H - 3, 'text-anchor': 'middle', class: 'axis-label' }, tr('příčný řez v nejvyšším místě, voda vlevo', 'cross-section at the highest point, water on the left')));
  host.append(svg);
}

/** Histogram (sloupce). */
export function histogram(host, values, { bins = 12, xLabel = '', color = '#2a6fdb' } = {}) {
  host.innerHTML = '';
  if (!values.length) return;
  const W = host.clientWidth || 320, H = 150, m = { l: 34, r: 8, t: 8, b: 32 };
  const mn = Math.min(...values), mx = Math.max(...values);
  const w = (mx - mn) / bins || 1;
  const cnt = new Array(bins).fill(0);
  for (const v of values) cnt[Math.min(bins - 1, Math.floor((v - mn) / w))]++;
  const cmax = Math.max(...cnt);
  const svg = el('svg', { width: W, height: H, class: 'chart' });
  const bw = (W - m.l - m.r) / bins;
  cnt.forEach((c, i) => {
    const h = c / cmax * (H - m.t - m.b);
    svg.append(el('rect', { x: m.l + i * bw + 1, y: H - m.b - h, width: bw - 2, height: h, fill: color }));
  });
  const g = el('g', { class: 'grid' });
  for (let i = 0; i <= bins; i += Math.ceil(bins / 4)) g.append(el('text', { x: m.l + i * bw, y: H - m.b + 13, 'text-anchor': 'middle' }, tick(Math.round(mn + i * w))));
  g.append(el('text', { x: m.l - 4, y: m.t + 8, 'text-anchor': 'end' }, cmax));
  svg.append(g);
  svg.append(el('text', { x: (W) / 2, y: H - 4, 'text-anchor': 'middle', class: 'axis-label' }, xLabel));
  host.append(svg);
}
