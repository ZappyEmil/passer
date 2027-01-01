import { mulMtV, mulMV, rodrigues, unit, sub, type Mat3, type Vec2, type Vec3 } from "./linalg";

/** Pinhole with two radial terms. Pixels; r normalised by focal length. */
export interface Intrinsics {
  f: number;
  cx: number;
  cy: number;
  k1: number;
  k2: number;
}

/** World to camera: Xc = R X + t. Camera looks along +z, y down. */
export interface Pose {
  R: Mat3;
  t: Vec3;
}

export const poseFromParams = (p: ArrayLike<number>, o: number): Pose => ({
  R: rodrigues(p, o),
  t: [p[o + 3], p[o + 4], p[o + 5]],
});

export const centre = (q: Pose): Vec3 => {
  const c = mulMtV(q.R, q.t);
  return [-c[0], -c[1], -c[2]];
};

export function toCam(q: Pose, X: Vec3): Vec3 {
  const v = mulMV(q.R, X);
  return [v[0] + q.t[0], v[1] + q.t[1], v[2] + q.t[2]];
}

export function distort(K: Intrinsics, x: number, y: number): Vec2 {
  const r2 = x * x + y * y;
  const d = 1 + r2 * (K.k1 + r2 * K.k2);
  return [K.cx + K.f * x * d, K.cy + K.f * y * d];
}

export function project(K: Intrinsics, q: Pose, X: Vec3): Vec2 {
  const c = toCam(q, X);
  const z = Math.max(c[2], 1e-6);
  return distort(K, c[0] / z, c[1] / z);
}

/** Pixel to normalised image coordinates with distortion removed. */
export function normalise(K: Intrinsics, p: Vec2): Vec2 {
  const xd = (p[0] - K.cx) / K.f, yd = (p[1] - K.cy) / K.f;
  let x = xd, y = yd;
  for (let i = 0; i < 8; i++) {
    const r2 = x * x + y * y;
    const d = 1 + r2 * (K.k1 + r2 * K.k2);
    x = xd / d;
    y = yd / d;
  }
  return [x, y];
}

/** World-space viewing ray through a pixel. */
export function ray(K: Intrinsics, q: Pose, p: Vec2): { o: Vec3; d: Vec3 } {
  const [x, y] = normalise(K, p);
  return { o: centre(q), d: unit(mulMtV(q.R, [x, y, 1])) };
}

export function hitZ(K: Intrinsics, q: Pose, p: Vec2, z = 0): Vec3 | null {
  const { o, d } = ray(K, q, p);
  const s = (z - o[2]) / d[2];
  return s > 0 && Number.isFinite(s) ? [o[0] + d[0] * s, o[1] + d[1] * s, z] : null;
}

/** Camera position and orientation looking at a point, image x horizontal-ish. */
export function lookAt(eye: Vec3, at: Vec3, up: Vec3 = [0, 1, 0]): Pose {
  const z = unit(sub(at, eye));
  const dn: Vec3 = [-up[0], -up[1], -up[2]];
  const k = dn[0] * z[0] + dn[1] * z[1] + dn[2] * z[2];
  const y = unit([dn[0] - k * z[0], dn[1] - k * z[1], dn[2] - k * z[2]]);
  const x: Vec3 = [y[1] * z[2] - y[2] * z[1], y[2] * z[0] - y[0] * z[2], y[0] * z[1] - y[1] * z[0]];
  const R: Mat3 = [...x, ...y, ...z];
  const c = mulMV(R, eye);
  return { R, t: [-c[0], -c[1], -c[2]] };
}
