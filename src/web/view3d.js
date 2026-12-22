// 3D pohled (three.js): terén z DMR jako mřížka v EPSG:5514, potažený podkladovou mapou
// ČÚZK exportovanou přímo v S-JTSK (bez přepočtu), voda jako průsvitná plocha, toky a těleso
// nové hráze (damShape.js). Existující hráz je součástí terénu, průlom v ní se vyřízne přímo
// do něj (setBreach).
// Klidná hladina nádrže je vodorovná síť oříznutá břehovou čárou (setPool), vlna se kreslí na
// vrcholech terénní mřížky (updateWater), protože se mění s každým snímkem. Převýšení =
// měřítko osy z celé scény (group.scale.z), takže jeho změna nic nepřepočítává.
import * as THREE from 'three';
import { MapControls } from 'three/examples/jsm/controls/MapControls.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { waveTriangles } from '../core/waveSurface.js';

/** Vzhled vodní plochy (klidná hladina i vlna). */
const WATER = { transparent: true, opacity: 0.8, shininess: 90, specular: 0x6688aa, depthWrite: false };

/** Hladký náhodný šum 0–1 v čtverci 1 × 1 s n × n uzly, na okrajích navazuje. */
function noise(n) {
  const v = Float32Array.from({ length: n * n }, Math.random), at = (i, j) => v[(j % n) * n + i % n], ease = (t) => t * t * (3 - 2 * t);
  return (x, y) => {
    const i = Math.floor(x * n), j = Math.floor(y * n), a = ease(x * n - i), b = ease(y * n - j);
    return (1 - b) * ((1 - a) * at(i, j) + a * at(i + 1, j)) + b * ((1 - a) * at(i, j + 1) + a * at(i + 1, j + 1));
  };
}
/**
 * Povrch hráze: dlaždice w × h metrů v barvě `rgb` s jemnou kresbou (zrna velikosti 1/dots dlaždice
 * a skvrny osmkrát větší, světlost ± grain) a u betonu se spárou mezi bloky a pracovními spárami po
 * `joint` metrech výšky.
 */
function surface(rgb, [w, h], grain, dots, joint) {
  const N = 256, c = document.createElement('canvas'), g = c.getContext('2d');
  c.width = c.height = N;
  const img = g.createImageData(N, N), fine = noise(dots), broad = noise(dots / 8);
  for (let i = 0; i < N * N; i++) {
    const x = (i % N) / N, y = Math.floor(i / N) / N, k = 1 + grain * (fine(x, y) + broad(x, y) - 1);
    for (let b = 0; b < 3; b++) img.data[4 * i + b] = rgb[b] * k;
    img.data[4 * i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  if (joint) {
    g.fillStyle = 'rgba(40,44,48,.55)'; g.fillRect(0, 0, Math.max(1, 0.12 / w * N), N);
    g.fillStyle = 'rgba(40,44,48,.28)';
    for (let y = 0; y < h; y += joint) g.fillRect(0, y / h * N, N, Math.max(1, 0.08 / h * N));
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / w, 1 / h);
  t.anisotropy = 8; t.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshLambertMaterial({ map: t });
}
/** Odkrytý vnitřek hráze v průlomu; dlaždice je velká, aby se na velkých plochách neopakoval vzorek. */
const BARE_SOIL = () => surface([139, 115, 85], [48, 48], 0.5, 128), BARE_CONCRETE = () => surface([128, 134, 138], [32, 32], 0.35, 128);
/** Povrchy hráze v pořadí podle damMesh: návodní líc, koruna, vzdušní líc, průlom. */
const CONCRETE = () => [surface([163, 168, 171], [15, 8], 0.1, 32, 2), surface([222, 224, 224], [15, 15], 0.08, 64), surface([173, 178, 181], [15, 8], 0.1, 32, 2), BARE_CONCRETE()];
const DAM_LOOK = {
  fill: () => [surface([157, 150, 139], [16, 16], 0.6, 32), surface([212, 202, 180], [8, 8], 0.25, 64), surface([130, 155, 87], [40, 40], 0.22, 64), BARE_SOIL()],
  gravity: CONCRETE, arch: CONCRETE,
};

const LIFT = 2; // čáry leží tolik metrů nad terénem

export class View3D {
  constructor(host) {
    this.host = host;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    host.appendChild(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xdfe8f2);
    this.camera = new THREE.PerspectiveCamera(40, 1, 5, 4e5);
    this.camera.up.set(0, 0, 1);
    this.controls = new MapControls(this.camera, this.renderer.domElement);
    this.controls.screenSpacePanning = false;
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.controls.enableDamping = false;
    this.controls.addEventListener('change', () => this.render());
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8070, 1.6));
    this.sun = new THREE.DirectionalLight(0xffffff, 1.6);
    this.sun.position.set(-1, 1, 1.2); // světlo od severozápadu jako u stínovaného reliéfu
    this.scene.add(this.sun);
    this.world = new THREE.Group(); // souřadnice: x, y od středu výřezu [m]; z = výška − z0
    this.scene.add(this.world);
    this.exag = 1;
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
  }

  resize() {
    const w = this.host.clientWidth || 1, h = this.host.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.render();
  }

  render() {
    if (!this.pending) {
      this.pending = true;
      requestAnimationFrame(() => {
        this.pending = false;
        this.renderer.render(this.scene, this.camera);
        this.onRender?.();
      });
    }
  }

  /** Výška povrchu (terén, nebo viditelná hladina, je-li výš) v lokálních souřadnicích. */
  surfaceAt(lx, ly) {
    const g = this.grid, W = g.width;
    const fc = (lx + this.cx - g.xmin) / g.res - 0.5, fr = (g.ymax - ly - this.cy) / g.res - 0.5;
    if (fc < 0 || fr < 0 || fc > W - 1 || fr > g.height - 1) return NaN;
    const c = Math.min(W - 2, Math.floor(fc)), r = Math.min(g.height - 2, Math.floor(fr));
    const tx = fc - c, ty = fr - r, i = r * W + c;
    const bil = (a) => (1 - ty) * ((1 - tx) * a[3 * i + 2] + tx * a[3 * (i + 1) + 2]) + ty * ((1 - tx) * a[3 * (i + W) + 2] + tx * a[3 * (i + W + 1) + 2]);
    const t = bil(this.tpos);
    if (this.pool?.visible) return this.poolAt(lx + this.cx, ly + this.cy) ? Math.max(t, this.pool.position.z) : t;
    return this.water?.visible ? Math.max(t, bil(this.water.geometry.attributes.position.array)) : t;
  }

  /**
   * Bod povrchu pod kurzorem: paprsek z kamery krokuje po výškovém poli (krok ~ půl buňky)
   * a průsečík zpřesní bisekcí. Rychlejší než raycast proti milionu trojúhelníků.
   * @returns {{x:number, y:number, z:number}|null} x, y v EPSG:5514, z [m n. m.]
   */
  pick(clientX, clientY) {
    if (!this.terrain) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const o = ray.ray.origin, d = ray.ray.direction, k = this.exag;
    const below = (t) => { const h = this.surfaceAt(o.x + d.x * t, o.y + d.y * t); return h === h && o.z + d.z * t <= h * k; };
    const g = this.grid, step = g.res * 0.5, tMax = Math.max(g.width, g.height) * g.res * 4 + o.length();
    let t0 = 0;
    for (let t = step; t < tMax; t += step) {
      if (below(t)) {
        let a = t0, b = t;
        for (let n = 0; n < 20; n++) { const m = (a + b) / 2; if (below(m)) b = m; else a = m; }
        const lx = o.x + d.x * b, ly = o.y + d.y * b;
        return { x: lx + this.cx, y: ly + this.cy, z: this.surfaceAt(lx, ly) + this.z0 };
      }
      t0 = t;
    }
    return null;
  }

  /** Značka sondy (svislá tyčka s kuličkou) v bodě 5514; null = skrýt. */
  setMarker(p) {
    if (!this.marker) {
      const grp = new THREE.Group();
      const mat = new THREE.MeshBasicMaterial({ color: 0xffd400, depthTest: false });
      grp.add(new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), mat));
      const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 1, 8), new THREE.MeshBasicMaterial({ color: 0x222222, depthTest: false }));
      stick.rotation.x = Math.PI / 2;
      grp.add(stick);
      grp.renderOrder = 10;
      grp.children.forEach((c) => { c.renderOrder = 10; });
      this.marker = grp;
      this.scene.add(grp);
    }
    if (!p) { this.marker.visible = false; this.render(); return; }
    const zW = (p.z - this.z0) * this.exag;
    const dist = this.camera.position.distanceTo(new THREE.Vector3(p.x - this.cx, p.y - this.cy, zW));
    const s = dist * 0.006; // stálá velikost na obrazovce
    const [ball, stick] = this.marker.children;
    ball.scale.setScalar(s);
    ball.position.set(0, 0, 6 * s);
    stick.scale.set(s, 6 * s, s);
    stick.position.set(0, 0, 3 * s);
    this.marker.position.set(p.x - this.cx, p.y - this.cy, zW);
    this.marker.visible = true;
    this.render();
  }

  /** Projekce bodu 5514 (z v m n. m.) na obrazovku [px] v rámci plátna; null = za kamerou. */
  project(x, y, z) {
    const v = new THREE.Vector3(x - this.cx, y - this.cy, (z - this.z0) * this.exag).project(this.camera);
    if (v.z > 1) return null;
    const el = this.renderer.domElement;
    return [(v.x + 1) / 2 * el.clientWidth, (1 - v.y) / 2 * el.clientHeight];
  }

  /** Výška povrchu v bodě 5514 [m n. m.] (pro popisky připnutých bodů). */
  surfaceZ(x, y) {
    const h = this.surfaceAt(x - this.cx, y - this.cy);
    return h === h ? h + this.z0 : NaN;
  }

  _drop(name) {
    const top = this[name];
    if (!top) return;
    this.world.remove(top);
    top.traverse((o) => {
      o.geometry?.dispose();
      for (const m of [o.material ?? []].flat()) { m.map?.dispose(); m.dispose(); }
    });
    this[name] = null;
  }

  /**
   * Terén. grid = Grid DMR (5514), pole z (NaN = bez dat).
   * Vrcholy ve středech buněk, UV na obálku mřížky.
   */
  setTerrain(grid) {
    this.clearPool();
    for (const k of ['terrain', 'water', 'lines', 'dam', 'breach']) this._drop(k);
    this.cut = null;
    this.grid = grid;
    const W = grid.width, H = grid.height, z = grid.data;
    let z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < z.length; i++) if (z[i] === z[i]) { if (z[i] < z0) z0 = z[i]; if (z[i] > z1) z1 = z[i]; }
    this.z0 = z0; this.zRange = z1 - z0;
    this.cx = grid.xmin + (W * grid.res) / 2;
    this.cy = grid.ymax - (H * grid.res) / 2;
    const pos = new Float32Array(W * H * 3), uv = new Float32Array(W * H * 2);
    for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
      const i = r * W + c;
      pos[3 * i] = grid.xmin + (c + 0.5) * grid.res - this.cx;
      pos[3 * i + 1] = grid.ymax - (r + 0.5) * grid.res - this.cy;
      pos[3 * i + 2] = z[i] === z[i] ? z[i] - z0 : 0;
      uv[2 * i] = (c + 0.5) / W;
      uv[2 * i + 1] = 1 - (r + 0.5) / H;
    }
    this.tpos = pos;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(this._terrainIndex());
    g.computeVertexNormals();
    const m = new THREE.MeshLambertMaterial({ color: 0xd8d2c4 });
    this.terrain = new THREE.Mesh(g, m);
    this.world.add(this.terrain);
    this.render();
  }

  /** Trojúhelníky terénu; čtverce s mask[i] = 1 (levý horní vrchol i) a bez dat se vynechají. */
  _terrainIndex(mask) {
    const { width: W, height: H, data: z } = this.grid;
    const idx = new Uint32Array((W - 1) * (H - 1) * 6);
    let k = 0;
    for (let r = 0; r + 1 < H; r++) for (let c = 0; c + 1 < W; c++) {
      const a = r * W + c, b = a + 1, d = a + W, e = d + 1;
      if (mask?.[a] || z[a] !== z[a] || z[b] !== z[b] || z[d] !== z[d] || z[e] !== z[e]) continue;
      idx[k++] = a; idx[k++] = d; idx[k++] = b; idx[k++] = b; idx[k++] = d; idx[k++] = e;
    }
    return new THREE.BufferAttribute(idx.slice(0, k), 1);
  }

  /**
   * Klidná hladina nádrže: vodorovná síť oříznutá břehovou čárou a terén podél ní zjemněný,
   * takže ho voda protíná v téže vrstevnici, jakou kreslí mapa.
   * @param {object} p
   * @param {number} p.level hladina [m n. m.]
   * @param {{pos:Float32Array, idx:Uint32Array}} p.mesh waterMesh s počátkem `origin()`
   * @param {number[][][]} p.lines břehové čáry (5514)
   * @param {object|null} p.band shoreBand s počátkem `origin()`
   * @param {{data:Uint8Array, width:number, height:number, bbox:number[]}} p.color barvy hloubky
   *   (RGBA, první řádek nahoře)
   * @param {(x:number, y:number) => boolean} p.at je v bodě (5514) voda?
   */
  setPool({ level, mesh, lines, band, color, at }) {
    if (!this.terrain) return;
    this.clearPool();
    const flat = (n) => { const a = new Float32Array(3 * n); for (let i = 2; i < a.length; i += 3) a[i] = 1; return a; };
    const n = mesh.pos.length / 2, pos = new Float32Array(3 * n), uv = new Float32Array(2 * n);
    const [x0, y0, x1, y1] = color.bbox, sx = 1 / (x1 - x0), sy = 1 / (y1 - y0);
    for (let i = 0; i < n; i++) {
      pos[3 * i] = mesh.pos[2 * i]; pos[3 * i + 1] = mesh.pos[2 * i + 1];
      uv[2 * i] = (mesh.pos[2 * i] + this.cx - x0) * sx; uv[2 * i + 1] = (y1 - mesh.pos[2 * i + 1] - this.cy) * sy;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(flat(n), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(new THREE.BufferAttribute(mesh.idx, 1));
    const tex = new THREE.DataTexture(color.data, color.width, color.height, THREE.RGBAFormat);
    tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true; tex.needsUpdate = true;
    this.pool = new THREE.Mesh(geo, new THREE.MeshPhongMaterial({ map: tex, ...WATER }));
    this.pool.position.z = level - this.z0;
    this.pool.renderOrder = 2;
    this.poolAt = at;
    this.world.add(this.pool);

    if (band) {
      const m = band.pos.length / 3, nor = new Float32Array(3 * m), tuv = new Float32Array(2 * m);
      const tn = this.terrain.geometry.attributes.normal.array, tt = this.terrain.geometry.attributes.uv.array, g = this.grid, W = g.width;
      for (let i = 0; i < m; i++) {
        // stínování i podklad jako u okolního hrubého terénu, aby pás nebyl vidět
        const fc = (band.pos[3 * i] + this.cx - g.xmin) / g.res - 0.5, fr = (g.ymax - band.pos[3 * i + 1] - this.cy) / g.res - 0.5;
        const c = Math.max(0, Math.min(W - 2, Math.floor(fc))), r = Math.max(0, Math.min(g.height - 2, Math.floor(fr)));
        const tx = fc - c, ty = fr - r, q = r * W + c;
        const bil = (a, s, k) => (1 - ty) * ((1 - tx) * a[s * q + k] + tx * a[s * (q + 1) + k]) + ty * ((1 - tx) * a[s * (q + W) + k] + tx * a[s * (q + W + 1) + k]);
        for (let k = 0; k < 3; k++) nor[3 * i + k] = bil(tn, 3, k);
        for (let k = 0; k < 2; k++) tuv[2 * i + k] = bil(tt, 2, k);
      }
      const bg = new THREE.BufferGeometry();
      bg.setAttribute('position', new THREE.BufferAttribute(band.pos, 3));
      bg.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      bg.setAttribute('uv', new THREE.BufferAttribute(tuv, 2));
      bg.setIndex(new THREE.BufferAttribute(band.idx, 1));
      this.band = new THREE.Mesh(bg, this.terrain.material); // sdílený materiál: podklad se mění u obou
      this.world.add(this.band);
      this.terrain.geometry.setIndex(this._terrainIndex(band.mask));
    }

    const g = this.grid, bx0 = g.xmin + g.res / 2, bx1 = g.xmin + (g.width - 0.5) * g.res, by1 = g.ymax - g.res / 2, by0 = g.ymax - (g.height - 0.5) * g.res;
    const inside = (p) => p[0] >= bx0 && p[0] <= bx1 && p[1] >= by0 && p[1] <= by1;
    const lp = [];
    for (const l of lines) for (let k = 1; k < l.length; k++) if (inside(l[k - 1]) && inside(l[k])) lp.push(l[k - 1][0] - this.cx, l[k - 1][1] - this.cy, 0, l[k][0] - this.cx, l[k][1] - this.cy, 0);
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3));
    this.shore = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0x08306b, transparent: true, opacity: 0.9 }));
    this.shore.position.z = level - this.z0 + 0.25;
    this.shore.renderOrder = 3;
    this.world.add(this.shore);
    if (this.water) this.water.visible = false;
    this.render();
  }

  /** Počátek místních souřadnic [x, y, z] (5514, m n. m.) pro sítě předávané do setPool. */
  origin() { return [this.cx, this.cy, this.z0]; }

  /** Obálka vrcholů terénu (5514). */
  extent() {
    const g = this.grid, k = g.res / 2;
    return [g.xmin + k, g.ymax - g.height * g.res + k, g.xmin + g.width * g.res - k, g.ymax - k];
  }

  clearPool() {
    this._drop('pool'); this._drop('shore');
    this.poolAt = null;
    if (!this.band) return;
    this.world.remove(this.band);
    this.band.geometry.dispose(); // materiál patří terénu
    this.band = null;
    this.terrain?.geometry.setIndex(this._terrainIndex());
  }

  /** Podkladová mapa jako textura terénu (URL obrázku v obálce mřížky); null = prázdná mapa. */
  async setTexture(url) {
    const seq = this.texSeq = (this.texSeq ?? 0) + 1;
    const tex = url ? await new THREE.TextureLoader().setCrossOrigin('anonymous').loadAsync(url) : null;
    if (!this.terrain || seq !== this.texSeq) { tex?.dispose(); return; } // mezitím se vybral jiný podklad
    if (tex) { tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy(); }
    this.terrain.material.map?.dispose();
    this.terrain.material.map = tex;
    this.terrain.material.color.set(tex ? 0xffffff : 0xe9e6dd);
    this.terrain.material.needsUpdate = true;
    this.render();
  }

  /** Výška terénu (bilineárně) v souřadnicích 5514 – pro kreslení čar nad terén. */
  heightAt(x, y) {
    const g = this.grid;
    const fc = (x - g.xmin) / g.res - 0.5, fr = (g.ymax - y) / g.res - 0.5;
    const c = Math.max(0, Math.min(g.width - 2, Math.floor(fc))), r = Math.max(0, Math.min(g.height - 2, Math.floor(fr)));
    const tx = Math.min(1, Math.max(0, fc - c)), ty = Math.min(1, Math.max(0, fr - r));
    const p = this.tpos, i = r * g.width + c, W = g.width;
    return (1 - ty) * ((1 - tx) * p[3 * i + 2] + tx * p[3 * (i + 1) + 2]) + ty * ((1 - tx) * p[3 * (i + W) + 2] + tx * p[3 * (i + W + 1) + 2]);
  }

  /**
   * Voda na vrcholech terénní mřížky – pevná topologie, při každém snímku se jen přepíší
   * výšky a barvy (plynulé přehrávání). surf[i] = hladina [m n. m.] nebo NaN (sucho),
   * depth[i] = hloubka; lut = 256 barev [r,g,b,…] pro hloubku 0…dmax.
   * Hladina (waveSurface) pokračuje vodorovně i kousek do břehu pod terén, takže okraj vody
   * vznikne jejich průnikem. Suché vrcholy leží 0,5 m pod terénem: zcela suché trojúhelníky
   * terén zakryje.
   */
  updateWater(surf, depth, lut, dmax) {
    if (!this.terrain) return;
    this.clearPool();
    const g = this.grid, W = g.width, H = g.height, N = W * H;
    if (!this.water) {
      const pos = new Float32Array(N * 3), nor = new Float32Array(N * 3), col = new Float32Array(N * 3);
      for (let i = 0; i < N; i++) { pos[3 * i] = this.tpos[3 * i]; pos[3 * i + 1] = this.tpos[3 * i + 1]; nor[3 * i + 2] = 1; }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
      geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage));
      geo.setIndex(new THREE.BufferAttribute(new Uint32Array((W - 1) * (H - 1) * 6), 1).setUsage(THREE.DynamicDrawUsage));
      this.water = new THREE.Mesh(geo, new THREE.MeshPhongMaterial({ vertexColors: true, ...WATER }));
      this.water.renderOrder = 2;
      this.water.frustumCulled = false;
      this.world.add(this.water);
    }
    const geo = this.water.geometry, pos = geo.attributes.position.array, col = geo.attributes.color.array, tp = this.tpos;
    const z0 = this.z0, kd = 255 / (dmax || 1);
    const r0 = lut[0] / 255, g0 = lut[1] / 255, b0 = lut[2] / 255;
    for (let i = 0; i < N; i++) {
      const s = surf[i];
      if (s === s) {
        pos[3 * i + 2] = s - z0;
        const k = 3 * Math.min(255, (depth[i] * kd) | 0);
        col[3 * i] = lut[k] / 255; col[3 * i + 1] = lut[k + 1] / 255; col[3 * i + 2] = lut[k + 2] / 255;
      } else {
        pos[3 * i + 2] = tp[3 * i + 2] - 0.5;
        col[3 * i] = r0; col[3 * i + 1] = g0; col[3 * i + 2] = b0;
      }
    }
    geo.attributes.position.needsUpdate = true;
    geo.attributes.color.needsUpdate = true;
    const n = waveTriangles(surf, g.data, W, H, geo.index.array);
    geo.setDrawRange(0, n);
    if (n) { geo.index.clearUpdateRanges(); geo.index.addUpdateRange(0, n); geo.index.needsUpdate = true; }
    this.water.visible = true;
    this.render();
  }

  hideWater() {
    this.clearPool();
    if (this.water) this.water.visible = false;
    this.render();
  }

  /**
   * Čáry na terénu.
   * @param {{lines:number[][][], color:string, width:number}[]} groups čáry v EPSG:5514 se šířkou v pixelech;
   *   bod se třemi souřadnicemi má pevnou nadmořskou výšku, jinak leží na terénu
   */
  setLines(groups) {
    this._drop('lines');
    if (!this.terrain) return;
    this.lines = new THREE.Group();
    const g = this.grid, x0 = g.xmin, x1 = g.xmin + g.width * g.res, y0 = g.ymax - g.height * g.res, y1 = g.ymax;
    const inside = (p) => p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1;
    for (const { lines, color, width } of groups) {
      const pos = [], fixed = [];
      const put = (q) => { pos.push(q[0] - this.cx, q[1] - this.cy, q.length > 2 ? q[2] - this.z0 + LIFT : 0); fixed.push(q.length > 2); };
      for (const pts of lines) for (let n = 1; n < pts.length; n++) {
        const p = pts[n - 1], q = pts[n];
        if (!inside(p) && !inside(q)) continue;
        // zhuštění, aby čára sledovala terén i na dlouhých úsecích
        const k = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / g.res)), at = (s) => p.map((c, i) => c + (q[i] - c) * s / k);
        for (let s = 0, a = p; s < k; s++) { const b = at(s + 1); if (inside(a) && inside(b)) { put(a); put(b); } a = b; }
      }
      if (!pos.length) continue;
      const o = new LineSegments2(new LineSegmentsGeometry().setPositions(pos), new LineMaterial({ color, linewidth: width, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -40 }));
      o.userData.fixed = fixed;
      o.frustumCulled = false; // výšky se mění bez přepočtu obálky
      o.renderOrder = 3;
      this.lines.add(o);
    }
    this.world.add(this.lines);
    this._drape();
    this.render();
  }

  /** Zeslabí toky, aby pod nimi vynikla vlna. */
  fadeLines(faded) {
    for (const o of this.lines?.children ?? []) if (o.material.transparent !== faded) { o.material.transparent = faded; o.material.opacity = faded ? 0.3 : 1; o.material.needsUpdate = true; }
  }

  /** Položí čáry na terén, i když se jeho výšky změnily. */
  _drape() {
    for (const o of this.lines?.children ?? []) {
      const { data } = o.geometry.attributes.instanceStart, a = data.array;
      o.userData.fixed.forEach((f, i) => { if (!f) a[3 * i + 2] = this.heightAt(a[3 * i] + this.cx, a[3 * i + 1] + this.cy) + LIFT; });
      data.needsUpdate = true;
    }
  }

  /**
   * Těleso nové hráze.
   * @param {object|null} mesh síť z damMesh s počátkem `origin()`; null = žádné
   * @param {'fill'|'gravity'|'arch'} [type]
   */
  setDam(mesh, type) {
    if (!mesh || this.dam?.name !== type) this._drop('dam');
    if (this.terrain && mesh) {
      const geo = new THREE.BufferGeometry();
      for (const [k, n] of [['position', 3], ['normal', 3], ['uv', 2]]) geo.setAttribute(k, new THREE.BufferAttribute(mesh[k], n));
      geo.setIndex(new THREE.BufferAttribute(mesh.index, 1));
      mesh.groups.forEach(([start, count], i) => geo.addGroup(start, count, i));
      if (this.dam) { this.dam.geometry.dispose(); this.dam.geometry = geo; }
      else {
        this.dam = new THREE.Mesh(geo, DAM_LOOK[type]());
        this.dam.name = type;
        this.dam.frustumCulled = false;
        this.world.add(this.dam);
      }
    }
    this.render();
  }

  /**
   * Průlom v existující hrázi: body terénu v něm klesnou o díl `open` cesty na dno hotového
   * průlomu a odkrytá plocha dostane vlastní povrch, který se na okraji prolne do podkladové mapy.
   * @param {{cells:number[], zEnd:number[]}|null} cut průlom z terrainBreach; null = hráz je celá
   * @param {number} [open] 0–1
   * @param {boolean} [concrete] povrch je beton, jinak zemina
   */
  setBreach(cut, open = 0, concrete = false) {
    if (!this.terrain) return;
    const { data: z } = this.grid, top = this.terrain.geometry.attributes.position;
    const level = (f) => {
      const { src: { cells, zEnd }, z0, range } = this.cut, own = this.breach.geometry.attributes.position;
      cells.forEach((i, k) => {
        z[i] = z0[k] + f * (zEnd[k] - z0[k]);
        this.tpos[3 * i + 2] = own.array[3 * k + 2] = z[i] - this.z0;
      });
      top.addUpdateRange(...range);
      top.needsUpdate = own.needsUpdate = true;
      this._drape();
    };
    if (this.cut && this.cut.src !== cut) { level(0); this.cut = null; this._drop('breach'); }
    if (cut?.cells.length) {
      if (!this.cut) {
        const lo = cut.cells.reduce((a, b) => Math.min(a, b)), hi = cut.cells.reduce((a, b) => Math.max(a, b));
        this.cut = { src: cut, z0: cut.cells.map((i) => z[i]), range: [3 * lo, 3 * (hi - lo + 1)] };
        this.breach = this._breachMesh(cut.cells, concrete ? BARE_CONCRETE() : BARE_SOIL());
        this.world.add(this.breach);
      }
      level(open);
    }
    this.render();
  }

  /** Síť čtverců terénu kolem bodů `cells`; k-tý vrchol patří k-tému bodu, okrajové vrcholy jsou průhledné. */
  _breachMesh(cells, material) {
    const { width: W, height: H, data: z } = this.grid, all = [...cells], id = new Map(cells.map((i, k) => [i, k])), idx = [];
    const vertex = (i) => { if (!id.has(i)) { id.set(i, all.length); all.push(i); } return id.get(i); };
    for (const a of new Set(cells.flatMap((i) => [i, i - 1, i - W, i - W - 1]))) {
      const square = [a, a + W, a + 1, a + W + 1]; // levý horní, dolní, pravý horní a dolní vrchol
      if (a < 0 || a % W > W - 2 || a >= (H - 1) * W || square.some((i) => z[i] !== z[i])) continue;
      const [p, q, r, s] = square.map(vertex);
      idx.push(p, q, r, r, q, s);
    }
    const geo = new THREE.BufferGeometry(), pos = all.flatMap((i) => [...this.tpos.subarray(3 * i, 3 * i + 3)]);
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(all.flatMap((_, k) => [pos[3 * k], pos[3 * k + 1]]), 2)); // povrch má měřítko v metrech
    geo.setAttribute('color', new THREE.Float32BufferAttribute(all.flatMap((_, k) => [1, 1, 1, k < cells.length ? 1 : 0]), 4));
    geo.setIndex(idx);
    Object.assign(material, { flatShading: true, vertexColors: true, transparent: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    const mesh = new THREE.Mesh(geo, material);
    mesh.renderOrder = 1; // po terénu, před vodou
    mesh.frustumCulled = false;
    return mesh;
  }

  setExaggeration(k) {
    this.exag = k;
    this.world.scale.set(1, 1, k);
    this.render();
  }

  /** Kamera šikmo od jihu (popř. z daného azimutu) na celý výřez. */
  home(target) {
    const g = this.grid; if (!g) return;
    const span = Math.max(g.width, g.height) * g.res;
    const t = target ? new THREE.Vector3(target[0] - this.cx, target[1] - this.cy, 0) : new THREE.Vector3(0, 0, 0);
    t.z = (this.heightAt(t.x + this.cx, t.y + this.cy) || this.zRange / 2) * this.exag;
    this.controls.target.copy(t);
    this.camera.position.set(t.x, t.y - span * 0.95, t.z + span * 0.75);
    this.controls.update();
    this.render();
  }

  /** Poloha a cíl kamery v EPSG:5514 (z v zobrazeném měřítku) – pro návrat do stejného pohledu. */
  pose() { return [this.camera.position, this.controls.target].map((p) => p.clone().add(new THREE.Vector3(this.cx, this.cy, this.z0 * this.exag))); }
  setPose(pose) {
    [this.camera.position, this.controls.target].forEach((p, i) => p.copy(pose[i]).sub(new THREE.Vector3(this.cx, this.cy, this.z0 * this.exag)));
    this.controls.update();
    this.render();
  }

  /**
   * Kamera na hráz šikmo ze směru `from` (jednotkový vektor po vodě). Vejde se celá koruna i vzdušní
   * líc nové hráze; ze zkoušených úhlů vyhraje ten, ze kterého terén zakrývá z hráze nejméně, při
   * podobném výhledu ten nižší.
   * @param {number[][]} crest body koruny [x, y, z] (5514), uprostřed střed záběru
   * @param {number} z výška středu záběru [m n. m.]
   * @param {number[]} from
   */
  lookAt(crest, z, from) {
    const { up, fov, aspect } = this.camera, rad = Math.PI / 180, tan = 0.85 * Math.tan(fov * rad / 2);
    const local = ([px, py, h]) => new THREE.Vector3(px - this.cx, py - this.cy, (h - this.z0) * this.exag);
    const [x, y] = crest[crest.length >> 1], t = local([x, y, z]);
    let fit = crest.map(local), probes = fit; // existující hráz je součást terénu, stačí koruna
    if (this.dam) { // trojúhelníky koruny a vzdušního líce (skupiny 1 a 2 z damMesh), z nich nejvýš 80 těžišť
      const { groups: [, top, face], index, attributes } = this.dam.geometry;
      fit = Array.from(index.array.subarray(top.start, face.start + face.count), (i) => new THREE.Vector3().fromBufferAttribute(attributes.position, i).multiply({ x: 1, y: 1, z: this.exag }));
      probes = [];
      for (let i = 0; i < fit.length; i += 3 * Math.ceil(fit.length / 240)) probes.push(new THREE.Vector3().add(fit[i]).add(fit[i + 1]).add(fit[i + 2]).divideScalar(3));
    }
    /** Místo kamery: výška nad obzorem `deg`, pootočení `turn` a vzdálenost, ze které se vejdou všechny body. */
    const place = (deg, turn) => {
      const d = new THREE.Vector3(from[0], from[1], Math.tan(deg * rad)).applyAxisAngle(up, turn * rad).normalize();
      const right = new THREE.Vector3().crossVectors(up, d).normalize(), above = new THREE.Vector3().crossVectors(d, right), p = new THREE.Vector3();
      const dist = fit.reduce((m, q) => { p.subVectors(q, t); return Math.max(m, p.dot(d) + Math.max(Math.abs(p.dot(right)) / aspect, Math.abs(p.dot(above))) / tan); }, 60);
      return d.multiplyScalar(dist).add(t);
    };
    /** Podíl hráze, který z místa c není schovaný za terénem. */
    const visible = (c) => probes.filter((p) => {
      for (let q = 0.04; q < 1; q += 0.02) { const s = p.clone().lerp(c, q); if (this.surfaceAt(s.x, s.y) * this.exag > s.z) return false; }
      return true;
    }).length / probes.length;
    const views = [25, 35, 45, 55, 65].flatMap((deg) => [35, -35, 0].map((turn) => { const c = place(deg, turn); return [visible(c) - deg / 200, c]; }));
    this.controls.target.copy(t);
    this.camera.position.copy(views.reduce((m, v) => (v[0] > m[0] ? v : m))[1]);
    this.controls.update();
    this.render();
  }

  dispose() {
    this.ro.disconnect();
    if (this.marker) this.scene.remove(this.marker);
    this.clearPool();
    for (const k of ['terrain', 'water', 'lines', 'dam', 'breach']) this._drop(k);
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
