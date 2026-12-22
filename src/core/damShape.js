// Tvar tělesa nové hráze v terénu: půdorys pro mapu a síť trojúhelníků pro 3D pohled.
//
// Příčný řez (damBody.js) se vede podél osy hráze. V každé stanici líce klesají od koruny, dokud
// nenarazí na terén – tam je pata. V ostrém lomu osy se řez otočí na místě: na vnější straně
// vznikne kužel, na vnitřní se tělesa obou úseků překryjí a vidět je to vyšší z nich.

import { faces, foundation } from './damBody.js';
import { stationing } from './rasterize.js';

/** Krok stanic podél osy, krok hledání paty do hloubky a přesah pod terén [m]. */
const STEP = 3, DEPTH_STEP = 0.5, BURIED = 1.5;
/** Lom do 10° se vyhladí společnou normálou, v ostřejším se normála otáčí po nejvýš 10°. */
const TURN = Math.PI / 18;

/** Stanice podél osy: poloha, staničení a jednotková normála k nádrži. */
function stations(axis, side) {
  const out = [];
  let s0 = 0, last = null;
  for (let i = 1; i < axis.length; i++) {
    const [ax, ay] = axis[i - 1], dx = axis[i][0] - ax, dy = axis[i][1] - ay, L = Math.hypot(dx, dy);
    if (!(L > 0)) continue;
    const dir = Math.atan2(side * dx, -side * dy), n = Math.ceil(L / STEP);
    const turn = last == null ? 0 : Math.atan2(Math.sin(dir - last), Math.cos(dir - last)), fan = Math.ceil(Math.abs(turn) / TURN);
    const add = (t, a) => out.push({ x: ax + t * dx, y: ay + t * dy, s: s0 + t * L, nx: Math.cos(a), ny: Math.sin(a) });
    if (last != null) out.pop(); // stanici ve vrcholu nahradí jedna společná, nebo vějíř
    if (last == null || fan < 2) add(0, dir - turn / 2);
    else for (let k = 0; k <= fan; k++) add(0, last + turn * k / fan);
    for (let k = 1; k <= n; k++) add(k / n, dir);
    last = dir; s0 += L;
  }
  return out;
}

/**
 * Těleso hráze v terénu.
 * @param {number[][]} axis osa hráze [[x,y],…]
 * @param {1|-1} side strana nádrže, +1 = vlevo od směru osy
 * @param {{type:string, section:object, height:number}} body rozměry z damBody
 * @param {number} crest kóta koruny
 * @param {(x:number, y:number) => number} ground kóta terénu (NaN = bez dat)
 * @returns {object[][]} souvislé části; stanice navíc nese hloubku paty pod korunou na návodní (yu)
 *   a vzdušní straně (yd), obě 0 = koruna je tu pod terénem. Část začíná a končí za okrajem terénu.
 */
export function damParts(axis, side, { section, height }, crest, ground) {
  const deepest = height + 40; // terén pod hrází klesá, pata proto bývá níž než v ose
  const toe = (t, k) => {
    const clear = (y) => { const d = (k ? -1 : 1) * faces(section, y)[k]; return crest - y - ground(t.x + d * t.nx, t.y + d * t.ny); };
    let a = clear(0);
    if (!(a > 0)) return 0;
    for (let y = DEPTH_STEP; y <= deepest; y += DEPTH_STEP) {
      const b = clear(y);
      if (!(b > 0)) return b === b ? y - DEPTH_STEP * b / (b - a) : y - DEPTH_STEP;
      a = b;
    }
    return deepest;
  };
  const all = stations(axis, side).map((t) => ({ ...t, yu: toe(t, 0), yd: toe(t, 1) }));
  const open = (t) => t && (t.yu > 0 || t.yd > 0), parts = [];
  let cur = null;
  all.forEach((t, i) => {
    if (open(t) || open(all[i - 1]) || open(all[i + 1])) (cur ??= []).push(t);
    else if (cur) { parts.push(cur); cur = null; }
  });
  if (cur) parts.push(cur);
  return parts.filter((p) => p.length > 1);
}

/** Půdorys: obrys každé části podél pat obou líců [[x,y],…]. */
export function damOutline(axis, parts, section) {
  const { at, point } = stationing(axis);
  const edge = (part, k) => part.map((t) => {
    const n = faces(section, k ? t.yd : t.yu)[k], d = k ? -n : n, p = [t.x + d * t.nx, t.y + d * t.ny];
    // na vnitřní straně lomu leží pata uvnitř tělesa sousedního úseku
    const q = point(at(...p));
    return Math.hypot(p[0] - q[0], p[1] - q[1]) > n - 0.5 ? p : null;
  }).filter(Boolean);
  return parts.map((part) => [...edge(part, 0), ...edge(part, 1).reverse()]);
}

/**
 * Uzavřená síť trojúhelníků tělesa.
 * @param {object[][]} parts části z damParts
 * @param {1|-1} side strana nádrže
 * @param {{type:string, section:object}} body
 * @param {number} crest kóta koruny
 * @param {number[]} origin [x, y, z] počátek místních souřadnic
 * @param {(t:{x:number, y:number}) => number} [cut] hloubka průlomu pod korunou v dané stanici [m]
 * @returns {{position:Float32Array, normal:Float32Array, uv:Float32Array, index:Uint32Array, groups:number[][]}}
 *   uv = poloha na povrchu [m]: podél osy a po líci dolů; groups = [začátek, délka] v index pro
 *   návodní líc, korunu, vzdušní líc a zbytek (stěny a dno průlomu, čela, spodek)
 */
export function damMesh(parts, side, { type, section }, crest, [ox, oy, oz], cut = () => 0) {
  const pos = [], nor = [], uv = [], faceIndex = [[], [], [], []];
  const { neck, up, down } = section, lu = Math.hypot(1, up), ld = Math.hypot(1, down);
  /** Bod řezu: vodorovně n po vodě od osy, v hloubce y pod korunou; (a, c) normála v rovině řezu. */
  const vertex = (t, [n, y], a, c, u, v) => {
    pos.push(t.x - n * t.nx - ox, t.y - n * t.ny - oy, crest - y - oz);
    nor.push(-a * t.nx, -a * t.ny, c);
    uv.push(u, v);
    return pos.length / 3 - 1;
  };
  const tri = (f, a, b, c) => (side > 0 ? faceIndex[f].push(a, b, c) : faceIndex[f].push(a, c, b));
  for (const part of parts) {
    // body řezu od návodní paty přes korunu ke vzdušní patě, obě paty pod terénem
    const rows = part.map((t) => {
      const yu = t.yu + Math.max(BURIED, foundation(type, t.yu)), yd = t.yd + Math.max(BURIED, foundation(type, t.yd));
      const top = Math.min(Math.max(0, cut(t)), yu, yd), mid = Math.min(yd, Math.max(top, neck));
      return [[-faces(section, yu)[0], yu], [-faces(section, top)[0], top], [faces(section, top)[1], top], [faces(section, mid)[1], mid], [faces(section, yd)[1], yd]];
    });
    const strip = (i, j, a, c, f, l = 0) => {
      let p = -1, q = -1, low = false;
      part.forEach((t, k) => {
        const [A, B] = [rows[k][i], rows[k][j]], cutHere = f === 1 && A[1] > 0;
        const u = vertex(t, A, a, c, t.s, l ? l * A[1] : A[0]), v = vertex(t, B, a, c, t.s, l ? l * B[1] : B[0]);
        const g = cutHere || low ? 3 : f; // snížená koruna je dno nebo stěna průlomu
        if (k) { tri(g, p, q, v); tri(g, p, v, u); }
        p = u; q = v; low = cutHere;
      });
    };
    strip(0, 1, -1 / lu, up / lu, 0, lu);
    strip(1, 2, 0, 1, 1);
    if (neck) strip(2, 3, 1, 0, 2, 1);
    strip(3, 4, 1 / ld, down / ld, 2, ld);
    strip(4, 0, 0, -1, 3);
    for (const [k, dir] of [[0, -1], [part.length - 1, 1]]) {
      const t = part[k], v = rows[k].map((p) => vertex(t, p, 0, 0, ...p)), e = dir * side;
      for (const i of v) { nor[3 * i] = e * t.ny; nor[3 * i + 1] = -e * t.nx; }
      for (let i = 1; i < 4; i++) tri(3, v[0], v[dir > 0 ? i : i + 1], v[dir > 0 ? i + 1 : i]);
    }
  }
  let n = 0;
  const groups = faceIndex.map((f) => { const start = n; n += f.length; return [start, f.length]; });
  return { position: new Float32Array(pos), normal: new Float32Array(nor), uv: new Float32Array(uv), index: new Uint32Array(faceIndex.flat()), groups };
}
