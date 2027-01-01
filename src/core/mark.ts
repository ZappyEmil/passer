/** Turns rough finger strokes into sub-pixel observations with an honest spread. */
import { centre, hitZ, project, type Intrinsics, type Pose } from "./camera";
import { decimate, edgeAlong, sample, snapLine, type Gray } from "./image";
import { add, cross, dot, norm, scale, sub, unit, type Vec2, type Vec3 } from "./linalg";
import type { Feature, Geometry, Obs, Project } from "./model";
import { geometryOf, intrinsicsOf, poseOf, solve, type Solution } from "./solve";

const LINE_SAMPLES = 10;
const RING_SAMPLES = 16;

/**
 * An edge in a photo is never exactly the edge of the object: chamfers, shadow
 * lines and sharpening halos move it. We never claim better than this, in px
 * at 2000 px image width, however clean the fit looks.
 */
const EDGE_FLOOR = 0.35;
/** variance of everything that smooths a rim before we see it: lens, sensor, JPEG and our own averaging, px² */
const BLUR2 = 1.7;
const TAP_SIGMA = 2.2;
const SNAP_SIGMA = 0.9;

const unitPx = (img: { w: number; h: number }) => Math.max(img.w, img.h) / 2000;

export function markEdge(img: Gray, a: Vec2, b: Vec2, reach: number): { obs: Obs; snapped: boolean; inliers: number; a: Vec2; b: Vec2 } {
  const u = unitPx(img);
  const f = snapLine(img, a, b, reach);
  if (!f) {
    // nothing convincing to snap to: keep the stroke, but say it is only a stroke
    const pts = Array.from({ length: LINE_SAMPLES }, (_, i): Vec2 => {
      const t = (i + 0.5) / LINE_SAMPLES;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    });
    return { obs: { pts, sigma: TAP_SIGMA * u * Math.sqrt(LINE_SAMPLES) }, snapped: false, inliers: 0, a, b };
  }
  const pts = decimate(f.pts, LINE_SAMPLES);
  const spread = Math.hypot(EDGE_FLOOR * u, f.rms / Math.sqrt(Math.max(1, f.pts.length / 4)));
  return { obs: { pts, sigma: spread * Math.sqrt(pts.length) }, snapped: true, inliers: f.inliers, a: f.a, b: f.b };
}

/** Corner snap: the point where all nearby gradients agree an edge passes through. */
export function markPoint(img: Gray, p: Vec2): { obs: Obs; snapped: boolean } {
  const u = unitPx(img);
  const win = Math.max(4, Math.round(5 * u));
  let c = p, ok = false;
  for (let it = 0; it < 12; it++) {
    let a = 0, b = 0, d = 0, e = 0, f = 0;
    for (let y = -win; y <= win; y++)
      for (let x = -win; x <= win; x++) {
        const X = c[0] + x, Y = c[1] + y;
        const gx = (sample(img, X + 1, Y) - sample(img, X - 1, Y)) / 2;
        const gy = (sample(img, X, Y + 1) - sample(img, X, Y - 1)) / 2;
        const w = Math.exp(-(x * x + y * y) / (win * win));
        a += w * gx * gx;
        b += w * gx * gy;
        d += w * gy * gy;
        e += w * (gx * gx * X + gx * gy * Y);
        f += w * (gx * gy * X + gy * gy * Y);
      }
    const tr = a + d, det = a * d - b * b;
    const small = tr / 2 - Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
    ok = small > 60 * win && small / (tr - small) > 0.08;
    if (!ok) break;
    const n: Vec2 = [(d * e - b * f) / det, (a * f - b * e) / det];
    const mv = Math.hypot(n[0] - c[0], n[1] - c[1]);
    c = n;
    if (Math.hypot(c[0] - p[0], c[1] - p[1]) > win * 1.5) {
      ok = false;
      break;
    }
    if (mv < 0.01) break;
  }
  return ok ? { obs: { pts: [c], sigma: SNAP_SIGMA * u }, snapped: true } : { obs: { pts: [p], sigma: TAP_SIGMA * u }, snapped: false };
}

/** Round hole on the sheet's surface. `rim` is any point on its edge. */
export function markHole(img: Gray, K: Intrinsics, q: Pose, c: Vec2, rim: Vec2): { obs: Obs; snapped: boolean } | null {
  const u = unitPx(img);
  const C = hitZ(K, q, c), E = hitZ(K, q, rim);
  if (!C || !E) return null;
  let cx = C[0], cy = C[1], r = Math.hypot(E[0] - cx, E[1] - cy);
  if (r < 0.3) return null;
  const at = (a: number, k: number): Vec2 => project(K, q, [cx + Math.cos(a) * r * k, cy + Math.sin(a) * r * k, 0]);
  const N = 48;
  const gather = (reach: number, pol: number) => {
    const out: { p: Vec2; g: number }[] = [];
    for (let i = 0; i < N; i++) {
      const a = (i / N) * 2 * Math.PI;
      const p = at(a, 1), o = at(a, 1.05);
      const L = Math.hypot(o[0] - p[0], o[1] - p[1]) || 1;
      const px = Math.hypot(...(sub([...at(a, 1), 0], [...at(a, 0), 0]) as [number, number, number]));
      const h = edgeAlong(img, p, [(o[0] - p[0]) / L, (o[1] - p[1]) / L], Math.max(2, px * reach), pol, 1);
      if (!h) continue;
      // blur pulls the steepest point of a curved edge towards the centre of the curve
      const k = BLUR2 / (2 * px);
      out.push({ p: [h.p[0] + ((o[0] - p[0]) / L) * k, h.p[1] + ((o[1] - p[1]) / L) * k], g: h.g });
    }
    return out;
  };
  const first = gather(0.45, 0);
  const pol = Math.sign(first.reduce((s, h) => s + h.g, 0)) || 1;
  let pts: Vec2[] = [], rms = 0;
  for (const reach of [0.45, 0.3, 0.18, 0.12]) {
    const P = gather(reach, pol).map((h) => ({ px: h.p, w: hitZ(K, q, h.p)! })).filter((h) => h.w);
    if (P.length < N * 0.45) return null;
    let use = P;
    for (let it = 0; it < 5; it++) {
      // algebraic circle fit, then drop points that disagree
      let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sxz = 0, syz = 0, sz = 0;
      for (const { w } of use) {
        const x = w[0] - cx, y = w[1] - cy, z = x * x + y * y;
        sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; sxz += x * z; syz += y * z; sz += z;
      }
      const n = use.length;
      const a = sxx - (sx * sx) / n, b = sxy - (sx * sy) / n, d = syy - (sy * sy) / n;
      const e = (sxz - (sx * sz) / n) / 2, f = (syz - (sy * sz) / n) / 2;
      const det = a * d - b * b;
      if (Math.abs(det) < 1e-9) return null;
      const ux = (d * e - b * f) / det, uy = (a * f - b * e) / det;
      cx += ux;
      cy += uy;
      const rs = use.map(({ w }) => Math.hypot(w[0] - cx, w[1] - cy));
      r = rs.reduce((s, v) => s + v, 0) / n;
      const res = P.map(({ w }) => Math.abs(Math.hypot(w[0] - cx, w[1] - cy) - r));
      const mad = [...res].sort((p, q) => p - q)[res.length >> 1] * 1.4826;
      use = P.filter((_, i) => res[i] <= Math.max(2.2 * mad, r * 0.015));
      if (use.length < N * 0.35) return null;
    }
    pts = use.map((h) => h.px);
    const px = Math.hypot(at(0, 1)[0] - at(0, 0)[0], at(0, 1)[1] - at(0, 0)[1]) / r;
    rms = px * Math.sqrt(use.reduce((s, { w }) => s + (Math.hypot(w[0] - cx, w[1] - cy) - r) ** 2, 0) / use.length);
  }
  const d = decimate(pts, RING_SAMPLES);
  const spread = Math.hypot(EDGE_FLOOR * u, rms / Math.sqrt(pts.length / 4));
  // averaging neighbouring rim points pulls them inwards a hair; use real ones instead
  const step = pts.length / d.length;
  return {
    obs: { pts: d.map((_, i) => pts[Math.floor(i * step)]), sigma: Math.max(spread * Math.sqrt(d.length) * 0.7, rms) },
    snapped: true,
  };
}

/** Image segments where a solved line-like feature should appear. */
export function silhouettes(K: Intrinsics, q: Pose, g: Geometry, inset = 0.04): [Vec2, Vec2][] {
  if (g.kind !== "pole" && g.kind !== "edge") return [];
  const eye = centre(q), L = g.span[1] - g.span[0];
  const end = (t: number, k: number): Vec2 => {
    const c = add(g.p, scale(g.d, t));
    if (g.kind === "edge") return project(K, q, c);
    const v = sub(eye, c), D = norm(cross(v, g.d)), a = Math.asin(Math.min(1, g.r / D));
    const side = unit(cross(g.d, v)), to = unit(sub(v, scale(g.d, dot(v, g.d))));
    return project(K, q, add(c, add(scale(side, k * g.r * Math.cos(a)), scale(to, g.r * Math.sin(a)))));
  };
  const t0 = g.span[0] + L * inset, t1 = g.span[1] - L * inset;
  return (g.kind === "pole" ? [1, -1] : [1]).map((k) => [end(t0, k), end(t1, k)]);
}

/**
 * Once a feature is known from a couple of photos, look for it in the others.
 * Returns the photos it was newly found in.
 */
export function spread(s: Solution, ft: Feature, images: Map<string, Gray>): Record<string, Obs> {
  const g = geometryOf(s, ft);
  const out: Record<string, Obs> = {};
  if (!g || (g.kind !== "pole" && g.kind !== "edge" && g.kind !== "hole")) return out;
  const K = intrinsicsOf(s.params);
  for (const c of s.cams) {
    if (ft.obs[c.id]) continue;
    const img = images.get(c.id), q = poseOf(s, c.id);
    if (!img || !q) continue;
    const inside = (p: Vec2) => p[0] > 4 && p[1] > 4 && p[0] < img.w - 5 && p[1] < img.h - 5;
    const reach = 7 * unitPx(img);
    if (g.kind === "hole") {
      const a = project(K, q, g.p), b = project(K, q, [g.p[0] + g.r, g.p[1], g.p[2]]);
      if (!inside(a) || !inside(b) || Math.hypot(a[0] - b[0], a[1] - b[1]) < 3) continue;
      const m = markHole(img, K, q, a, b);
      if (m) out[c.id] = { ...m.obs, auto: true };
      continue;
    }
    const segs = silhouettes(K, q, g).map(([a, b]) => clip(a, b, img));
    if (segs.some((x) => !x)) continue;
    const fits = segs.map((x) => markEdge(img, x![0], x![1], reach));
    if (fits.some((f) => !f.snapped || f.inliers < 0.55)) continue;
    out[c.id] = {
      pts: fits[0].obs.pts, ...(fits[1] ? { pts2: fits[1].obs.pts } : {}),
      sigma: Math.max(...fits.map((f) => f.obs.sigma)), auto: true,
    };
  }
  return out;
}

/** Trim a segment to the image; null when less than a third is visible. */
function clip(a: Vec2, b: Vec2, img: Gray): [Vec2, Vec2] | null {
  let t0 = 0, t1 = 1;
  const d: Vec2 = [b[0] - a[0], b[1] - a[1]], m = 6;
  for (const [p, q] of [[-d[0], a[0] - m], [d[0], img.w - m - a[0]], [-d[1], a[1] - m], [d[1], img.h - m - a[1]]]) {
    if (p === 0) {
      if (q < 0) return null;
      continue;
    }
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
  }
  return t1 - t0 > 0.33 ? [[a[0] + d[0] * t0, a[1] + d[1] * t0], [a[0] + d[0] * t1, a[1] + d[1] * t1]] : null;
}

/** Distance, in sigmas, between what a photo shows and what the joint solution says. */
export function disagreement(s: Solution, ft: Feature, photo: string): number {
  const g = geometryOf(s, ft), q = poseOf(s, photo), o = ft.obs[photo];
  if (!g || !q || !o) return 0;
  const K = intrinsicsOf(s.params);
  const perSample = o.sigma / Math.sqrt(o.pts.length);
  if (g.kind === "point") {
    const e = project(K, q, g.p);
    return Math.hypot(e[0] - o.pts[0][0], e[1] - o.pts[0][1]) / o.sigma;
  }
  if (g.kind === "pole" || g.kind === "edge") {
    const ls = silhouettes(K, q, g, 0);
    const d = (pts: Vec2[], [a, b]: [Vec2, Vec2]) => {
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      return pts.reduce((t, p) => t + Math.abs((p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])) / L, 0) / pts.length;
    };
    if (g.kind === "edge") return d(o.pts, ls[0]) / perSample;
    return Math.min(
      Math.max(d(o.pts, ls[0]), d(o.pts2!, ls[1])),
      Math.max(d(o.pts, ls[1]), d(o.pts2!, ls[0])),
    ) / perSample;
  }
  return 0;
}

/** Solve, look for every feature in the remaining photos, solve again, drop automatic finds that do not agree. */
export function solveAndSpread(pr: Project, images: Map<string, Gray>): { project: Project; result: ReturnType<typeof solve> } {
  let cur: Project = {
    ...pr,
    features: pr.features.map((f) => ({ ...f, obs: Object.fromEntries(Object.entries(f.obs).filter(([, o]) => !o.auto)) })),
  };
  let r = solve(cur);
  if ("error" in r) return { project: cur, result: r };
  const s0 = r;
  let grew = false;
  const features = cur.features.map((f) => {
    const more = spread(s0, f, images);
    if (Object.keys(more).length) grew = true;
    return { ...f, obs: { ...f.obs, ...more } };
  });
  if (!grew) return { project: cur, result: r };
  cur = { ...cur, features };
  for (let it = 0; it < 3; it++) {
    r = solve(cur);
    if ("error" in r) return { project: cur, result: r };
    const s = r;
    let dropped = false;
    cur = {
      ...cur,
      features: cur.features.map((f) => {
        const bad = Object.entries(f.obs).filter(([id, o]) => o.auto && disagreement(s, f, id) > 4)
          .sort((a, b) => disagreement(s, f, b[0]) - disagreement(s, f, a[0]))[0];
        if (!bad) return f;
        dropped = true;
        const { [bad[0]]: _, ...obs } = f.obs;
        return { ...f, obs };
      }),
    };
    if (!dropped) break;
  }
  return { project: cur, result: r };
}

export type { Vec3 };
