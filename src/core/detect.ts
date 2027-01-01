/** ArUco marker detection with sub-pixel corners. Pure TypeScript, no OpenCV. */
import { CODES, GRID } from "./dictionary";
import { adaptiveThreshold, fitLine, edgeAlong, halve, sample, type Gray } from "./image";
import { applyH, homography, type Vec2 } from "./linalg";

export interface Marker {
  id: number;
  /** clockwise in the image from the marker's own top-left */
  corners: [Vec2, Vec2, Vec2, Vec2];
  /** bits that had to be corrected, 0 is a perfect read */
  errors: number;
}

const ROTATED: number[][][] = CODES.map((hex) => {
  const bits = [...hex].flatMap((c) => [3, 2, 1, 0].map((s) => (parseInt(c, 16) >> s) & 1));
  const rots = [bits];
  for (let r = 1; r < 4; r++) {
    const p = rots[r - 1];
    // rotate counter-clockwise: value at (row, col) comes from (col, n-1-row)
    rots.push(p.map((_, i) => p[(i % GRID) * GRID + (GRID - 1 - Math.floor(i / GRID))]));
  }
  return rots;
});

export function detectMarkers(full: Gray, maxErrors = 3): Marker[] {
  // Find candidates on a pyramid level near 1600 px, then refine on the full image.
  let g = full, k = 1;
  while (Math.max(g.w, g.h) > 2200) {
    g = halve(g);
    k *= 2;
  }
  const found = new Map<number, Marker & { area: number }>();
  const base = Math.max(g.w, g.h);
  for (const radius of [Math.round(base / 130), Math.round(base / 45)]) {
    for (const quad of quads(g, adaptiveThreshold(g, Math.max(4, radius), 6))) {
      const q = quad.map(([x, y]) => [x * k + (k - 1) / 2, y * k + (k - 1) / 2] as Vec2);
      const m = decode(full, q, maxErrors);
      if (!m) continue;
      const refined = refineQuad(full, m.corners);
      if (!refined) continue;
      const area = polyArea(refined);
      const old = found.get(m.id);
      if (!old || m.errors < old.errors || (m.errors === old.errors && area > old.area * 1.05))
        found.set(m.id, { id: m.id, errors: m.errors, corners: refined, area });
    }
  }
  return [...found.values()].sort((a, b) => a.id - b.id).map(({ area: _, ...m }) => m);
}

const polyArea = (p: Vec2[]) => {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const q = p[(i + 1) % p.length];
    s += p[i][0] * q[1] - q[0] * p[i][1];
  }
  return Math.abs(s) / 2;
};

/** Trace outer boundaries of dark blobs and keep the ones that are convincing quads. */
function quads(g: Gray, bin: Uint8Array): Vec2[][] {
  const { w, h } = g;
  const seen = new Uint8Array(w * h);
  const out: Vec2[][] = [];
  const minSide = 10;
  const DX = [1, 1, 0, -1, -1, -1, 0, 1], DY = [0, 1, 1, 1, 0, -1, -1, -1];
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : bin[y * w + x]);
  const stack = new Int32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i0 = y * w + x;
      if (!bin[i0] || seen[i0]) continue;
      // flood fill to mark the blob and get its box
      let sp = 0, n = 0, x0 = x, x1 = x, y1 = y;
      stack[sp++] = i0;
      seen[i0] = 1;
      while (sp) {
        const i = stack[--sp];
        n++;
        const px = i % w, py = (i / w) | 0;
        if (px < x0) x0 = px;
        if (px > x1) x1 = px;
        if (py > y1) y1 = py;
        if (px > 0 && bin[i - 1] && !seen[i - 1]) (seen[i - 1] = 1), (stack[sp++] = i - 1);
        if (px < w - 1 && bin[i + 1] && !seen[i + 1]) (seen[i + 1] = 1), (stack[sp++] = i + 1);
        if (py > 0 && bin[i - w] && !seen[i - w]) (seen[i - w] = 1), (stack[sp++] = i - w);
        if (py < h - 1 && bin[i + w] && !seen[i + w]) (seen[i + w] = 1), (stack[sp++] = i + w);
      }
      const bw = x1 - x0 + 1, bh = y1 - y + 1;
      if (bw < minSide || bh < minSide || n < 40 || bw > w * 0.9 || bh > h * 0.9) continue;
      // Moore boundary trace from the topmost-leftmost pixel
      const b: Vec2[] = [];
      let cx = x, cy = y, dir = 0;
      const limit = 8 * (bw + bh);
      do {
        b.push([cx, cy]);
        let moved = false;
        for (let s = 0; s < 8; s++) {
          const d = (dir + 6 + s) % 8;
          if (at(cx + DX[d], cy + DY[d])) {
            cx += DX[d];
            cy += DY[d];
            dir = d;
            moved = true;
            break;
          }
        }
        if (!moved) break;
      } while ((cx !== x || cy !== y) && b.length < limit);
      if (b.length < 4 * minSide - 8 || b.length >= limit) continue;
      const q = toQuad(b);
      if (q) out.push(q);
    }
  return out;
}

function toQuad(b: Vec2[]): Vec2[] | null {
  const far = (p: Vec2) => b.reduce((m, q, i) => {
    const d = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2;
    return d > m.d ? { d, i } : m;
  }, { d: -1, i: 0 }).i;
  const i0 = far(b[0]), i2 = far(b[i0]);
  const [s, e] = i0 < i2 ? [i0, i2] : [i2, i0];
  const A = b[s], B = b[e];
  const L = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1;
  const side = (p: Vec2) => ((B[0] - A[0]) * (p[1] - A[1]) - (B[1] - A[1]) * (p[0] - A[0])) / L;
  let p = -1, q = -1, mp = 0, mq = 0;
  for (let i = 0; i < b.length; i++) {
    const d = side(b[i]);
    if (d > mp) (mp = d), (p = i);
    if (d < mq) (mq = d), (q = i);
  }
  if (p < 0 || q < 0 || mp < 4 || -mq < 4) return null;
  // positive side is clockwise-next in image coordinates (y down)
  const quad: Vec2[] = [A, b[q], B, b[p]];
  const tol = Math.max(1.8, L * 0.022);
  let bad = 0;
  for (const c of b) {
    let m = Infinity;
    for (let i = 0; i < 4; i++) {
      const u = quad[i], v = quad[(i + 1) % 4];
      const dx = v[0] - u[0], dy = v[1] - u[1], l2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((c[0] - u[0]) * dx + (c[1] - u[1]) * dy) / l2));
      m = Math.min(m, Math.hypot(c[0] - u[0] - dx * t, c[1] - u[1] - dy * t));
    }
    if (m > tol) bad++;
  }
  if (bad > b.length * 0.06) return null;
  const sides = quad.map((u, i) => Math.hypot(u[0] - quad[(i + 1) % 4][0], u[1] - quad[(i + 1) % 4][1]));
  if (Math.min(...sides) < 8 || Math.max(...sides) / Math.min(...sides) > 8) return null;
  return quad;
}

function decode(g: Gray, q: Vec2[], maxErrors: number): { id: number; corners: Vec2[]; errors: number } | null {
  const n = GRID + 2;
  const H = homography([[0, 0], [n, 0], [n, n], [0, n]], q);
  const cells = new Float64Array(n * n);
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++) {
      let s = 0;
      for (const dy of [0.35, 0.5, 0.65])
        for (const dx of [0.35, 0.5, 0.65]) {
          const p = applyH(H, [c + dx, r + dy]);
          s += sample(g, p[0], p[1]);
        }
      cells[r * n + c] = s / 9;
    }
  const sorted = Float64Array.from(cells).sort();
  if (sorted[sorted.length - 3] - sorted[3] < 22) return null;
  // Otsu on cell means
  let th = 0, bestV = -1;
  const sum = sorted.reduce((a, b) => a + b, 0);
  let acc = 0;
  for (let i = 1; i < sorted.length; i++) {
    acc += sorted[i - 1];
    const v = i * (sorted.length - i) * (acc / i - (sum - acc) / (sorted.length - i)) ** 2;
    if (v > bestV) (bestV = v), (th = (sorted[i - 1] + sorted[i]) / 2);
  }
  let border = 0;
  for (let i = 0; i < n; i++)
    for (const j of [i, (n - 1) * n + i, i * n, i * n + n - 1]) if (cells[j] > th) border++;
  if (border > 3) return null;
  const bits: number[] = [];
  for (let r = 1; r <= GRID; r++) for (let c = 1; c <= GRID; c++) bits.push(cells[r * n + c] > th ? 1 : 0);
  let best = { e: maxErrors + 1, id: -1, r: 0 };
  for (let id = 0; id < ROTATED.length; id++)
    for (let r = 0; r < 4; r++) {
      let e = 0;
      const t = ROTATED[id][r];
      for (let i = 0; i < 36 && e < best.e; i++) if (bits[i] !== t[i]) e++;
      if (e < best.e) best = { e, id, r };
    }
  if (best.id < 0) return null;
  // template rotated ccw r times: its original top-left now sits at corner index (4 - r) % 4
  const o = (4 - best.r) % 4;
  return { id: best.id, errors: best.e, corners: [0, 1, 2, 3].map((i) => q[(i + o) % 4]) };
}

/** Fit a line to each side from sub-pixel edge samples and intersect neighbours. */
function refineQuad(g: Gray, q: Vec2[]): [Vec2, Vec2, Vec2, Vec2] | null {
  let cur = q;
  for (let pass = 0; pass < 2; pass++) {
    const lines = cur.map((a, i) => {
      const b = cur[(i + 1) % 4];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const n: Vec2 = [(b[1] - a[1]) / L, -(b[0] - a[0]) / L]; // outward for clockwise (y down)
      const reach = pass ? Math.min(2.5, L / 14) : Math.min(7, Math.max(2, L / 12));
      const N = Math.max(8, Math.min(48, Math.round(L * 0.7)));
      const pts: Vec2[] = [];
      for (let k = 0; k < N; k++) {
        const t = 0.08 + (0.84 * (k + 0.5)) / N;
        const h = edgeAlong(g, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], n, reach, 1, 1);
        if (h) pts.push(h.p);
      }
      return pts.length >= N * 0.5 ? fitLine(pts) : null;
    });
    if (lines.some((l) => !l)) return null;
    const next: Vec2[] = [];
    for (let i = 0; i < 4; i++) {
      const l1 = lines[(i + 3) % 4]!, l2 = lines[i]!;
      const det = l1.d[0] * l2.d[1] - l1.d[1] * l2.d[0];
      if (Math.abs(det) < 0.05) return null;
      const t = ((l2.c[0] - l1.c[0]) * l2.d[1] - (l2.c[1] - l1.c[1]) * l2.d[0]) / det;
      next.push([l1.c[0] + l1.d[0] * t, l1.c[1] + l1.d[1] * t]);
    }
    if (next.some((p, i) => Math.hypot(p[0] - q[i][0], p[1] - q[i][1]) > 8)) return null;
    cur = next;
  }
  return cur as [Vec2, Vec2, Vec2, Vec2];
}
