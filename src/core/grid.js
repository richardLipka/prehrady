// Pravidelná rastrová mřížka v EPSG:5514.
// Řádek 0 je nahoře (max Y), sloupec 0 vlevo (min X). Hodnoty v Float32Array, NaN = nodata.
import { t as tr, fail } from './i18n.js';

export class Grid {
  /**
   * @param {object} o
   * @param {number} o.width  počet sloupců
   * @param {number} o.height počet řádků
   * @param {number} o.xmin   levý okraj [m]
   * @param {number} o.ymax   horní okraj [m]
   * @param {number} o.res    velikost buňky [m]
   * @param {Float32Array} [o.data]
   */
  constructor({ width, height, xmin, ymax, res, data }) {
    this.width = width;
    this.height = height;
    this.xmin = xmin;
    this.ymax = ymax;
    this.res = res;
    this.data = data ?? new Float32Array(width * height).fill(NaN);
    if (this.data.length !== width * height) throw fail(() => tr('Mřížka: délka dat neodpovídá rozměrům.', 'Grid: the data length does not match the dimensions.'));
  }

  get xmax() { return this.xmin + this.width * this.res; }
  get ymin() { return this.ymax - this.height * this.res; }
  get bbox() { return [this.xmin, this.ymin, this.xmax, this.ymax]; }
  get cellArea() { return this.res * this.res; }

  /** střed buňky [x, y] */
  center(i) {
    const c = i % this.width, r = (i - c) / this.width;
    return [this.xmin + (c + 0.5) * this.res, this.ymax - (r + 0.5) * this.res];
  }

  /** spojité souřadnice buňky (col, row) pro bod; středy buněk mají .5 */
  toColRow(x, y) {
    return [(x - this.xmin) / this.res, (this.ymax - y) / this.res];
  }

  /** index buňky obsahující bod, nebo -1 mimo mřížku */
  indexOf(x, y) {
    const c = Math.floor((x - this.xmin) / this.res);
    const r = Math.floor((this.ymax - y) / this.res);
    if (c < 0 || r < 0 || c >= this.width || r >= this.height) return -1;
    return r * this.width + c;
  }

  /** bilineární interpolace hodnoty v bodě */
  sample(x, y) {
    const [fc, fr] = this.toColRow(x, y);
    const c0 = Math.floor(fc - 0.5), r0 = Math.floor(fr - 0.5);
    const tx = fc - 0.5 - c0, ty = fr - 0.5 - r0;
    const g = (c, r) => {
      c = Math.min(Math.max(c, 0), this.width - 1);
      r = Math.min(Math.max(r, 0), this.height - 1);
      return this.data[r * this.width + c];
    };
    return (1 - ty) * ((1 - tx) * g(c0, r0) + tx * g(c0 + 1, r0)) +
      ty * ((1 - tx) * g(c0, r0 + 1) + tx * g(c0 + 1, r0 + 1));
  }

  /** výřez libovolného pole po buňkách mřížky (kopie) */
  cut(a, c0, r0, w, h) {
    const out = new a.constructor(w * h);
    for (let r = 0; r < h; r++) { const i = (r0 + r) * this.width + c0; out.set(a.subarray(i, i + w), r * w); }
    return out;
  }

  /** výřez (sdílí parametry, kopíruje data) */
  crop(c0, r0, w, h) {
    return new Grid({ width: w, height: h, xmin: this.xmin + c0 * this.res, ymax: this.ymax - r0 * this.res, res: this.res, data: this.cut(this.data, c0, r0, w, h) });
  }
}
