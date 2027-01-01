/** Turns rough finger strokes into sub-pixel observations with an honest spread. */
import { centre, hitZ, project, toCam, type Intrinsics, type Pose } from "./camera";
import { decimate, edgeAlong, sample, snapLine, type Gray } from "./image";
import { add, cross, dot, norm, scale, sub, unit, type Vec2, type Vec3 } from "./linalg";
import { nearest, localOf, outline, worldOf, type Face } from "./face";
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

/** Round hole or button, `z` above the sheet's surface. `rim` is any point on its edge. */
export function markHole(img: Gray, K: Intrinsics, q: Pose, c: Vec2, rim: Vec2, z = 0): { obs: Obs; snapped: boolean } | null {
  const u = unitPx(img);
  const C = hitZ(K, q, c, z), E = hitZ(K, q, rim, z);
  if (!C || !E) return null;
  let cx = C[0], cy = C[1], r = Math.hypot(E[0] - cx, E[1] - cy);
  if (r < 0.3) return null;
  const at = (a: number, k: number): Vec2 => project(K, q, [cx + Math.cos(a) * r * k, cy + Math.sin(a) * r * k, z]);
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
    const P = gather(reach, pol).map((h) => ({ px: h.p, w: hitZ(K, q, h.p, z)! })).filter((h) => h.w);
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

/**
 * A rectangle from its four corners, clockwise. Each side snaps on its own,
 * away from the corners, which may be rounded. Where the corners then bend off
 * is looked for along the diagonal, and that gives the rounding.
 */
export function markFace(img: Gray, c: Vec2[], reach: number): { obs: Obs; snapped: number } | null {
  const u = unitPx(img);
  const fits = c.map((a, i) => {
    const b = c[(i + 1) % 4], at = (t: number): Vec2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    return markEdge(img, at(0.16), at(0.84), reach);
  });
  const meet = (i: number): Vec2 | null => {
    const p = fits[(i + 3) % 4], q = fits[i];
    const d: Vec2 = [p.b[0] - p.a[0], p.b[1] - p.a[1]], e: Vec2 = [q.b[0] - q.a[0], q.b[1] - q.a[1]], den = d[0] * e[1] - d[1] * e[0];
    if (Math.abs(den) < 0.2 * Math.hypot(...d) * Math.hypot(...e)) return null;
    const t = ((q.a[0] - p.a[0]) * e[1] - (q.a[1] - p.a[1]) * e[0]) / den;
    return [p.a[0] + d[0] * t, p.a[1] + d[1] * t];
  };
  const quad = c.map((_, i) => meet(i));
  if (quad.some((p) => !p)) return null;
  const Q = quad as Vec2[], mid: Vec2 = [0, 1].map((k) => Q.reduce((s, p) => s + p[k], 0) / 4) as Vec2;
  const lines = fits.map((f) => ({ pts: f.obs.pts, sigma: f.obs.sigma }));
  // which way the brightness steps going in, and by how much, on each side
  const step = fits.map((f) => {
    const m: Vec2 = [(f.a[0] + f.b[0]) / 2, (f.a[1] + f.b[1]) / 2], L = Math.hypot(f.b[0] - f.a[0], f.b[1] - f.a[1]) || 1;
    let n: Vec2 = [-(f.b[1] - f.a[1]) / L, (f.b[0] - f.a[0]) / L];
    if ((mid[0] - m[0]) * n[0] + (mid[1] - m[1]) * n[1] < 0) n = [-n[0], -n[1]];
    return f.snapped ? edgeAlong(img, m, n, 2.5, 0, 3)?.g ?? 0 : 0;
  });
  const tips: Vec2[] = [];
  Q.forEach((p, i) => {
    const g0 = step[(i + 3) % 4], g1 = step[i];
    if (g0 * g1 <= 0) return;
    const a = Q[(i + 3) % 4], b = Q[(i + 1) % 4];
    const la = Math.hypot(a[0] - p[0], a[1] - p[1]), lb = Math.hypot(b[0] - p[0], b[1] - p[1]);
    const d: Vec2 = [(a[0] - p[0]) / la + (b[0] - p[0]) / lb, (a[1] - p[1]) / la + (b[1] - p[1]) / lb], dl = Math.hypot(...d);
    const hit = firstEdge(img, p, [d[0] / dl, d[1] / dl], 3 * u, Math.min(la, lb) * 0.3, Math.sign(g0), Math.min(Math.abs(g0), Math.abs(g1)) * 0.5);
    if (hit) tips.push(hit);
  });
  if (tips.length >= 2) lines.push({ pts: tips, sigma: 0.8 * u * Math.sqrt(tips.length) });
  return { obs: { pts: Q, sigma: Math.max(...fits.map((f) => f.obs.sigma)), lines }, snapped: fits.filter((f) => f.snapped && f.inliers > 0.45).length };
}

/** First clear step of the right sign, walking from `back` px behind p to `ahead` px in front. */
function firstEdge(img: Gray, p: Vec2, n: Vec2, back: number, ahead: number, sign: number, min: number): Vec2 | null {
  const at = (t: number) => {
    let s = 0;
    for (const k of [-1, 0, 1]) s += sample(img, p[0] + n[0] * t - n[1] * k, p[1] + n[1] * t + n[0] * k) / 3;
    return s;
  };
  const g = (t: number) => ((at(t + 1) + at(t + 0.5) - at(t - 0.5) - at(t - 1)) / 3) * sign;
  for (let t = -back; t <= ahead; t += 0.5) {
    const b = g(t);
    if (b < min || g(t - 0.5) > b || g(t + 0.5) > b) continue;
    const a = g(t - 0.5), c = g(t + 0.5), den = a - 2 * b + c, off = den < 0 ? (0.25 * (a - c)) / den : 0;
    return [p[0] + n[0] * (t + off), p[1] + n[1] * (t + off)];
  }
  return null;
}

/** Where a face should appear in a photo, corners clockwise. */
export const facePixels = (K: Intrinsics, q: Pose, g: Face): Vec2[] => outline(g, 0).map((v) => project(K, q, worldOf(g, v)));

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
  if (!g || g.kind === "point" || g.kind === "block") return out;
  const K = intrinsicsOf(s.params);
  for (const cam of s.cams) {
    if (ft.obs[cam.id]) continue;
    const img = images.get(cam.id), q = poseOf(s, cam.id);
    if (!img || !q) continue;
    const inside = (p: Vec2) => p[0] > 4 && p[1] > 4 && p[0] < img.w - 5 && p[1] < img.h - 5;
    const reach = 7 * unitPx(img);
    if (g.kind === "hole") {
      const a = project(K, q, g.p), b = project(K, q, [g.p[0] + g.r, g.p[1], g.p[2]]);
      if (!inside(a) || !inside(b) || Math.hypot(a[0] - b[0], a[1] - b[1]) < 3) continue;
      const m = markHole(img, K, q, a, b, g.p[2]);
      if (m) out[cam.id] = { ...m.obs, auto: true };
      continue;
    }
    if (g.kind === "face") {
      const c = facePixels(K, q, g);
      if (!c.every(inside)) continue;
      const m = markFace(img, c, reach);
      // a corner that wandered means a side locked on to something else
      if (m && m.snapped >= 3 && m.obs.pts.every((p, i) => Math.hypot(p[0] - c[i][0], p[1] - c[i][1]) < reach * 1.5)) out[cam.id] = { ...m.obs, auto: true };
      continue;
    }
    const segs = silhouettes(K, q, g).map(([a, b]) => clip(a, b, img));
    if (segs.some((x) => !x)) continue;
    const fits = segs.map((x) => markEdge(img, x![0], x![1], reach));
    if (fits.some((f) => !f.snapped || f.inliers < 0.55)) continue;
    out[cam.id] = {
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
  if (g.kind === "face") {
    const off = (o.lines ?? []).map((l) => Math.sqrt(l.pts.reduce((t, x) => {
      const h = hitZ(K, q, x, g.p[2]);
      if (!h) return t + 1e4;
      return t + (nearest(g, localOf(g, h)).d * (K.f / toCam(q, g.p)[2])) ** 2;
    }, 0) / l.pts.length) / (l.sigma / Math.sqrt(l.pts.length)));
    return off.sort((a, b) => a - b)[Math.floor(off.length / 2)] ?? 0;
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
