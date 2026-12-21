// Vrstva šipek rychlosti proudění nad mapou Leaflet. Šipky se kreslí do canvasu v pravidelné
// síti obrazovkových bodů (nezávisle na rozlišení 2D modelu); směr se počítá promítnutím
// vektoru z S-JTSK do mapy, takže respektuje stočení os Křovákova zobrazení.
import L from 'leaflet';
import { toJtsk, toWgs } from '../core/crs.js';

/** Barva podle rychlosti (m/s): modrá → žlutá → červená. */
export function speedColor(v) {
  const f = Math.max(0, Math.min(1, v / 6));
  const stops = [[49, 54, 149], [69, 117, 180], [254, 224, 144], [244, 109, 67], [165, 0, 38]];
  const x = f * (stops.length - 1), k = Math.min(stops.length - 2, Math.floor(x)), t = x - k;
  const c = stops[k].map((a, j) => Math.round(a + (stops[k + 1][j] - a) * t));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

export const ArrowLayer = L.Layer.extend({
  /** @param {() => ({grid, u:Float32Array|Int16Array, v, scale?:number}|null)} getField */
  initialize(getField, o = {}) { this.getField = getField; this.step = o.step ?? 30; },
  onAdd(map) {
    this._map = map;
    this._cv = L.DomUtil.create('canvas', 'arrow-layer leaflet-zoom-hide');
    Object.assign(this._cv.style, { position: 'absolute', pointerEvents: 'none' });
    map.getPanes().overlayPane.appendChild(this._cv);
    map.on('moveend zoomend resize', this.redraw, this);
    this.redraw();
  },
  onRemove(map) { map.off('moveend zoomend resize', this.redraw, this); this._cv.remove(); },
  redraw() {
    const map = this._map;
    if (!map) return;
    const size = map.getSize(), cv = this._cv, dpr = window.devicePixelRatio || 1;
    cv.width = size.x * dpr; cv.height = size.y * dpr;
    cv.style.width = `${size.x}px`; cv.style.height = `${size.y}px`;
    L.DomUtil.setPosition(cv, map.containerPointToLayerPoint([0, 0]));
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.x, size.y);
    const F = this.getField();
    if (!F) return;
    const { grid, u, v } = F, sc = F.scale ?? 1, st = this.step;
    ctx.lineWidth = 1.6; ctx.lineCap = 'round';
    for (let py = st / 2; py < size.y; py += st) {
      for (let px = st / 2; px < size.x; px += st) {
        const ll = map.containerPointToLatLng([px, py]);
        const [x, y] = toJtsk(ll.lng, ll.lat);
        const i = grid.indexOf(x, y);
        if (i < 0) continue;
        const a = u[i] * sc, b = v[i] * sc, sp = Math.hypot(a, b);
        if (!(sp > 0.1)) continue;
        // směr na obrazovce: promítnutí krátkého vektoru v S-JTSK
        const d = 5 / sp, ll2 = toWgs(x + a * d, y + b * d);
        const p2 = map.latLngToContainerPoint([ll2[1], ll2[0]]);
        let dx = p2.x - px, dy = p2.y - py;
        const n = Math.hypot(dx, dy) || 1;
        const len = Math.min(st * 0.9, 6 + 4 * sp);
        dx = dx / n * len; dy = dy / n * len;
        const x0 = px - dx / 2, y0 = py - dy / 2, x1 = px + dx / 2, y1 = py + dy / 2;
        ctx.strokeStyle = speedColor(sp);
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1);
        const ah = Math.min(6, len * 0.4), ang = Math.atan2(dy, dx);
        ctx.moveTo(x1, y1); ctx.lineTo(x1 - ah * Math.cos(ang - 0.5), y1 - ah * Math.sin(ang - 0.5));
        ctx.moveTo(x1, y1); ctx.lineTo(x1 - ah * Math.cos(ang + 0.5), y1 - ah * Math.sin(ang + 0.5));
        ctx.stroke();
      }
    }
  },
});
