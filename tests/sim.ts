/** Geometry-only simulator: draws a phone, a print and a scene, and adds realistic picking noise. */
import { centre, lookAt, project, type Intrinsics, type Pose } from "../src/core/camera";
import { add, cross, dot, norm, scale, sub, unit, type Vec2, type Vec3 } from "../src/core/linalg";
import type { Feature, Obs, Photo, Project } from "../src/core/model";
import { markerCorners, RULER_SIGMA, SHEET, UNCHECKED_SIGMA } from "../src/core/target";

export function rng(seed: number) {
  let s = seed >>> 0 || 1;
  const u = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const n = () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());
  return { u, n, r: (a: number, b: number) => a + (b - a) * u() };
}
export type Rng = ReturnType<typeof rng>;

export const W = 2000, H = 1500;

export interface SimOpts { photos?: number; checked?: boolean; exif?: boolean; spread?: number; corner?: number; pick?: number }

export function simulate(R: Rng, o: SimOpts = {}) {
  const { photos = 4, checked = true, exif = true, spread = 32, corner = 0.15, pick = 0.35 } = o;
  const K: Intrinsics = {
    f: W * R.r(0.68, 0.9), cx: W / 2 - 0.5 + R.n() * W * 0.006, cy: H / 2 - 0.5 + R.n() * W * 0.006,
    k1: R.n() * 0.03, k2: R.n() * 0.02,
  };
  const s: Vec2 = checked
    ? [1 + R.n() * 0.006, 1 + R.n() * 0.006]
    : [1 + R.n() * UNCHECKED_SIGMA, 0];
  if (!checked) s[1] = s[0] + R.n() * 0.003;
  const truth = {
    pole: { p: [R.r(105, 125), 0, R.r(45, 75)] as Vec3, d: unit([R.n() * 0.02, 1, R.n() * 0.02]), r: R.r(10, 30) },
    hole: { p: [R.r(-130, -100), R.r(-60, 60), R.n() * 0.5] as Vec3, r: R.r(2.5, 6) },
    hole2: { p: [R.r(-130, -100), R.r(70, 110), R.n() * 0.5] as Vec3, r: R.r(2.5, 6) },
    edge1: { p: [0, R.r(-170, -150), 30] as Vec3, d: unit([1, R.n() * 0.01, R.n() * 0.01]) },
    edge2: { p: [0, 0, 30] as Vec3, d: [1, 0, 0] as Vec3 },
    thick: R.r(12, 40),
    pt: [R.r(-60, 60), R.r(125, 150), R.r(20, 60)] as Vec3,
  };
  truth.edge2 = { p: sub(truth.edge1.p, [0, truth.thick, 0]), d: truth.edge1.d };
  const poses: Pose[] = [];
  const list: Photo[] = [];
  const obs: Record<string, Record<string, Obs>> = { pole: {}, hole: {}, hole2: {}, edge1: {}, edge2: {}, pt: {} };
  for (let i = 0; i < photos; i++) {
    const az = ((photos === 1 ? 0.3 : i / (photos - 1) - 0.5) * 2 * spread + R.n() * 4) * (Math.PI / 180);
    const el = (R.r(-14, 16) * Math.PI) / 180;
    const D = R.r(620, 800);
    const at: Vec3 = [R.r(-10, 20), R.r(-20, 5), 15];
    const eye: Vec3 = [at[0] + D * Math.sin(az) * Math.cos(el), at[1] + D * Math.sin(el), at[2] + D * Math.cos(az) * Math.cos(el)];
    const q = lookAt(eye, at, [R.n() * 0.05, 1, 0]);
    poses.push(q);
    const id = `p${i}`;
    const markers = [];
    for (let m = 0; m < 20; m++) {
      const c = markerCorners(m)!.map((w) => {
        const p = project(K, q, [w[0] * s[0], w[1] * s[1], 0]);
        return [p[0] + R.n() * corner, p[1] + R.n() * corner] as Vec2;
      });
      if (c.every((p) => p[0] > 2 && p[1] > 2 && p[0] < W - 2 && p[1] < H - 2))
        markers.push({ id: m, errors: 0, corners: c as [Vec2, Vec2, Vec2, Vec2] });
    }
    list.push({ id, name: id, w: W, h: H, markers, ...(exif ? { f35: Math.round((K.f / W) * 36) } : {}) });
    const M = 10, sg = pick * Math.sqrt(M);
    // a stroke has a shared offset (the eye, a shadow line) plus small scatter
    const line = (p: Vec3, d: Vec3, half: number, edge?: (c: Vec3) => Vec3) => {
      const a = R.n() * pick, b = R.n() * pick * 0.7;
      const raw = Array.from({ length: M }, (_, k) => {
        const t = ((k + 0.5) / M - 0.5) * 2;
        const c = add(p, scale(d, t * half));
        return { t, q: project(K, q, edge ? edge(c) : c) };
      });
      const dx = raw[M - 1].q[0] - raw[0].q[0], dy = raw[M - 1].q[1] - raw[0].q[1], L = Math.hypot(dx, dy);
      return raw.map(({ t, q }) => {
        const e = a + b * t + R.n() * 0.1;
        return [q[0] - (dy / L) * e, q[1] + (dx / L) * e] as Vec2;
      });
    };
    const e = centre(q);
    const sil = (k: number) => (c: Vec3): Vec3 => {
      const { d, r } = truth.pole;
      const v = sub(e, c), side = unit(cross(d, v)), dist = norm(cross(v, d)), a = Math.asin(r / dist);
      const to = unit(sub(v, scale(d, dot(v, d))));
      return add(c, add(scale(side, k * r * Math.cos(a)), scale(to, r * Math.sin(a))));
    };
    obs.pole[id] = { pts: line(truth.pole.p, truth.pole.d, 110, sil(1)), pts2: line(truth.pole.p, truth.pole.d, 110, sil(-1)), sigma: sg };
    obs.edge1[id] = { pts: line(truth.edge1.p, truth.edge1.d, 80), sigma: sg };
    obs.edge2[id] = { pts: line(truth.edge2.p, truth.edge2.d, 80), sigma: sg };
    for (const k of ["hole", "hole2"] as const) {
      const g = truth[k], n = 16;
      const dx = R.n() * pick * 0.7, dy = R.n() * pick * 0.7, dr = R.n() * pick * 0.7;
      obs[k][id] = {
        sigma: pick * Math.sqrt(n) * 0.7,
        pts: Array.from({ length: n }, (_, j) => {
          const a = (j / n) * 2 * Math.PI;
          const p = project(K, q, [g.p[0] + g.r * Math.cos(a), g.p[1] + g.r * Math.sin(a), g.p[2]]);
          return [p[0] + dx + dr * Math.cos(a) + R.n() * 0.1, p[1] + dy - dr * Math.sin(a) + R.n() * 0.1] as Vec2;
        }),
      };
    }
    const p = project(K, q, truth.pt);
    obs.pt[id] = { pts: [[p[0] + R.n() * 1.2, p[1] + R.n() * 1.2]], sigma: 1.2 };
  }
  const ft = (id: string, kind: Feature["kind"]): Feature => ({ id, kind, name: id, hue: 0, obs: obs[id] });
  const project_: Project = {
    name: "sim", target: "sheet", wall: true, photos: list, dims: [],
    features: [ft("pole", "pole"), ft("hole", "hole"), ft("hole2", "hole"), ft("edge1", "edge"), ft("edge2", "edge"), ft("pt", "point")],
    ...(checked ? { check: { x: SHEET.checkX * s[0] + R.n() * RULER_SIGMA, y: SHEET.checkY * s[1] + R.n() * RULER_SIGMA } } : {}),
  };
  return { project: project_, truth, K, poses, s };
}
