/** Whether a part fits, and how sure we are. */
import { add, cross, scale, sub, unit } from "../core/linalg";
import type { Geometry, Project } from "../core/model";
import { geometryAt, geometryOf, measure, type Solution } from "../core/solve";
import { arena, fromMesh, K, type Manifold } from "./kernel";
import { mul4 } from "./mat4";
import type { Body, Part } from "./parts";
import { byId, frameM4, phi, within, Z95, type Mounting } from "./site";
import { PRINTER_SIGMA, type Spec } from "./spec";

export interface Check {
  key: string;
  label: string;
  /** probability that this one works out */
  p: number;
  /** the accepted window and the measured value with everything that blurs it */
  window?: { lo: number; hi: number; m: number; s: number; measured: number };
  detail: string;
}

/** Solids of the surroundings, grown by `grow` mm so that doubt counts as occupied space. */
function surroundings(pr: Project, s: Solution, grow: number, skip: string[]): { name: string; solid: Manifold }[] {
  const { Manifold: M } = K();
  const out: { name: string; solid: Manifold }[] = [];
  for (const f of pr.features) {
    const g = geometryOf(s, f);
    if (!g || skip.includes(f.id)) continue;
    if (g.kind === "block") {
      const a = sub(g.min, [grow, grow, 0]), b = add(g.max, [grow, grow, grow]);
      out.push({ name: f.name, solid: M.cube(sub(b, a) as [number, number, number]).translate(a) });
    } else if (g.kind === "pole") {
      const L = 800, z = g.d, a = unit(cross(z, Math.abs(z[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0])), b = cross(z, a);
      const o = sub(g.p, scale(z, L / 2));
      out.push({
        name: f.name,
        solid: M.cylinder(L, g.r + grow, g.r + grow, 64).transform([...a, 0, ...b, 0, ...z, 0, ...o, 1] as never),
      });
    }
  }
  return out;
}

export function checks(pr: Project, s: Solution, spec: Spec, mt: Mounting, part: Part): Check[] {
  const out: Check[] = [];
  for (const w of part.windows) {
    const isGrip = w.key !== "object";
    const m = w.m ?? (isGrip ? mt.size : null);
    const value = m?.value ?? spec.ring.diameter, sg = Math.hypot(m?.sigma ?? 0.15, PRINTER_SIGMA);
    const p = within(w.lo, w.hi, value, sg);
    out.push({
      key: w.key, label: w.label, p, window: { lo: w.lo, hi: w.hi, m: value, s: sg, measured: m?.sigma ?? 0.15 },
      detail: w.key.startsWith("open-") ? `Room for ${w.hi.toFixed(1)} mm of error either way. The position is known to ±${(Z95 * sg).toFixed(1)} mm.`
        : w.hi > value * 1.4 ? `Accepts ${w.lo.toFixed(1)} mm and up.` : `Accepts ${w.lo.toFixed(1)} to ${w.hi.toFixed(1)} mm.`,
    });
  }
  // the rest is about parts that stand out from a pole, a wall or an edge
  if (spec.kind !== "mount" && !["sleeve", "cap", "snap", "rail"].includes(spec.kind)) return out;
  const at = frameM4(mt.frame);
  // wall behind: how close does the part come to z = 0?
  const toWorld = (b: Body) => mul4(at, b.toMount);
  const wallMatters = pr.wall && spec.kind === "mount" && !["plate", "pad"].includes(spec.grip);
  const upright = spec.grip === "clip" && Math.abs(mt.frame.y[2]) > 0.5;
  if (wallMatters && !upright) {
    let near = Infinity;
    for (const b of part.bodies) {
      const t = toWorld(b);
      for (let i = 0; i < b.pos.length; i += 3)
        near = Math.min(near, t[2] * b.pos[i] + t[6] * b.pos[i + 1] + t[10] * b.pos[i + 2] + t[14]);
    }
    const f = byId(pr, spec.on[0]), k = f && s.slots.get(f.id);
    const sg = f && k ? Math.hypot(measure(s, (p) => {
      const g = geometryAt(p, f, k) as Extract<Geometry, { kind: "pole" }>;
      return add(g.p, scale(g.d, spec.along))[2];
    }).sigma, 0.3) : 1;
    const p = phi(near / sg);
    out.push({
      key: "wall", label: "Gap to the surface behind", p,
      detail: near > 0 ? `${near.toFixed(0)} mm of air, ±${(Z95 * sg).toFixed(1)} mm.` : `It would go ${(-near).toFixed(0)} mm into the surface.`,
    });
  }
  const hit = arena(() => {
    const env = surroundings(pr, s, 1, spec.on);
    if (!env.length) return [];
    const mine = K().Manifold.union(part.bodies.map((b) => fromMesh(b).transform(toWorld(b) as never)));
    return env.filter((e) => mine.intersect(e.solid).volume() > 1).map((e) => e.name);
  });
  for (const n of hit) out.push({ key: `hit-${n}`, label: `Clear of ${n}`, p: 0, detail: `It runs into ${n}. Move or turn it.` });
  const blocks = pr.features.filter((f) => f.kind === "block" && s.slots.has(f.id) && !hit.includes(f.name));
  for (const b of blocks) out.push({ key: `clear-${b.id}`, label: `Clear of ${b.name}`, p: 0.999, detail: "At least 1 mm of air all round." });
  return out;
}

/** Everything multiplied together, as if the checks were independent. */
export const fitProbability = (c: Check[]) => c.reduce((p, q) => p * q.p, 1);

/** Rough bending check of the arm for a slow, steady load. */
export function strength(spec: Spec, part: Part) {
  // PLA or PETG, solid walls, load along the layers; creep and bumps already knock this well below datasheet values
  const allow = 18;
  const stress = (spec.load * 9.81 * part.arm) / part.section;
  return { stress, factor: allow / stress, maxKg: (allow * part.section) / (9.81 * part.arm) };
}
