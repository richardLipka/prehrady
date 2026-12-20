// Binární min-halda nad typovanými poli (klíč Float64, hodnota Int32).
// Při stejném klíči rozhoduje pořadí vložení (FIFO) -> deterministické a "rovné" šíření
// po plochých površích (vodní hladiny v DMR, rovinaté nivy).

export class MinHeap {
  constructor(capacity = 1024) {
    this.keys = new Float64Array(capacity);
    this.vals = new Int32Array(capacity);
    this.seq = new Float64Array(capacity);
    this.size = 0;
    this.counter = 0;
  }

  _grow() {
    const n = this.keys.length * 2;
    const k = new Float64Array(n); k.set(this.keys); this.keys = k;
    const v = new Int32Array(n); v.set(this.vals); this.vals = v;
    const s = new Float64Array(n); s.set(this.seq); this.seq = s;
  }

  _less(i, j) {
    const a = this.keys[i], b = this.keys[j];
    return a < b || (a === b && this.seq[i] < this.seq[j]);
  }

  _swap(i, j) {
    const k = this.keys[i]; this.keys[i] = this.keys[j]; this.keys[j] = k;
    const v = this.vals[i]; this.vals[i] = this.vals[j]; this.vals[j] = v;
    const s = this.seq[i]; this.seq[i] = this.seq[j]; this.seq[j] = s;
  }

  push(key, val) {
    if (this.size === this.keys.length) this._grow();
    let i = this.size++;
    this.keys[i] = key; this.vals[i] = val; this.seq[i] = this.counter++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this._less(i, p)) break;
      this._swap(i, p); i = p;
    }
  }

  /** klíč na vrcholu (nebo Infinity) */
  peekKey() { return this.size ? this.keys[0] : Infinity; }

  /** odebere minimum; vrací hodnotu, klíč je v this.lastKey */
  pop() {
    const val = this.vals[0];
    this.lastKey = this.keys[0];
    const n = --this.size;
    if (n > 0) {
      this.keys[0] = this.keys[n]; this.vals[0] = this.vals[n]; this.seq[0] = this.seq[n];
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < n && this._less(l, m)) m = l;
        if (r < n && this._less(r, m)) m = r;
        if (m === i) break;
        this._swap(i, m); i = m;
      }
    }
    return val;
  }
}
