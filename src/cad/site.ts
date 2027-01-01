/** Where a part goes on the measured site, and which ways of holding on make sense. */
import { centre } from "../core/camera";
import { add, cross, dot, norm, scale, sub, unit, type Vec3 } from "../core/linalg";
import type { Feature, Geometry, Project } from "../core/model";
import { distanceBetween, geometryAt, geometryOf, measure, poseOf, sizeOf, type Measured, type Solution } from "../core/solve";
import type { M4 } from "./mat4";
import type { Frame, GripInput, GripKind, Spec } from "./spec";

export const Z95 = 1.96;

const erf = (x: number) => {
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return x >= 0 ? y : -y;
};
export const phi = (z: number) => 0.5 * (1 + erf(z / Math.SQRT2));
export const within = (lo: number, hi: number, m: number, s: number) => Math.max(0, phi((hi - m) / s) - phi((lo - m) / s));

/** What the grip lands on, in numbers. */
export interface Mounting {
  frame: Frame;
  input: GripInput;
  /** gripped size: diameter, thickness or hole spacing */
  size: Measured | null;
  /** movement limits for `along` */
  span: [number, number];
}

/** Ways to hold on to what has been measured, best first, each with the reason. */
export interface Option {
  grip: GripKind;
  on: string[];
  why: string;
  score: number;
}

export const byId = (pr: Project, id: string) => pr.features.find((f) => f.id === id);

export function options(pr: Project, s: Solution): Option[] {
  const out: Option[] = [];
  const ok = pr.features.filter((f) => s.slots.has(f.id));
  for (const f of ok.filter((q) => q.kind === "pole")) {
    const m = sizeOf(s, f)!, u = Z95 * m.sigma;
    const sure = u < 1.6;
    out.push({
      grip: "clamp", on: [f.id], score: sure ? 0.9 : 0.5,
      why: sure ? `${f.name} is known to ±${u.toFixed(1)} mm, close enough for a clamp.` : `±${u.toFixed(1)} mm is a lot for a clamp. Measure again or use the saddle.`,
    });
    out.push({ grip: "saddle", on: [f.id], score: sure ? 0.7 : 0.95, why: "The V-shape centres itself on almost any diameter." });
  }
  const holes = ok.filter((q) => q.kind === "hole" && !q.on);
  if (holes.length >= 2)
    out.push({ grip: "plate", on: holes.slice(0, 2).map((h) => h.id), score: 0.92, why: "Two holes are already there. Two screws stop it from turning." });
  else if (holes.length === 1)
    out.push({ grip: "plate", on: [holes[0].id], score: 0.45, why: "Only one hole. It can turn under load." });
  const edges = ok.filter((q) => q.kind === "edge").map((f) => ({ f, g: geometryOf(s, f) as Extract<Geometry, { kind: "edge" }> }));
  for (let i = 0; i < edges.length; i++)
    for (let j = i + 1; j < edges.length; j++) {
      const a = edges[i], b = edges[j];
      const d = distanceBetween(a.g, b.g);
      if (Math.abs(dot(a.g.d, b.g.d)) > 0.985 && d > 4 && d < 70)
        out.push({ grip: "clip", on: [a.f.id, b.f.id], score: 0.93, why: `Two parallel edges ${d.toFixed(0)} mm apart make a slab to grip.` });
    }
  if (pr.wall) out.push({ grip: "pad", on: [], score: 0.35, why: "The surface behind the sheet is flat, so tape will hold light things." });
  return out.sort((a, b) => b.score - a.score);
}

export function mounting(pr: Project, s: Solution, spec: Spec): Mounting | { error: string } {
  const fs = spec.on.map((id) => byId(pr, id)).filter((f): f is Feature => !!f && s.slots.has(f.id));
  const turned = (y: Vec3, deg: number): Frame["z"] => {
    const ref: Vec3 = Math.abs(y[2]) > 0.9 ? [0, -1, 0] : [0, 0, 1];
    const z0 = unit(sub(ref, scale(y, dot(ref, y)))), x0 = cross(y, z0);
    const a = (deg * Math.PI) / 180;
    return add(scale(z0, Math.cos(a)), scale(x0, Math.sin(a)));
  };
  if (spec.grip === "clamp" || spec.grip === "saddle") {
    const f = fs.find((q) => q.kind === "pole");
    if (!f) return { error: "Mark a pole first." };
    const g = geometryOf(s, f) as Extract<Geometry, { kind: "pole" }>, m = sizeOf(s, f)!;
    const y = g.d, z = turned(y, spec.turn), x = cross(y, z);
    return { frame: { o: add(g.p, scale(y, spec.along)), x, y, z }, input: { d: m.value, u: Z95 * m.sigma }, size: m, span: g.span };
  }
  if (spec.grip === "plate") {
    const hs = fs.filter((q) => q.kind === "hole");
    if (!hs.length) return { error: "Mark the holes first." };
    const P = hs.map((h) => geometryOf(s, h)!).map((g) => (g as Extract<Geometry, { kind: "hole" }>).p);
    const o: Vec3 = [P.reduce((t, p) => t + p[0], 0) / P.length, P.reduce((t, p) => t + p[1], 0) / P.length, 0];
    let size: Measured | null = null;
    if (hs.length > 1) {
      const [a, b] = hs.map((h) => ({ h, k: s.slots.get(h.id)! }));
      size = measure(s, (p) => distanceBetween(geometryAt(p, a.h, a.k), geometryAt(p, b.h, b.k)), Math.max(s.tension.get(a.h.id) ?? 1, s.tension.get(b.h.id) ?? 1));
    }
    return {
      frame: { o, x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] },
      input: { holes: P.map((p) => [p[0] - o[0], p[1] - o[1]]), u: size ? Z95 * size.sigma : 0.5 }, size, span: [0, 0],
    };
  }
  if (spec.grip === "clip") {
    const es = fs.filter((q) => q.kind === "edge");
    if (es.length < 2) return { error: "Mark the two edges first." };
    let [a, b] = es.map((f) => ({ f, k: s.slots.get(f.id)!, g: geometryOf(s, f) as Extract<Geometry, { kind: "edge" }> }));
    // "up" is away from the floor: for a sheet lying on top, that is +z; on a wall, +y
    const sep = sub(a.g.p, b.g.p);
    const upAxis: Vec3 = Math.abs(unit(sep)[2]) > 0.5 ? [0, 0, 1] : [0, 1, 0];
    if (dot(sep, upAxis) < 0) [a, b] = [b, a];
    let x = a.g.d;
    const raw = sub(a.g.p, b.g.p);
    const y = unit(sub(raw, scale(x, dot(raw, x))));
    let z = cross(x, y);
    // outward is away from the slab, and the sheet lies on the slab
    const eye = s.cams.map((c) => centre(poseOf(s, c.id)!)).reduce((t, e) => add(t, scale(e, 1 / s.cams.length)), [0, 0, 0] as Vec3);
    const inside = scale(a.g.p, -1);
    const side = norm(sub(inside, scale(x, dot(inside, x)))) > 15 ? -dot(inside, z) : dot(sub(eye, a.g.p), z);
    if (side < 0) {
      x = scale(x, -1);
      z = scale(z, -1);
    }
    const size = measure(s, (p) => distanceBetween(geometryAt(p, a.f, a.k), geometryAt(p, b.f, b.k)), Math.max(s.tension.get(a.f.id) ?? 1, s.tension.get(b.f.id) ?? 1));
    const flip = dot(x, a.g.d) < 0 ? -1 : 1;
    const span: [number, number] = [Math.max(a.g.span[0], -400), Math.min(a.g.span[1], 400)];
    return { frame: { o: add(a.g.p, scale(x, spec.along * flip)), x, y, z }, input: { t: size.value, u: Z95 * size.sigma }, size, span };
  }
  return { frame: { o: [spec.along, spec.up, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }, input: { u: 0.5 }, size: null, span: [-400, 400] };
}

export const frameM4 = (f: Frame): M4 => [...f.x, 0, ...f.y, 0, ...f.z, 0, ...f.o, 1];
