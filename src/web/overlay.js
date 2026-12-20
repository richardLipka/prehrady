// Vykreslení rastru v EPSG:5514 do mapy (Leaflet pracuje ve WGS84/Web Mercator).
// Křovák je vůči mapě pootočený, proto se rastr převzorkuje: pro mřížku kontrolních
// bodů (každých 16 px) se spočte transformace přesně a mezi nimi bilineárně.
import L from 'leaflet';
import { toJtsk, bboxToWgs } from '../core/crs.js';

/**
 * Převzorkování mřížky 5514 do obrázku v mapě: pro každý pixel index buňky (−1 = mimo).
 * Počítá se jednou; barvení jednotlivých snímků je pak jen průchod polem.
 * @param {{width,height,xmin,ymax,res}} grid
 * @param {number[]} [cellBBox] [c0,r0,c1,r1] – omezení na část mřížky
 * @returns {{W:number, H:number, idx:Int32Array, bounds:L.LatLngBounds}}
 */
export function gridPixelMap(grid, cellBBox, maxPx = 1600) {
  const [c0, r0, c1, r1] = cellBBox ?? [0, 0, grid.width - 1, grid.height - 1];
  const bb = [grid.xmin + c0 * grid.res, grid.ymax - (r1 + 1) * grid.res, grid.xmin + (c1 + 1) * grid.res, grid.ymax - r0 * grid.res];
  const [lon0, lat0, lon1, lat1] = bboxToWgs(bb);
  // velikost pixelu ve terénu ≈ rozlišení rastru (omezeno maxPx)
  const merc = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
  const imerc = (m) => (Math.atan(Math.exp(m)) - Math.PI / 4) * 360 / Math.PI;
  const m0 = merc(lat0), m1 = merc(lat1);
  const R = 6378137, cosf = Math.cos(((lat0 + lat1) / 2) * Math.PI / 180);
  const gw0 = (lon1 - lon0) * Math.PI / 180 * R * cosf, gh0 = (m1 - m0) * R * cosf;
  const pxm = Math.max(grid.res / 1.5, Math.max(gw0, gh0) / maxPx);
  const W = Math.max(2, Math.round(gw0 / pxm)), H = Math.max(2, Math.round(gh0 / pxm));
  const S = 16, gw = Math.ceil(W / S) + 1, gh = Math.ceil(H / S) + 1;
  const gx = new Float64Array(gw * gh), gy = new Float64Array(gw * gh);
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
    const lon = lon0 + (Math.min(i * S, W) / W) * (lon1 - lon0);
    const lat = imerc(m1 - (Math.min(j * S, H) / H) * (m1 - m0));
    const [x, y] = toJtsk(lon, lat);
    gx[j * gw + i] = (x - grid.xmin) / grid.res;
    gy[j * gw + i] = (grid.ymax - y) / grid.res;
  }
  const idx = new Int32Array(W * H).fill(-1);
  for (let y = 0; y < H; y++) {
    const j = Math.floor(y / S), ty = (y - j * S) / S;
    for (let x = 0; x < W; x++) {
      const i = Math.floor(x / S), tx = (x - i * S) / S;
      const k = j * gw + i;
      const fc = (1 - ty) * ((1 - tx) * gx[k] + tx * gx[k + 1]) + ty * ((1 - tx) * gx[k + gw] + tx * gx[k + gw + 1]);
      const fr = (1 - ty) * ((1 - tx) * gy[k] + tx * gy[k + 1]) + ty * ((1 - tx) * gy[k + gw] + tx * gy[k + gw + 1]);
      const c = Math.floor(fc), r = Math.floor(fr);
      if (c < c0 || r < r0 || c > c1 || r > r1) continue;
      idx[y * W + x] = r * grid.width + c;
    }
  }
  return { W, H, idx, bounds: L.latLngBounds([lat0, lon0], [lat1, lon1]) };
}

/**
 * @param {{width,height,xmin,ymax,res}} grid
 * @param {(i:number)=>number[]|null} color barva buňky [r,g,b,a] nebo null
 * @param {number[]} [cellBBox] [c0,r0,c1,r1] – omezení na část mřížky
 * @returns {{canvas:OffscreenCanvas, bounds:L.LatLngBounds}}
 */
export function renderGrid(grid, color, cellBBox, maxPx = 1600) {
  const { W, H, idx, bounds } = gridPixelMap(grid, cellBBox, maxPx);
  const canvas = new OffscreenCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(W, H);
  const px = img.data;
  for (let p = 0; p < W * H; p++) {
    const i = idx[p];
    if (i < 0) continue;
    const rgba = color(i);
    if (!rgba) continue;
    const o = p * 4;
    px[o] = rgba[0]; px[o + 1] = rgba[1]; px[o + 2] = rgba[2]; px[o + 3] = rgba[3];
  }
  ctx.putImageData(img, 0, 0);
  return { canvas, bounds };
}

/** Obrázková vrstva nad <canvas> – překreslení snímku bez kódování do PNG. */
export const CanvasOverlay = L.ImageOverlay.extend({
  _initImage() {
    const c = (this._image = this._url);
    L.DomUtil.addClass(c, 'leaflet-image-layer');
    if (this._zoomAnimated) L.DomUtil.addClass(c, 'leaflet-zoom-animated');
    if (this.options.className) L.DomUtil.addClass(c, this.options.className);
    c.onselectstart = L.Util.falseFn;
    c.onmousemove = L.Util.falseFn;
    this._updateOpacity();
    this._updateZIndex?.();
  },
});

export async function canvasUrl(canvas) {
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  return URL.createObjectURL(blob);
}

/** Barevná škála hloubek (světle → tmavě modrá), 0–dmax m. */
export function depthColor(d, dmax) {
  const t = Math.min(1, d / dmax);
  return [Math.round(170 - 150 * t), Math.round(215 - 150 * t), Math.round(255 - 95 * t), 200];
}

/** Barevná škála času příchodu (žlutá → červená → fialová). */
export function timeColor(t, tmax) {
  const u = Math.min(1, t / tmax);
  const stops = [[255, 235, 59], [255, 120, 30], [220, 30, 50], [120, 20, 120]];
  const p = u * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(p)), f = p - i;
  return [0, 1, 2].map((k) => Math.round(stops[i][k] + f * (stops[i + 1][k] - stops[i][k]))).concat(210);
}
