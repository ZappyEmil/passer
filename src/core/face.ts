/** Rounded rectangles parallel to the sheet: the front of a thing, and what sits on it. */
import { hitZ, type Intrinsics, type Pose } from "./camera";
import type { Vec2, Vec3 } from "./linalg";
import type { Geometry, Obs } from "./model";

export type Face = Extract<Geometry, { kind: "face" }>;

/** Site coordinates to the face's own: origin in its middle, x along its width, y along its height. */
export function localOf(g: Face, P: Vec3): Vec2 {
  const x = P[0] - g.p[0], y = P[1] - g.p[1], c = Math.cos(g.a), s = Math.sin(g.a);
  return [x * c + y * s, y * c - x * s];
}
export function worldOf(g: Face, v: Vec2): Vec3 {
  const c = Math.cos(g.a), s = Math.sin(g.a);
  return [g.p[0] + v[0] * c - v[1] * s, g.p[1] + v[0] * s + v[1] * c, g.p[2]];
}

/** Corners clockwise from the top left. With `n`, each rounded corner becomes n + 1 points. */
export function outline(g: { w: number; h: number; r: number }, n: number, grow = 0): Vec2[] {
  const a = g.w / 2 + grow, b = g.h / 2 + grow, r = Math.max(0, Math.min(g.r + grow, a, b));
  const C: [number, number, number][] = [[-a + r, b - r, 180], [a - r, b - r, 90], [a - r, -b + r, 0], [-a + r, -b + r, -90]];
  if (!n || r < 0.01) return [[-a, b], [a, b], [a, -b], [-a, -b]];
  return C.flatMap(([x, y, t0]) => Array.from({ length: n + 1 }, (_, i): Vec2 => {
    const t = ((t0 - (90 * i) / n) * Math.PI) / 180;
    return [x + r * Math.cos(t), y + r * Math.sin(t)];
  }));
}

/** Nearest point of the outline, and the distance to it: positive outside. */
export function nearest(g: { w: number; h: number; r: number }, v: Vec2): { at: Vec2; d: number } {
  const a = g.w / 2, b = g.h / 2, r = Math.max(0, Math.min(g.r, a, b));
  const sx = v[0] < 0 ? -1 : 1, sy = v[1] < 0 ? -1 : 1, x = Math.abs(v[0]), y = Math.abs(v[1]);
  const qx = x - a + r, qy = y - b + r;
  if (qx > 0 && qy > 0) {
    const m = Math.hypot(qx, qy) || 1e-9;
    return { at: [sx * (a - r + (qx / m) * r), sy * (b - r + (qy / m) * r)], d: m - r };
  }
  return qx > qy ? { at: [sx * a, v[1]], d: x - a } : { at: [v[0], sy * b], d: y - b };
}

/**
 * First guess: [cx, cy, w, h, turn x 100, z, rounding, outline shift].
 * From one photo a small near rectangle and a large far one look the same, so
 * the height comes from where the lines of sight from several photos cross.
 */
export function faceSeed(seen: { K: Intrinsics; q: Pose; o: Obs }[], level: number | null): { v: number[] } | string {
  const middle = (i: number, z: number): Vec2 | null => {
    const P = seen[i].o.pts.map((p) => hitZ(seen[i].K, seen[i].q, p, z));
    return P.every(Boolean) ? [0, 1].map((k) => P.reduce((s, p) => s + p![k], 0) / P.length) as Vec2 : null;
  };
  let z = level;
  if (z === null) {
    if (seen.length < 2) return "Tap the same four corners in one more photo.";
    const A = seen.map((_, i) => middle(i, 0)), B = seen.map((_, i) => middle(i, 1));
    if ([...A, ...B].some((p) => !p)) return "The mark does not land on the sheet's surface.";
    const n = seen.length, mean = (L: (Vec2 | null)[], k: number) => L.reduce((s, p) => s + p![k], 0) / n;
    let num = 0, den = 0;
    for (const k of [0, 1]) {
      const d = A.map((a, i) => B[i]![k] - a![k]), md = d.reduce((s, x) => s + x, 0) / n, ma = mean(A, k);
      A.forEach((a, i) => {
        num -= (a![k] - ma) * (d[i] - md);
        den += (d[i] - md) ** 2;
      });
    }
    if (den / n < 0.0016) return "The photos are too alike. Take one from further to the side.";
    z = num / den;
  }
  const P = seen[0].o.pts.map((p) => hitZ(seen[0].K, seen[0].q, p, z!));
  if (P.some((p) => !p)) return "The mark does not land on the sheet's surface.";
  const [a, b, c, d] = P as Vec3[];
  const wx = (b[0] - a[0] + c[0] - d[0]) / 2, wy = (b[1] - a[1] + c[1] - d[1]) / 2;
  const hx = (a[0] - d[0] + b[0] - c[0]) / 2, hy = (a[1] - d[1] + b[1] - c[1]) / 2;
  let t = Math.atan2(wy, wx), w = Math.hypot(wx, wy), h = Math.hypot(hx, hy);
  // width is whichever pair of sides runs closest to the sheet's own x axis
  for (; t > Math.PI / 4; t -= Math.PI / 2) [w, h] = [h, w];
  for (; t <= -Math.PI / 4; t += Math.PI / 2) [w, h] = [h, w];
  const m = middle(0, z)!;
  return { v: [m[0], m[1], w, h, t * 100, z, Math.min(w, h) * 0.05, 0] };
}
