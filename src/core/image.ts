import type { Vec2 } from "./linalg";

/** 8-bit greyscale image. */
export interface Gray {
  w: number;
  h: number;
  data: Uint8Array;
}

export function toGray(rgba: ArrayLike<number>, w: number, h: number): Gray {
  const data = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < data.length; i++, j += 4)
    data[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29 + 128) >> 8;
  return { w, h, data };
}

export function halve(g: Gray): Gray {
  const w = g.w >> 1, h = g.h >> 1;
  const data = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = 2 * y * g.w + 2 * x;
      data[y * w + x] = (g.data[i] + g.data[i + 1] + g.data[i + g.w] + g.data[i + g.w + 1] + 2) >> 2;
    }
  return { w, h, data };
}

/** Bilinear sample. Pixel centres sit at integer coordinates. */
export function sample(g: Gray, x: number, y: number): number {
  if (x < 0) x = 0;
  else if (x > g.w - 1.001) x = g.w - 1.001;
  if (y < 0) y = 0;
  else if (y > g.h - 1.001) y = g.h - 1.001;
  const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0;
  const i = y0 * g.w + x0, d = g.data;
  return (
    (d[i] * (1 - fx) + d[i + 1] * fx) * (1 - fy) + (d[i + g.w] * (1 - fx) + d[i + g.w + 1] * fx) * fy
  );
}

/**
 * Mean-over-window adaptive threshold: 1 where a pixel is darker than its
 * neighbourhood by more than `c`.
 */
export function adaptiveThreshold(g: Gray, radius: number, c: number): Uint8Array {
  const { w, h, data } = g;
  const W = w + 1;
  const I = new Float64Array(W * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += data[y * w + x];
      I[(y + 1) * W + x + 1] = I[y * W + x + 1] + row;
    }
  }
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - radius), y1 = Math.min(h, y + radius + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - radius), x1 = Math.min(w, x + radius + 1);
      const s = I[y1 * W + x1] - I[y0 * W + x1] - I[y1 * W + x0] + I[y0 * W + x0];
      if (data[y * w + x] * (y1 - y0) * (x1 - x0) < s - c * (y1 - y0) * (x1 - x0)) out[y * w + x] = 1;
    }
  }
  return out;
}

export interface EdgeHit {
  p: Vec2;
  /** signed gradient in grey levels per pixel, along the search normal */
  g: number;
}

/**
 * Sub-pixel edge along a normal. Averages `span` samples along the tangent to
 * beat noise, then places a parabola on the gradient peak.
 */
export function edgeAlong(
  img: Gray, p: Vec2, n: Vec2, reach: number, polarity = 0, span = 2, minGrad = 3,
): EdgeHit | null {
  const step = 0.5;
  const N = Math.ceil(reach / step);
  const t: Vec2 = [-n[1], n[0]];
  const prof = new Float64Array(2 * N + 5);
  for (let i = 0; i < prof.length; i++) {
    const d = (i - N - 2) * step;
    let s = 0;
    for (let k = -span; k <= span; k++)
      s += sample(img, p[0] + n[0] * d + t[0] * k, p[1] + n[1] * d + t[1] * k);
    prof[i] = s / (2 * span + 1);
  }
  const grad = (i: number) => (prof[i + 2] + prof[i + 1] - prof[i - 1] - prof[i - 2]) / (6 * step);
  let best = -1, bv = minGrad;
  for (let i = 2; i < prof.length - 2; i++) {
    const g = grad(i);
    const v = polarity === 0 ? Math.abs(g) : g * polarity;
    // mild preference for the edge nearest to where the person pointed
    const d = Math.abs(i - N - 2) / N;
    const w = v * (1 - 0.35 * d * d);
    if (w > bv) {
      bv = w;
      best = i;
    }
  }
  if (best < 0) return null;
  let off = 0;
  if (best > 2 && best < prof.length - 3) {
    const a = Math.abs(grad(best - 1)), b = Math.abs(grad(best)), c = Math.abs(grad(best + 1));
    const den = a - 2 * b + c;
    if (den < 0) off = Math.max(-0.6, Math.min(0.6, (0.5 * (a - c)) / den));
  }
  const d = (best + off - N - 2) * step;
  return { p: [p[0] + n[0] * d, p[1] + n[1] * d], g: grad(best) };
}

export interface FitLine {
  /** two points spanning the supported part of the line */
  a: Vec2;
  b: Vec2;
  /** inlier edge points, in order from a to b */
  pts: Vec2[];
  /** scatter of single edge points about the line, px */
  rms: number;
  inliers: number;
  /** dominant gradient sign along the normal (left of a->b) */
  polarity: number;
}

/** Least-squares line through points with iterative outlier rejection. */
export function fitLine(pts: Vec2[], keep = 2.5): { c: Vec2; d: Vec2; rms: number; ok: Vec2[] } {
  let ok = pts;
  let c: Vec2 = [0, 0], d: Vec2 = [1, 0], rms = 0;
  for (let it = 0; it < 8; it++) {
    const n = ok.length;
    c = [ok.reduce((s, p) => s + p[0], 0) / n, ok.reduce((s, p) => s + p[1], 0) / n];
    let xx = 0, xy = 0, yy = 0;
    for (const p of ok) {
      const x = p[0] - c[0], y = p[1] - c[1];
      xx += x * x;
      xy += x * y;
      yy += y * y;
    }
    const th = 0.5 * Math.atan2(2 * xy, xx - yy);
    d = [Math.cos(th), Math.sin(th)];
    const r = (p: Vec2) => Math.abs(-(p[0] - c[0]) * d[1] + (p[1] - c[1]) * d[0]);
    const res = pts.map(r).sort((a, b) => a - b);
    const mad = res[Math.floor(res.length * 0.5)] * 1.4826;
    const lim = Math.max(0.35, keep * mad);
    const next = pts.filter((p) => r(p) <= lim);
    rms = Math.sqrt(next.reduce((s, p) => s + r(p) ** 2, 0) / Math.max(1, next.length));
    if (next.length < 3 || next.length === ok.length) break;
    ok = next;
  }
  return { c, d, rms, ok };
}

/**
 * Snap a hand-drawn segment to a straight edge near it.
 *
 * Averaging the gradient along the whole stroke cancels texture and leaves real
 * edges. Among those, closeness to the finger counts for more than contrast:
 * the sheet's own border or a shadow is often stronger than the edge meant.
 */
export function snapLine(img: Gray, a: Vec2, b: Vec2, reach: number, polarity = 0): FitLine | null {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (L < 8) return null;
  const n: Vec2 = [-(b[1] - a[1]) / L, (b[0] - a[0]) / L];
  const N = Math.max(8, Math.min(90, Math.round(L / 3)));
  const collect = (A: Vec2, B: Vec2, r: number, pol: number) => {
    const hits: Vec2[] = [];
    for (let i = 0; i < N; i++) {
      const t = (i + 0.5) / N;
      const h = edgeAlong(img, [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t], n, r, pol);
      if (h) hits.push(h.p);
    }
    return hits;
  };
  // search offset and tilt together: a finger is rarely parallel to the edge
  const tilt = Math.min(reach * 0.8, 6);
  const step = 0.5, S = Math.ceil(reach / step);
  let best = { score: 0, s: 0, k: 0, pol: 1 };
  const m = Math.min(N, 40);
  for (let k = -tilt; k <= tilt + 1e-6; k += 1) {
    const prof = new Float64Array(2 * S + 5);
    for (let j = 0; j < prof.length; j++) {
      const o = (j - S - 2) * step;
      for (let i = 0; i < m; i++) {
        const t = (i + 0.5) / m, d = o + k * (2 * t - 1);
        prof[j] += sample(img, a[0] + (b[0] - a[0]) * t + n[0] * d, a[1] + (b[1] - a[1]) * t + n[1] * d) / m;
      }
    }
    for (let j = 2; j < prof.length - 2; j++) {
      const g = (prof[j + 2] + prof[j + 1] - prof[j - 1] - prof[j - 2]) / (6 * step);
      const s = (j - S - 2) * step, e = Math.hypot(s, k * 0.6) / (reach * 0.42);
      const v = Math.abs(g);
      if (v < 1.2 || (polarity && Math.sign(g) !== polarity)) continue;
      const score = (v / (v + 7)) * Math.exp(-0.5 * e * e);
      if (score > best.score) best = { score, s, k, pol: Math.sign(g) };
    }
  }
  if (!best.score) return null;
  const A: Vec2 = [a[0] + n[0] * (best.s - best.k), a[1] + n[1] * (best.s - best.k)];
  const B: Vec2 = [b[0] + n[0] * (best.s + best.k), b[1] + n[1] * (best.s + best.k)];
  const hits = collect(A, B, Math.min(4, reach), best.pol);
  if (hits.length < N * 0.4) return null;
  let f = ransacLine(hits, 1);
  if (!f) return null;
  // second pass, tight around the first estimate
  const proj = (p: Vec2, c: Vec2, d: Vec2): Vec2 => {
    const t = (p[0] - c[0]) * d[0] + (p[1] - c[1]) * d[1];
    return [c[0] + d[0] * t, c[1] + d[1] * t];
  };
  const tight = collect(proj(A, f.c, f.d), proj(B, f.c, f.d), Math.min(reach, 2.5), best.pol);
  if (tight.length >= 6) f = fitLine(tight);
  if (f.ok.length < Math.max(5, N * 0.3)) return null;
  return {
    a: proj(A, f.c, f.d), b: proj(B, f.c, f.d),
    pts: f.ok, rms: f.rms, inliers: f.ok.length / N, polarity: best.pol,
  };
}

function ransacLine(pts: Vec2[], tol: number) {
  if (pts.length < 4) return null;
  let best: Vec2[] = [];
  const n = pts.length;
  for (let k = 0; k < 60; k++) {
    const i = (k * 7919) % n, j = (i + 1 + ((k * 104729) % (n - 1))) % n;
    const dx = pts[j][0] - pts[i][0], dy = pts[j][1] - pts[i][1], L = Math.hypot(dx, dy);
    if (L < 4) continue;
    const inl = pts.filter((p) => Math.abs((p[0] - pts[i][0]) * dy - (p[1] - pts[i][1]) * dx) / L < tol);
    if (inl.length > best.length) best = inl;
  }
  return best.length >= 4 ? fitLine(best) : null;
}

/** Reduce a run of edge points to `m` averaged ones, so each carries comparable weight. */
export function decimate(pts: Vec2[], m: number): Vec2[] {
  if (pts.length <= m) return pts;
  return Array.from({ length: m }, (_, i) => {
    const s = pts.slice(Math.floor((i * pts.length) / m), Math.floor(((i + 1) * pts.length) / m));
    return [s.reduce((q, p) => q + p[0], 0) / s.length, s.reduce((q, p) => q + p[1], 0) / s.length];
  });
}
