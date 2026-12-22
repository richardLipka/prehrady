// Rasterizace lomené čáry hráze do mřížky metodou "supercover" (Amanatides & Woo 1987):
// označí VŠECHNY buňky, kterými úsečka prochází. Výsledná čára je 4-souvislá, takže ji
// nepřeteče ani 8-souvislé šíření vody přes roh buňky.

/**
 * @param {import('./grid.js').Grid} grid
 * @param {number[][]} pts body lomené čáry [[x,y],...] v EPSG:5514
 * @returns {{cells:number[], seg:number[]}} indexy buněk a index úseku, ke kterému patří
 */
export function rasterizePolyline(grid, pts) {
  const seen = new Set();
  const cells = [], seg = [];
  for (let s = 0; s < pts.length - 1; s++) {
    const [x0, y0] = grid.toColRow(...pts[s]);
    const [x1, y1] = grid.toColRow(...pts[s + 1]);
    traverse(x0, y0, x1, y1, (c, r) => {
      if (c < 0 || r < 0 || c >= grid.width || r >= grid.height) return;
      const i = r * grid.width + c;
      if (!seen.has(i)) { seen.add(i); cells.push(i); seg.push(s); }
    });
  }
  return { cells, seg };
}

function traverse(x0, y0, x1, y1, visit) {
  let c = Math.floor(x0), r = Math.floor(y0);
  const cEnd = Math.floor(x1), rEnd = Math.floor(y1);
  const dx = x1 - x0, dy = y1 - y0;
  const stepC = Math.sign(dx), stepR = Math.sign(dy);
  const tDeltaC = dx !== 0 ? Math.abs(1 / dx) : Infinity;
  const tDeltaR = dy !== 0 ? Math.abs(1 / dy) : Infinity;
  let tMaxC = dx > 0 ? (c + 1 - x0) / dx : dx < 0 ? (x0 - c) / -dx : Infinity;
  let tMaxR = dy > 0 ? (r + 1 - y0) / dy : dy < 0 ? (y0 - r) / -dy : Infinity;
  visit(c, r);
  let guard = Math.abs(cEnd - c) + Math.abs(rEnd - r) + 2;
  while ((c !== cEnd || r !== rEnd) && guard-- > 0) {
    if (tMaxC < tMaxR) { c += stepC; tMaxC += tDeltaC; }
    else { r += stepR; tMaxR += tDeltaR; }
    visit(c, r);
  }
}

/** Délka lomené čáry [m]. */
export function polylineLength(pts) {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return L;
}

/**
 * Staničení na lomené čáře.
 * @param {number[][]} pts
 * @returns {{length:number, at:(x:number, y:number)=>number, point:(s:number)=>number[]}}
 *   at = staničení kolmého průmětu bodu na nejbližší úsek, point = bod v daném staničení
 */
export function stationing(pts) {
  const seg = [];
  let L = 0;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
    const l = Math.hypot(bx - ax, by - ay);
    if (l > 0) seg.push({ ax, ay, dx: bx - ax, dy: by - ay, l, s0: L });
    L += l;
  }
  const at = (x, y) => {
    let best = Infinity, s = 0;
    for (const g of seg) {
      const t = Math.max(0, Math.min(1, ((x - g.ax) * g.dx + (y - g.ay) * g.dy) / (g.l * g.l)));
      const d = Math.hypot(x - g.ax - t * g.dx, y - g.ay - t * g.dy);
      if (d < best) { best = d; s = g.s0 + t * g.l; }
    }
    return s;
  };
  const point = (s) => {
    const g = seg.find((q) => s <= q.s0 + q.l) ?? seg.at(-1);
    if (!g) return pts[0];
    const t = Math.max(0, Math.min(1, (s - g.s0) / g.l));
    return [g.ax + t * g.dx, g.ay + t * g.dy];
  };
  return { length: L, at, point };
}

/** Vzorkuje lomenou čáru s krokem step; vrací [{x,y,s}] (s = staničení od začátku). */
export function samplePolyline(pts, step) {
  const out = [];
  let s0 = 0;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
    const L = Math.hypot(bx - ax, by - ay);
    const n = Math.max(1, Math.ceil(L / step));
    for (let k = i === 1 ? 0 : 1; k <= n; k++) {
      const t = k / n;
      out.push({ x: ax + t * (bx - ax), y: ay + t * (by - ay), s: s0 + t * L });
    }
    s0 += L;
  }
  return out;
}

/**
 * Vyplnění polygonu (s dírami, pravidlo sudá/lichá) scanline algoritmem.
 * Volá visit(index) pro každou buňku, jejíž střed leží uvnitř.
 * @param {import('./grid.js').Grid} grid
 * @param {number[][][]} rings prstence [[x,y],...] v souřadnicích mřížky (EPSG:5514)
 */
export function fillPolygon(grid, rings, visit) {
  // průsečíky hran se středy řádků; hrana se dotkne jen řádků, které protíná (velké nádrže
  // mají přes 20 tisíc vrcholů, procházet je pro každý řádek trvalo sekundy)
  const rows = [];
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
      const ra = Math.max(0, Math.floor((grid.ymax - Math.max(yi, yj)) / grid.res - 0.5));
      const rb = Math.min(grid.height - 1, Math.ceil((grid.ymax - Math.min(yi, yj)) / grid.res - 0.5));
      for (let r = ra; r <= rb; r++) {
        const y = grid.ymax - (r + 0.5) * grid.res;
        if ((yi > y) !== (yj > y)) (rows[r] ??= []).push(xi + (y - yi) / (yj - yi) * (xj - xi));
      }
    }
  }
  for (let r = 0; r < rows.length; r++) {
    const xs = rows[r];
    if (!xs) continue;
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const c0 = Math.max(0, Math.ceil((xs[k] - grid.xmin) / grid.res - 0.5));
      const c1 = Math.min(grid.width - 1, Math.floor((xs[k + 1] - grid.xmin) / grid.res - 0.5));
      for (let c = c0; c <= c1; c++) visit(r * grid.width + c);
    }
  }
}
