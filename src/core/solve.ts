/**
 * Joint least squares over cameras, lens, print scale and every marked feature.
 * One covariance matrix comes out, so each number's interval already contains
 * the lens, the sheet, the picking and how they correlate.
 */
import { centre, hitZ, normalise, poseFromParams, project, ray, toCam, type Intrinsics, type Pose } from "./camera";
import { faceSeed, localOf, nearest, outline, worldOf } from "./face";
import {
  add, applyH, cholesky, cholSolve, cross, dot, homography, invertSPD, norm, rotToVec, scale, sub, unit,
  type Mat3, type Vec2, type Vec3,
} from "./linalg";
import type { Dimension, Feature, Geometry, Obs, Photo, Project, Side } from "./model";
import { markerCorners, rectCorners, scalePrior } from "./target";

/** How far a "flush" feature may really sit from the sheet plane, mm, 1 sigma. */
export const FLUSH_SIGMA = 0.5;
/** How far a detail may sit above or below the face it is on, mm, and how far it may be turned, hundredths of a radian. */
const ON_Z = 0.6, ON_TURN = 0.5;
/** An edge that looks sharp still has a small chamfer; a rounded one hides where it ends. mm, 1 sigma. */
const EDGE_MM = { sharp: 0.15, soft: 0.5 };
/**
 * From the height of a front edge to the thickness of the thing. Paper never
 * lies dead flat, so the sheet rides a little above the table, and the edge a
 * camera sees sits below the front by the height of its chamfer. Both make a
 * thing look thinner than it is. mm to add, and how sure that is.
 */
const UNDER = { sharp: { add: 0.4, sigma: 0.22 }, soft: { add: 0.75, sigma: 0.45 } };
const under = (ft: Feature) => UNDER[ft.soft ? "soft" : "sharp"];

interface Block {
  idx: number[];
  f: (p: Float64Array) => number[];
  /** use a Huber loss */
  robust?: boolean;
  tag?: string;
}

export interface Slot {
  off: number;
  n: number;
  /** local frame of line-like features */
  base?: { p: Vec3; d: Vec3; u: Vec3; v: Vec3; span: [number, number] };
}

export interface Solution {
  params: Float64Array;
  cov: Float64Array;
  info: Float64Array;
  n: number;
  /** photos that could be placed, in order; offset of their pose parameters */
  cams: { id: string; off: number; corners: number; rms: number }[];
  slots: Map<string, Slot>;
  failed: Map<string, string>;
  sigmaCorner: number;
  rms: number;
  lost: { id: string; why: string }[];
  /** per feature: how much its photos contradict each other. 1 is normal; intervals are widened by it. */
  tension: Map<string, number>;
  imageWidth: number;
}

const O_F = 0, O_CX = 1, O_CY = 2, O_K1 = 3, O_K2 = 4, O_SX = 5, O_SY = 6, N_CAL = 7;

export const intrinsicsOf = (p: ArrayLike<number>): Intrinsics => ({
  f: p[O_F], cx: p[O_CX], cy: p[O_CY], k1: p[O_K1], k2: p[O_K2],
});

const STEP_CAL = [0.05, 0.05, 0.05, 1e-5, 1e-5, 1e-6, 1e-6];

function sheetPoints(ph: Photo): { w: Vec2; p: Vec2 }[] {
  return ph.markers.flatMap((m) => {
    const c = markerCorners(m.id);
    return c ? c.map((w, i) => ({ w, p: m.corners[i] })) : [];
  });
}

/** Share of the image width a phone's focal length spans, when the file does not say. */
const TYPICAL_F = 0.78;

/**
 * A blank page or card can lie either way, and four taps do not say which.
 * Perspective does: with a sane focal length only one of the two layouts is a
 * real rectangle. Corners are stored clockwise from the one tapped first, the
 * same one in every photo; "up" is whatever is up in the first photo.
 */
function rectPoints(photos: Photo[], kind: Exclude<Project["target"], "sheet">): Map<string, { w: Vec2; p: Vec2 }[]> {
  const set = photos.filter((p) => p.rect?.length === 4);
  if (!set.length) return new Map();
  const first = set[0].rect!, mid = [0, 1].map((i) => first.reduce((s, q) => s + q[i], 0) / 4);
  const ang = first.map((q) => Math.atan2(q[1] - mid[1], q[0] - mid[0]));
  const k0 = ang.indexOf(Math.min(...ang));
  const upright = rectCorners(kind), sideways = upright.map(([x, y]): Vec2 => [Math.sign(x) * Math.abs(y), Math.sign(y) * Math.abs(x)]);
  const pair = (ph: Photo, c: Vec2[]) => c.map((w, i) => ({ w, p: ph.rect![(i + k0) % 4] }));
  const bend = (c: Vec2[]) => set.reduce((sum, ph) => {
    const q = pair(ph, c), L = Math.max(ph.w, ph.h), f = ph.f35 && ph.f35 > 8 ? (ph.f35 / 36) * L : TYPICAL_F * L;
    const H = homography(q.map((a) => a.w), q.map((a) => a.p));
    const col = (i: number): Vec3 => [(H[i] - (ph.w / 2) * H[6 + i]) / f, (H[3 + i] - (ph.h / 2) * H[6 + i]) / f, H[6 + i]];
    const a = col(0), b = col(1);
    return sum + Math.log(norm(a) / norm(b)) ** 2 + (dot(a, b) / (norm(a) * norm(b))) ** 2;
  }, 0);
  const c = bend(sideways) < bend(upright) ? sideways : upright;
  return new Map(set.map((ph) => [ph.id, pair(ph, c)]));
}

/** Drop markers that disagree with the flat sheet (misreads, curled corners). */
function consistent(pts: { w: Vec2; p: Vec2 }[], width: number): { w: Vec2; p: Vec2 }[] {
  if (pts.length <= 4) return pts;
  const groups = Array.from({ length: pts.length / 4 }, (_, i) => pts.slice(i * 4, i * 4 + 4));
  const tol = Math.max(3, width * 0.006);
  let best: typeof groups = [];
  for (const g of groups) {
    const H = homography(g.map((q) => q.w), g.map((q) => q.p));
    // one marker extrapolates badly, so be lenient in proportion to distance
    const c = g[0].w;
    const ok = groups.filter((h) => h.every((q) => {
      const e = applyH(H, q.w);
      const far = Math.hypot(q.w[0] - c[0], q.w[1] - c[1]) / 30;
      return Math.hypot(e[0] - q.p[0], e[1] - q.p[1]) < tol * (1 + far);
    }));
    if (ok.length > best.length) best = ok;
  }
  const flat = best.flat();
  if (best.length < 2) return flat;
  const H = homography(flat.map((q) => q.w), flat.map((q) => q.p));
  return groups.filter((h) => h.every((q) => {
    const e = applyH(H, q.w);
    return Math.hypot(e[0] - q.p[0], e[1] - q.p[1]) < tol;
  })).flat();
}

function poseFromH(H: Mat3, K: Intrinsics): Pose {
  const col = (i: number): Vec3 => [
    (H[i] - K.cx * H[6 + i]) / K.f, (H[3 + i] - K.cy * H[6 + i]) / K.f, H[6 + i],
  ];
  let h1 = col(0), h2 = col(1), h3 = col(2);
  let s = 2 / (norm(h1) + norm(h2));
  if (h3[2] * s < 0) s = -s;
  h1 = scale(h1, s);
  h2 = scale(h2, s);
  h3 = scale(h3, s);
  const a = unit(add(unit(h1), unit(h2))), b = unit(sub(unit(h1), unit(h2)));
  const r1 = unit(add(a, b)), r2 = unit(sub(a, b)), r3 = cross(r1, r2);
  return { R: [r1[0], r2[0], r3[0], r1[1], r2[1], r3[1], r1[2], r2[2], r3[2]], t: h3 };
}

function focalFromH(Hs: Mat3[], cx: number, cy: number): number | null {
  let num = 0, den = 0;
  for (const H of Hs) {
    const s = 1 / Math.hypot(H[0], H[3], H[1], H[4]);
    const a = (H[0] - cx * H[6]) * s, b = (H[3] - cy * H[6]) * s, c = H[6] * s;
    const d = (H[1] - cx * H[7]) * s, e = (H[4] - cy * H[7]) * s, g = H[7] * s;
    // (ad+be) w + cg = 0  and  (a2+b2-d2-e2) w + c2-g2 = 0, w = 1/f2
    for (const [p, q] of [[a * d + b * e, c * g], [a * a + b * b - d * d - e * e, c * c - g * g]]) {
      num -= p * q;
      den += p * p;
    }
  }
  const w = num / den;
  return w > 0 ? 1 / Math.sqrt(w) : null;
}

// ---- optimiser -------------------------------------------------------------

const HUBER = 2.5;

function accumulate(blocks: Block[], p: Float64Array, step: Float64Array, A: Float64Array | null, g: Float64Array | null) {
  const n = p.length;
  let cost = 0;
  for (const b of blocks) {
    const r = b.f(p);
    let s = 0;
    for (const v of r) s += v * v;
    let w = 1;
    if (b.robust) {
      const e = Math.sqrt(s / r.length);
      if (e > HUBER) {
        w = HUBER / e;
        s = r.length * (2 * HUBER * e - HUBER * HUBER);
      }
    }
    cost += s;
    if (!A || !g) continue;
    const J: number[][] = b.idx.map((i) => {
      const o = p[i], h = step[i];
      p[i] = o + h;
      const a = b.f(p);
      p[i] = o - h;
      const c = b.f(p);
      p[i] = o;
      return a.map((v, k) => (v - c[k]) / (2 * h));
    });
    for (let i = 0; i < b.idx.length; i++) {
      const ii = b.idx[i];
      let gi = 0;
      for (let k = 0; k < r.length; k++) gi += J[i][k] * r[k];
      g[ii] += w * gi;
      for (let j = 0; j <= i; j++) {
        let a = 0;
        for (let k = 0; k < r.length; k++) a += J[i][k] * J[j][k];
        A[ii * n + b.idx[j]] += w * a;
        if (i !== j) A[b.idx[j] * n + ii] += w * a;
      }
    }
  }
  return cost;
}

function levenberg(blocks: Block[], p: Float64Array, step: Float64Array, maxIt = 40): number {
  const n = p.length;
  let lam = 1e-3;
  let cost = accumulate(blocks, p, step, null, null);
  for (let it = 0; it < maxIt; it++) {
    const A = new Float64Array(n * n), g = new Float64Array(n);
    accumulate(blocks, p, step, A, g);
    let done = false, moved = false;
    for (let t = 0; t < 8; t++) {
      const sc = new Float64Array(n);
      for (let i = 0; i < n; i++) sc[i] = 1 / Math.sqrt(Math.max(A[i * n + i], 1e-30));
      const M = new Float64Array(n * n), rhs = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) M[i * n + j] = A[i * n + j] * sc[i] * sc[j];
        M[i * n + i] = 1 + lam;
        rhs[i] = -g[i] * sc[i];
      }
      if (!cholesky(M, n)) {
        lam *= 10;
        continue;
      }
      const d = cholSolve(M, n, rhs);
      const q = Float64Array.from(p, (v, i) => v + d[i] * sc[i]);
      const c = accumulate(blocks, q, step, null, null);
      if (Number.isFinite(c) && c < cost) {
        done = cost - c < 1e-7 * (1 + cost);
        p.set(q);
        cost = c;
        lam = Math.max(1e-9, lam / 8);
        moved = true;
        break;
      }
      lam *= 6;
    }
    if (!moved || done) break;
  }
  return cost;
}

// ---- cameras ---------------------------------------------------------------

interface Cam { ph: Photo; pts: { w: Vec2; p: Vec2 }[]; off: number }

function priors(p: Project, cams: Cam[], f0: number, exif: boolean): Block[] {
  const { w, h } = cams[0].ph;
  const W = Math.max(w, h);
  const s = scalePrior(p.target, p.check);
  const one = (i: number, m: number, sg: number): Block => ({ idx: [i], f: (q) => [(q[i] - m) / sg] });
  return [
    // log-prior on focal length: EXIF is a rounded nominal value; without it we only know "a phone"
    { idx: [O_F], f: (q) => [Math.log(Math.max(q[O_F], 1) / f0) / (exif ? 0.04 : 0.3)] },
    one(O_CX, w / 2 - 0.5, W * 0.012), one(O_CY, h / 2 - 0.5, W * 0.012),
    one(O_K1, 0, 0.06), one(O_K2, 0, 0.06),
    ...(s.s[0] ? [one(O_SX, s.m[0], s.s[0])] : []),
    ...(s.s[1] ? [one(O_SY, s.m[1], s.s[1])] : []),
    ...(s.tie ? [{ idx: [O_SX, O_SY], f: (q: Float64Array) => [(q[O_SX] - q[O_SY]) / s.tie!] }] : []),
  ];
}

/**
 * Lit rims, chamfers and sharpening move the outline of a round thing the same
 * way in every photo, so more photos do not average it out. Each pole and hole
 * carries its own unknown outward shift with this prior, px at 2000 px width.
 * A direct reading pins it down; nothing else does.
 */
const RIM_SIGMA = 0.15;

const cornerBlocks = (c: Cam, sigma: number): Block[] => {
  const idx = [...Array(N_CAL).keys(), ...Array.from({ length: 6 }, (_, i) => c.off + i)];
  return c.pts.map((q) => ({
    idx, robust: true, tag: c.ph.id,
    f: (p) => {
      const e = project(intrinsicsOf(p), poseFromParams(p, c.off), [q.w[0] * p[O_SX], q.w[1] * p[O_SY], 0]);
      return [(e[0] - q.p[0]) / sigma, (e[1] - q.p[1]) / sigma];
    },
  }));
};

// ---- features --------------------------------------------------------------

const perp = (d: Vec3): [Vec3, Vec3] => {
  const a: Vec3 = Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const u = unit(cross(d, a));
  return [u, cross(d, u)];
};

export function lineAt(p: ArrayLike<number>, s: Slot): { p: Vec3; d: Vec3 } {
  const b = s.base!;
  return {
    p: add(b.p, add(scale(b.u, p[s.off]), scale(b.v, p[s.off + 1]))),
    // parameters 2,3 tilt the direction; scaled so that one unit is 1 mm at 100 mm
    d: unit(add(b.d, add(scale(b.u, p[s.off + 2] / 100), scale(b.v, p[s.off + 3] / 100)))),
  };
}

/** Signed distance from a viewing ray to a line, and the scale px per mm there. */
function rayLine(K: Intrinsics, q: Pose, px: Vec2, L: { p: Vec3; d: Vec3 }) {
  const r = ray(K, q, px);
  const n = cross(L.d, r.d), m = norm(n) || 1e-9;
  const w = sub(L.p, r.o);
  const dist = dot(w, n) / m;
  const depth = Math.max(1, Math.abs(dot(cross(w, L.d), n)) / (m * m));
  return { dist, k: K.f / depth };
}

function planeOf(K: Intrinsics, q: Pose, pts: Vec2[]): Vec3 {
  const a = ray(K, q, pts[0]).d, b = ray(K, q, pts[pts.length - 1]).d;
  return unit(cross(a, b));
}

/** Widest-baseline pair of planes meeting in a line. */
function meet(planes: { n: Vec3; o: Vec3 }[]): { p: Vec3; d: Vec3; sin: number } | null {
  let best: { p: Vec3; d: Vec3; sin: number } | null = null;
  for (let i = 0; i < planes.length; i++)
    for (let j = i + 1; j < planes.length; j++) {
      const c = cross(planes[i].n, planes[j].n), s = norm(c);
      if (best && s <= best.sin) continue;
      const d1 = dot(planes[i].n, planes[i].o), d2 = dot(planes[j].n, planes[j].o);
      const p = scale(add(scale(cross(planes[j].n, c), d1), scale(cross(c, planes[i].n), d2)), 1 / (s * s || 1));
      best = { p, d: scale(c, 1 / (s || 1)), sin: s };
    }
  return best;
}

interface Seen { ph: string; K: Intrinsics; q: Pose; o: Obs; off: number }

/** `host` is the face this one sits on, as first estimated. */
function seed(ft: Feature, seen: Seen[], host: { z: number } | null): { v: number[]; base?: Slot["base"] } | string {
  const flush = ft.flush || !!host || ft.kind === "hole" || ft.kind === "block", z0 = host?.z ?? 0;
  if (!seen.length) return "Not marked in any photo yet.";
  if (ft.kind === "face") return faceSeed(seen, flush ? z0 : null);
  if (ft.kind === "point") {
    if (flush) {
      const h = hitZ(seen[0].K, seen[0].q, seen[0].o.pts[0], z0);
      return h ? { v: [...h] } : "The mark does not land on the sheet's surface.";
    }
    if (seen.length < 2) return "Mark the same spot in one more photo.";
    // least-squares point closest to all rays
    const A = new Float64Array(9), b = new Float64Array(3);
    for (const s of seen) {
      const r = ray(s.K, s.q, s.o.pts[0]);
      for (let i = 0; i < 3; i++)
        for (let j = 0; j < 3; j++) {
          const m = (i === j ? 1 : 0) - r.d[i] * r.d[j];
          A[i * 3 + j] += m;
          b[i] += m * r.o[j];
        }
    }
    if (!cholesky(A, 3)) return "The photos are too alike. Take one from further to the side.";
    return { v: [...cholSolve(A, 3, b)] };
  }
  if (ft.kind === "hole") {
    const P = seen[0].o.pts.map((p) => hitZ(seen[0].K, seen[0].q, p, z0)).filter((p): p is Vec3 => !!p);
    if (P.length < 3) return "The mark does not land on the sheet's surface.";
    const c: Vec2 = [P.reduce((s, p) => s + p[0], 0) / P.length, P.reduce((s, p) => s + p[1], 0) / P.length];
    return { v: [c[0], c[1], P.reduce((s, p) => s + Math.hypot(p[0] - c[0], p[1] - c[1]), 0) / P.length, z0, 0] };
  }
  if (ft.kind === "block") {
    // people outline the face they see, which stands `depth` off the surface
    const P = seen[0].o.pts.map((p) => hitZ(seen[0].K, seen[0].q, p, ft.depth ?? 20));
    if (P.length < 2 || P.some((p) => !p)) return "The mark does not land on the sheet's surface.";
    return { v: [P[0]![0], P[0]![1], P[1]![0], P[1]![1], ft.depth ?? 20] };
  }
  // lines: edge or pole
  let p: Vec3, d: Vec3, r = 0;
  if (ft.kind === "edge" && flush) {
    const a = hitZ(seen[0].K, seen[0].q, seen[0].o.pts[0]);
    const b = hitZ(seen[0].K, seen[0].q, seen[0].o.pts[seen[0].o.pts.length - 1]);
    if (!a || !b) return "The mark does not land on the sheet's surface.";
    p = a;
    d = unit(sub(b, a));
  } else {
    if (seen.length < 2) return ft.kind === "pole" ? "Trace the pole in one more photo." : "Trace the same edge in one more photo.";
    const planes = seen.map((s) => {
      const n = planeOf(s.K, s.q, s.o.pts);
      if (!s.o.pts2) return { n, o: centre(s.q) };
      let m = planeOf(s.K, s.q, s.o.pts2);
      if (dot(n, m) < 0) m = scale(m, -1);
      return { n: unit(add(n, m)), o: centre(s.q) };
    });
    const L = meet(planes);
    if (!L || L.sin < 0.035) return "The photos are too alike. Take one from further to the side.";
    ({ p, d } = L);
  }
  if (Math.abs(d[1]) > 0.5 ? d[1] < 0 : d[0] < 0) d = scale(d, -1);
  // centre the base point on what was actually seen
  const ts: number[] = [];
  for (const s of seen)
    for (const q of [...s.o.pts, ...(s.o.pts2 ?? [])]) {
      const R = ray(s.K, s.q, q);
      const w = sub(R.o, p), c = dot(R.d, d), den = 1 - c * c;
      if (den > 1e-4) ts.push((dot(w, d) - c * dot(w, R.d)) / den);
    }
  ts.sort((a, b) => a - b);
  const lo = ts[0] ?? -20, hi = ts[ts.length - 1] ?? 20, mid = (lo + hi) / 2;
  p = add(p, scale(d, mid));
  const [u, v] = perp(d);
  const base = { p, d, u, v, span: [lo - mid, hi - mid] as [number, number] };
  if (ft.kind === "pole") {
    const rs = seen.flatMap((s) => [s.o.pts, s.o.pts2 ?? []].flatMap((l) =>
      l.map((q) => Math.abs(rayLine(s.K, s.q, q, { p, d }).dist))));
    r = rs.reduce((a, b) => a + b, 0) / rs.length;
    return { v: [0, 0, 0, 0, r, 0], base };
  }
  return { v: [0, 0, 0, 0], base };
}

/** Residual blocks tying one feature to one photo. Also used to predict the value of a photo not yet taken. */
function obsBlocks(ft: Feature, slot: Slot, o: Obs, off: number, cal: number[], px: number): Block[] {
  const own = Array.from({ length: slot.n }, (_, i) => slot.off + i);
  const idx = [...cal, ...Array.from({ length: 6 }, (_, i) => off + i), ...own];
  const sg = o.sigma;
  switch (ft.kind) {
    case "point":
      return [{
        idx, robust: true, f: (p) => {
          const e = project(intrinsicsOf(p), poseFromParams(p, off), [p[own[0]], p[own[1]], p[own[2]]]);
          return [(e[0] - o.pts[0][0]) / sg, (e[1] - o.pts[0][1]) / sg];
        },
      }];
    case "edge":
      return [{
        idx, robust: true, f: (p) => {
          const K = intrinsicsOf(p), q = poseFromParams(p, off), L = lineAt(p, slot);
          return o.pts.map((x) => {
            const r = rayLine(K, q, x, L);
            return (r.dist * r.k) / sg;
          });
        },
      }];
    case "pole": {
      // which side of the axis each silhouette is on is fixed by the seed
      const sign = (p: Float64Array, l: Vec2[]) =>
        Math.sign(rayLine(intrinsicsOf(p), poseFromParams(p, off), l[l.length >> 1], lineAt(p, slot)).dist) || 1;
      let s1 = 0;
      const side = (l: Vec2[], k: 1 | -1): Block => ({
        idx, robust: true, f: (p) => {
          if (!s1) s1 = sign(p, o.pts);
          const K = intrinsicsOf(p), q = poseFromParams(p, off), L = lineAt(p, slot);
          return l.map((x) => {
            const r = rayLine(K, q, x, L);
            return ((r.dist * s1 * k - p[own[4]]) * r.k - p[own[5]] * px) / sg;
          });
        },
      });
      return [side(o.pts, 1), side(o.pts2 ?? [], -1)].filter((_, i) => i === 0 || o.pts2);
    }
    case "hole":
      return [{
        idx, robust: true, f: (p) => {
          const K = intrinsicsOf(p), q = poseFromParams(p, off);
          return o.pts.map((x) => {
            const h = hitZ(K, q, x, p[own[3]]);
            if (!h) return 50;
            const dx = h[0] - p[own[0]], dy = h[1] - p[own[1]], m = Math.hypot(dx, dy) || 1e-9;
            const e = project(K, q, [p[own[0]] + (dx / m) * p[own[2]], p[own[1]] + (dy / m) * p[own[2]], p[own[3]]]);
            return (Math.hypot(e[0] - x[0], e[1] - x[1]) * Math.sign(m - p[own[2]]) - p[own[4]] * px) / sg;
          });
        },
      }];
    case "face":
      // one block per side, so that a side lost in shadow does not drag the others along
      return (o.lines ?? []).map((l) => ({
        idx, robust: true, f: (p: Float64Array) => {
          const K = intrinsicsOf(p), q = poseFromParams(p, off), g = faceAt(p, slot), e0 = p[own[7]];
          // what is seen is the outline shifted outward by e0, in the plane of the face
          const seen = { w: g.w + 2 * e0, h: g.h + 2 * e0, r: Math.max(0, p[own[6]] + e0) };
          return l.pts.map((x) => {
            const h = hitZ(K, q, x, g.p[2]);
            if (!h) return 50;
            const n = nearest(seen, localOf(g, h)), e = project(K, q, worldOf(g, n.at));
            return (Math.hypot(e[0] - x[0], e[1] - x[1]) * Math.sign(n.d)) / l.sigma;
          });
        },
      }));
    case "block":
      return [{
        idx, robust: true, f: (p) => {
          const K = intrinsicsOf(p), q = poseFromParams(p, off);
          return [0, 1].flatMap((i) => {
            const e = project(K, q, [p[own[i * 2]], p[own[i * 2 + 1]], p[own[4]]]);
            return [(e[0] - o.pts[i][0]) / sg, (e[1] - o.pts[i][1]) / sg];
          });
        },
      }];
  }
}

const CAL = [...Array(N_CAL).keys()];

export function solve(pr: Project): Solution | { error: string; lost: { id: string; why: string }[] } {
  const lost: { id: string; why: string }[] = [];
  const cams: Cam[] = [];
  const rects = pr.target === "sheet" ? null : rectPoints(pr.photos, pr.target);
  for (const ph of pr.photos) {
    const all = rects ? rects.get(ph.id) ?? [] : sheetPoints(ph);
    const pts = pr.target === "sheet" ? consistent(all, ph.w) : all;
    if (pr.target === "sheet" ? pts.length < 12 : pts.length < 4) {
      lost.push({
        id: ph.id,
        why: pr.target !== "sheet" ? "Tap the four corners of the reference."
          : all.length ? "Only a small part of the sheet is readable. Get closer or retake it sharper."
          : "No reference sheet found. Check that the whole sheet is in frame and in focus.",
      });
      continue;
    }
    cams.push({ ph, pts, off: 0 });
  }
  // With nothing placed, the reason is the whole story, so lead with it.
  if (!cams.length) return { error: lost[0]?.why ?? "No photos yet.", lost };
  const { w, h } = cams[0].ph;
  const W = Math.max(w, h);
  const exif = cams.map((c) => c.ph.f35).find((f) => f && f > 8);
  const fPrior = exif ? (exif / 36) * W : TYPICAL_F * W;
  const Hs = cams.map((c) => homography(c.pts.map((q) => q.w), c.pts.map((q) => q.p)));
  const fH = focalFromH(Hs, w / 2, h / 2);
  const starts = [fPrior, ...(fH && fH > 0.4 * W && fH < 4 * W ? [fH] : []), fPrior * 1.5];

  const nCam = N_CAL + 6 * cams.length;
  cams.forEach((c, i) => (c.off = N_CAL + 6 * i));
  const stepsFor = (n: number) => {
    const s = new Float64Array(n).fill(1e-3);
    STEP_CAL.forEach((v, i) => (s[i] = v));
    for (let i = 0; i < cams.length; i++) for (let j = 0; j < 3; j++) s[N_CAL + 6 * i + j] = 1e-6;
    return s;
  };
  const sp = scalePrior(pr.target, pr.check);
  const tapSigma = W * 0.0009;
  let sigma = pr.target === "sheet" ? W * 0.00035 : tapSigma;
  const build = (s: number) => [...priors(pr, cams, fPrior, !!exif), ...cams.flatMap((c) => cornerBlocks(c, s))];
  let best: { p: Float64Array; cost: number } | null = null;
  for (const f of starts) {
    const p = new Float64Array(nCam);
    p[O_F] = f;
    p[O_CX] = w / 2 - 0.5;
    p[O_CY] = h / 2 - 0.5;
    p[O_SX] = sp.m[0];
    p[O_SY] = sp.m[1];
    cams.forEach((c, i) => {
      const q = poseFromH(Hs[i], intrinsicsOf(p));
      const r = rotToVec(q.R);
      p.set([...r, ...q.t], c.off);
    });
    const cost = levenberg(build(sigma), p, stepsFor(nCam), 30);
    if (!best || cost < best.cost) best = { p, cost };
  }
  const residuals = (p: Float64Array, c: Cam) => c.pts.map((q) => {
    const e = project(intrinsicsOf(p), poseFromParams(p, c.off), [q.w[0] * p[O_SX], q.w[1] * p[O_SY], 0]);
    return Math.hypot(e[0] - q.p[0], e[1] - q.p[1]);
  });
  if (pr.target === "sheet") {
    // Let the photos themselves say how noisy the corners are, then allow for a sheet that is not perfectly flat.
    const r = cams.flatMap((c) => residuals(best!.p, c)).sort((a, b) => a - b);
    sigma = Math.max(W * 0.00004, (r[r.length >> 1] / 1.1774) * 1.3);
    levenberg(build(sigma), best!.p, stepsFor(nCam), 30);
  }

  // ---- add features on top of the placed cameras
  const K = intrinsicsOf(best!.p);
  const failed = new Map<string, string>();
  const slots = new Map<string, Slot>();
  const vals: number[] = [];
  const fb: Block[] = [];
  const evidence = new Map<string, { blocks: Block[]; dof: number }>();
  // a face comes before what sits on it
  for (const ft of [...pr.features].sort((a, b) => +!!a.on - +!!b.on)) {
    const host = ft.on ? slots.get(ft.on) : undefined;
    if (ft.on && !host && pr.features.some((f) => f.id === ft.on)) {
      failed.set(ft.id, "What it sits on is not measured yet.");
      continue;
    }
    const seen: Seen[] = cams.filter((c) => ft.obs[c.ph.id]).map((c) => ({
      ph: c.ph.id, K, q: poseFromParams(best!.p, c.off), o: ft.obs[c.ph.id], off: c.off,
    }));
    const s = seed(ft, seen, host ? { z: vals[host.off - nCam + 5] } : null);
    if (typeof s === "string") {
      failed.set(ft.id, s);
      continue;
    }
    const slot: Slot = { off: nCam + vals.length, n: s.v.length, base: s.base };
    slots.set(ft.id, slot);
    vals.push(...s.v);
    const mine = seen.flatMap((q) => obsBlocks(ft, slot, q.o, q.off, CAL, W / 2000));
    fb.push(...mine);
    // independent facts per photo: a line gives offset and tilt, a ring gives centre and size
    const per = { point: 2, edge: 2, pole: 4, hole: 3, block: 4, face: 8 }[ft.kind], free = { point: 3, edge: 4, pole: 5, hole: 3, block: 4, face: 6 }[ft.kind];
    evidence.set(ft.id, { blocks: mine, dof: seen.length * per - free });
    const o = slot.off;
    const zp = (i: number): Block => ({ idx: [i], f: (p) => [p[i] / FLUSH_SIGMA] });
    const link = (i: number, j: number, sg: number): Block => ({ idx: [i, j], f: (p) => [(p[i] - p[j]) / sg] });
    const level = (i: number) => (host ? link(i, host.off + 5, ON_Z) : zp(i));
    if (ft.kind === "hole") fb.push(level(o + 3));
    if (ft.kind === "face") {
      if (host || ft.flush) fb.push(level(o + 5));
      if (host) fb.push(link(o + 4, host.off + 4, ON_TURN));
      // rounding is a guess until the corners have been seen; keep it from running away
      fb.push({ idx: [o + 6], f: (p) => [(p[o + 6] - 2) / 8 + Math.min(0, p[o + 6]) * 4] });
      const px = K.f / toCam(seen[0].q, [s.v[0], s.v[1], s.v[5]])[2];
      const sg = Math.hypot((RIM_SIGMA * W) / 2000 / px, EDGE_MM[ft.soft ? "soft" : "sharp"]);
      fb.push({ idx: [o + 7], f: (p) => [p[o + 7] / sg] });
      const at = { w: 2, h: 3, z: 5 };
      for (const [k, rd] of Object.entries(ft.readings ?? {})) {
        const i = o + at[k as Side], u = k === "z" ? under(ft) : { add: 0, sigma: 0 }, sd = Math.hypot(rd.sigma, u.sigma);
        fb.push({ idx: [i], f: (p) => [(p[i] + u.add - rd.value) / sd] });
      }
    }
    if (ft.kind === "hole" || ft.kind === "pole") {
      const i = o + (ft.kind === "pole" ? 5 : 4);
      fb.push({ idx: [i], f: (p) => [p[i] / RIM_SIGMA] });
    }
    if (ft.kind === "block") fb.push({ idx: [o + 4], f: (p) => [(p[o + 4] - (ft.depth ?? 20)) / 1.5] });
    if (ft.kind === "point" && (ft.flush || host)) fb.push(level(o + 2));
    if (ft.kind === "edge" && ft.flush)
      for (const t of slot.base!.span)
        fb.push({
          idx: [o, o + 1, o + 2, o + 3],
          f: (p) => {
            const L = lineAt(p, slot);
            return [(L.p[2] + L.d[2] * t) / FLUSH_SIGMA];
          },
        });
    if (ft.reading && (ft.kind === "pole" || ft.kind === "hole")) {
      const i = o + (ft.kind === "pole" ? 4 : 2), rd = ft.reading;
      fb.push({ idx: [i], f: (p) => [(2 * p[i] - rd.value) / rd.sigma] });
    }
  }
  const n = nCam + vals.length;
  const p = new Float64Array(n);
  p.set(best!.p);
  p.set(vals, nCam);
  const step = stepsFor(n);
  for (const d of pr.dims) {
    const a = slots.get(d.a), b = slots.get(d.b);
    if (!d.reading || !a || !b) continue;
    const fa = pr.features.find((f) => f.id === d.a)!, f2 = pr.features.find((f) => f.id === d.b)!;
    const rd = d.reading;
    fb.push({
      idx: [...Array.from({ length: a.n }, (_, i) => a.off + i), ...Array.from({ length: b.n }, (_, i) => b.off + i)],
      f: (q) => [(distanceBetween(geometryAt(q, fa, a), geometryAt(q, f2, b)) - rd.value) / rd.sigma],
    });
  }
  const blocks = [...build(sigma), ...fb];
  levenberg(blocks, p, step, 40);
  const info = new Float64Array(n * n);
  accumulate(blocks, p, step, info, new Float64Array(n));
  const cov = invertSPD(info, n);
  if (!cov) return { error: "The photos do not pin the geometry down. Add one from a different angle.", lost };
  const tension = new Map<string, number>();
  for (const [id, e] of evidence) {
    const chi = e.blocks.reduce((t, b) => t + b.f(p).reduce((u, v) => u + v * v, 0), 0);
    tension.set(id, e.dof > 0 ? Math.max(1, Math.sqrt(chi / e.dof)) : 1);
  }
  const rs = cams.map((c) => residuals(p, c));
  const rmsOf = (r: number[]) => Math.sqrt(r.reduce((s, v) => s + v * v, 0) / Math.max(1, r.length));
  return {
    params: p, cov, info, n, slots, failed, lost, tension, sigmaCorner: sigma, rms: rmsOf(rs.flat()), imageWidth: W,
    cams: cams.map((c, i) => ({ id: c.ph.id, off: c.off, corners: c.pts.length, rms: rmsOf(rs[i]) })),
  };
}

// ---- reading the result ----------------------------------------------------

function faceAt(p: ArrayLike<number>, s: Slot): Extract<Geometry, { kind: "face" }> {
  const o = s.off;
  return { kind: "face", p: [p[o], p[o + 1], p[o + 5]], w: p[o + 2], h: p[o + 3], a: p[o + 4] / 100, r: Math.max(0, p[o + 6]) };
}

export function geometryAt(p: ArrayLike<number>, ft: Feature, s: Slot): Geometry {
  const o = s.off;
  switch (ft.kind) {
    case "pole": return { kind: "pole", ...lineAt(p, s), r: p[o + 4], span: s.base!.span };
    case "edge": return { kind: "edge", ...lineAt(p, s), span: s.base!.span };
    case "hole": return { kind: "hole", p: [p[o], p[o + 1], p[o + 3]], r: p[o + 2] };
    case "point": return { kind: "point", p: [p[o], p[o + 1], p[o + 2]] };
    case "face": return faceAt(p, s);
    case "block": return {
      kind: "block",
      min: [Math.min(p[o], p[o + 2]), Math.min(p[o + 1], p[o + 3]), 0],
      max: [Math.max(p[o], p[o + 2]), Math.max(p[o + 1], p[o + 3]), ft.depth ?? 20],
    };
  }
}

const anchor = (g: Geometry): Vec3 => (g.kind === "block" ? scale(add(g.min, g.max), 0.5) : g.p);

/** Point-to-point, or perpendicular distance when one or both are lines. */
export function distanceBetween(a: Geometry, b: Geometry): number {
  const line = (g: Geometry): g is Extract<Geometry, { d: Vec3 }> => g.kind === "pole" || g.kind === "edge";
  if (line(a) && line(b)) {
    // nearly parallel: average of midpoint-to-line both ways; otherwise shortest distance
    const c = cross(a.d, b.d), s = norm(c);
    if (s > 0.3) return Math.abs(dot(sub(b.p, a.p), c)) / s;
    return (norm(cross(sub(b.p, a.p), a.d)) + norm(cross(sub(a.p, b.p), b.d))) / 2;
  }
  if (line(a)) return norm(cross(sub(anchor(b), a.p), a.d));
  if (line(b)) return distanceBetween(b, a);
  return norm(sub(anchor(a), anchor(b)));
}

export interface Measured {
  value: number;
  /** one standard deviation */
  sigma: number;
  /** variance shares, summing to 1 */
  from: { sheet: number; camera: number; picking: number };
}

/** Value of any function of the parameters, with its uncertainty propagated through the full covariance. */
export function measure(s: Solution, fn: (p: Float64Array) => number, widen = 1): Measured {
  const p = Float64Array.from(s.params);
  const value = fn(p);
  const g = gradient(s, p, fn);
  const cg = new Float64Array(s.n);
  for (let i = 0; i < s.n; i++) for (let j = 0; j < s.n; j++) cg[i] += s.cov[i * s.n + j] * g[j];
  const v = (c: Float64Array) => g.reduce((t, x, i) => t + x * c[i], 0);
  const total = Math.max(v(cg), 1e-12);
  const without = (idx: number[]) => {
    // variance left if these parameters were known exactly
    const k = idx.length, S = new Float64Array(k * k);
    idx.forEach((a, i) => idx.forEach((b, j) => (S[i * k + j] = s.cov[a * s.n + b])));
    const inv = invertSPD(S, k);
    if (!inv) return total;
    let r = 0;
    for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) r += cg[idx[i]] * inv[i * k + j] * cg[idx[j]];
    return Math.max(0, total - r);
  };
  const noScale = without([O_SX, O_SY]);
  const camIdx = [...CAL, ...s.cams.flatMap((c) => [0, 1, 2, 3, 4, 5].map((i) => c.off + i))];
  const noCam = Math.min(noScale, without(camIdx));
  return {
    value, sigma: Math.sqrt(total) * widen,
    from: { sheet: (total - noScale) / total, camera: (noScale - noCam) / total, picking: noCam / total },
  };
}

function gradient(s: Solution, p: Float64Array, fn: (p: Float64Array) => number): Float64Array {
  const g = new Float64Array(s.n);
  for (let i = 0; i < s.n; i++) {
    const h = i < N_CAL ? STEP_CAL[i] : 1e-4, o = p[i];
    p[i] = o + h;
    const a = fn(p);
    p[i] = o - h;
    g[i] = (a - fn(p)) / (2 * h);
    p[i] = o;
  }
  return g;
}

/** Standard deviation of `fn` if one more photo were taken from `pose`, seeing the sheet and the feature. */
export function sigmaWithExtraView(
  s: Solution, pr: Project, ft: Feature, pose: Pose, fn: (p: Float64Array) => number,
): number | null {
  const slot = s.slots.get(ft.id);
  const ph = pr.photos.find((q) => q.id === s.cams[0].id)!;
  if (!slot) return null;
  const N = s.n + 6;
  const p = new Float64Array(N);
  p.set(s.params);
  p.set([...rotToVec(pose.R), ...pose.t], s.n);
  const K = intrinsicsOf(p);
  const inFrame = (x: Vec2) => x[0] > 0 && x[1] > 0 && x[0] < ph.w && x[1] < ph.h;
  const corners = Array.from({ length: 20 }, (_, i) => markerCorners(i)!).flat()
    .map((w) => ({ w, p: project(K, pose, [w[0], w[1], 0]) }));
  if (pr.target === "sheet" && corners.filter((c) => inFrame(c.p)).length < 64) return null;
  const typical = Object.values(ft.obs)[0];
  if (!typical) return null;
  const g = geometryAt(p, ft, slot);
  const o: Obs = { sigma: typical.sigma, pts: [] };
  if (g.kind === "pole" || g.kind === "edge") {
    const eye = centre(pose);
    const at = (t: number, k: number): Vec2 => {
      const c = add(g.p, scale(g.d, t));
      if (g.kind === "edge") return project(K, pose, c);
      const v = sub(eye, c), side = unit(cross(g.d, v));
      // tangent point of the viewing ray on the cylinder
      const D = norm(cross(v, g.d)), a = Math.asin(Math.min(1, g.r / D));
      const to = unit(sub(v, scale(g.d, dot(v, g.d))));
      return project(K, pose, add(c, add(scale(side, k * g.r * Math.cos(a)), scale(to, g.r * Math.sin(a)))));
    };
    const ts = Array.from({ length: typical.pts.length }, (_, i) =>
      g.span[0] + ((i + 0.5) / typical.pts.length) * (g.span[1] - g.span[0]));
    o.pts = ts.map((t) => at(t, 1));
    if (g.kind === "pole") o.pts2 = ts.map((t) => at(t, -1));
  } else if (g.kind === "hole") {
    o.pts = Array.from({ length: typical.pts.length }, (_, i) => {
      const a = (i / typical.pts.length) * 2 * Math.PI;
      return project(K, pose, [g.p[0] + g.r * Math.cos(a), g.p[1] + g.r * Math.sin(a), g.p[2]]);
    });
  } else if (g.kind === "face") {
    const px = (v: Vec2) => project(K, pose, worldOf(g, v));
    o.pts = outline(g, 0).map(px);
    o.lines = o.pts.map((_, i) => {
      const a = o.pts[i], b = o.pts[(i + 1) % 4];
      return { sigma: typical.lines?.[i]?.sigma ?? typical.sigma, pts: Array.from({ length: 10 }, (_, k): Vec2 => [a[0] + ((b[0] - a[0]) * (k + 1.5)) / 12, a[1] + ((b[1] - a[1]) * (k + 1.5)) / 12]) };
    });
  } else if (g.kind === "point") o.pts = [project(K, pose, g.p)];
  else return null;
  if (![...o.pts, ...(o.pts2 ?? [])].every(inFrame)) return null;
  const info = new Float64Array(N * N);
  for (let i = 0; i < s.n; i++) for (let j = 0; j < s.n; j++) info[i * N + j] = s.info[i * s.n + j];
  const step = new Float64Array(N).fill(1e-3);
  STEP_CAL.forEach((v, i) => (step[i] = v));
  for (const q of [...s.cams.map((c) => c.off), s.n]) for (let j = 0; j < 3; j++) step[q + j] = 1e-6;
  const cam: Cam = { ph, off: s.n, pts: corners.filter((c) => inFrame(c.p)) };
  accumulate([...cornerBlocks(cam, s.sigmaCorner), ...obsBlocks(ft, slot, o, s.n, CAL, s.imageWidth / 2000)], p, step, info, new Float64Array(N));
  const cov = invertSPD(info, N);
  if (!cov) return null;
  const grad = gradient(s, Float64Array.from(s.params), fn);
  let v = 0;
  for (let i = 0; i < s.n; i++) for (let j = 0; j < s.n; j++) v += grad[i] * grad[j] * cov[i * N + j];
  return Math.sqrt(Math.max(v, 0));
}

export const poseOf = (s: Solution, photo: string): Pose | null => {
  const c = s.cams.find((q) => q.id === photo);
  return c ? poseFromParams(s.params, c.off) : null;
};
export const geometryOf = (s: Solution, ft: Feature): Geometry | null => {
  const k = s.slots.get(ft.id);
  return k ? geometryAt(s.params, ft, k) : null;
};
/** Everything about one feature that has a number: its own sizes, and where it sits on its face. */
export type SizeKey = "d" | Side | "r" | "left" | "right" | "top" | "bottom" | "x" | "y";
export const SIZE_NAMES: Record<SizeKey, string> = {
  d: "diameter", w: "width", h: "height", z: "thickness", r: "corner radius",
  left: "from the left", right: "from the right", top: "from the top", bottom: "from the bottom", x: "sideways from the middle", y: "up from the middle",
};

export function sizeKeys(ft: Feature): SizeKey[] {
  const place: SizeKey[] = ft.on ? ["left", "right", "top", "bottom"] : [];
  if (ft.kind === "pole" || ft.kind === "hole") return ["d", ...place];
  if (ft.kind === "face") return ["w", "h", ...(ft.on || ft.flush ? [] : (["z"] as const)), "r", ...place];
  return place;
}

/** What `sizeOf` adds to a thickness because of how things lie on a table, 1 sigma. */
export const restSigma = (ft: Feature): number => (ft.readings?.z ? 0 : under(ft).sigma);

/** One size as a function of the parameters. Null when it does not exist. */
export function sizeFn(s: Solution, pr: Project, ft: Feature, key: SizeKey): ((p: ArrayLike<number>) => number) | null {
  const k = s.slots.get(ft.id);
  if (!k) return null;
  if (key === "d") {
    const i = k.off + (ft.kind === "pole" ? 4 : 2);
    return ft.kind === "pole" || ft.kind === "hole" ? (p) => 2 * p[i] : null;
  }
  if (key === "w" || key === "h" || key === "z" || key === "r") {
    const i = k.off + { w: 2, h: 3, z: 5, r: 6 }[key];
    return ft.kind === "face" ? (p) => p[i] : null;
  }
  const hf = pr.features.find((f) => f.id === ft.on), hk = hf && s.slots.get(hf.id);
  if (!hk) return null;
  return (p) => {
    const H = faceAt(p, hk), g = geometryAt(p, ft, k), c = localOf(H, anchor(g));
    if (key === "x") return c[0];
    if (key === "y") return c[1];
    // to the near side of a rectangle, to the middle of anything round
    const e = g.kind === "face" ? [g.w / 2, g.h / 2] : [0, 0];
    return key === "left" ? H.w / 2 + c[0] - e[0] : key === "right" ? H.w / 2 - c[0] - e[0] : key === "top" ? H.h / 2 - c[1] - e[1] : H.h / 2 + c[1] - e[1];
  };
}

export const sizeOf = (s: Solution, ft: Feature, key?: SizeKey, pr?: Project): Measured | null => {
  const k = key ?? (ft.kind === "face" ? "w" : "d");
  const fn = sizeFn(s, pr ?? ({ features: [ft] } as unknown as Project), ft, k);
  if (!fn) return null;
  const m = measure(s, fn, s.tension.get(ft.id) ?? 1);
  if (k === "r") return { ...m, value: Math.max(0, m.value) };
  if (k !== "z") return m;
  // a caliper on the thing itself beats anything the photos can say about its thickness
  const u = under(ft), rd = ft.readings?.z;
  return rd ? { ...m, value: rd.value, sigma: rd.sigma } : { ...m, value: m.value + u.add, sigma: Math.hypot(m.sigma, u.sigma) };
};
export const dimensionOf = (s: Solution, pr: Project, d: Dimension): Measured | null => {
  const a = pr.features.find((f) => f.id === d.a), b = pr.features.find((f) => f.id === d.b);
  const ka = a && s.slots.get(a.id), kb = b && s.slots.get(b.id);
  return a && b && ka && kb ? measure(s, (p) => distanceBetween(geometryAt(p, a, ka), geometryAt(p, b, kb)),
    Math.max(s.tension.get(a.id) ?? 1, s.tension.get(b.id) ?? 1)) : null;
};
export { normalise };
