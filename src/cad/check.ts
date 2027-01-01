/** Check any STL against a brief: does it collide, and does that depend on which end of the interval is true? */
import { cross, scale, sub, unit, type Vec3 } from "../core/linalg";
import { outline } from "../core/face";
import type { Axes, Brief, BriefFeature, BriefThing } from "./brief";
import { arena, fromMesh, K, type Manifold, type MeshData } from "./kernel";

/** how deep a part may press into a surface it rests on, mm */
const REST = 0.05;

export interface Finding {
  feature: string;
  /** "clear": never touches. "maybe": touches only if reality is at the unlucky end. "collides": overlaps even at best. */
  verdict: "clear" | "maybe" | "collides";
  /** overlapping volume, mm^3, for the smallest, nominal and largest object the measurement allows */
  overlap: [number, number, number];
  /** smallest air gap at nominal size, mm, up to 20 */
  gap: number;
}

export interface Report {
  ok: boolean;
  watertight: boolean;
  size: Vec3;
  volume: number;
  pieces: number;
  findings: Finding[];
  advice: string[];
}

function solidOf(f: BriefFeature, grow: number): Manifold | null {
  const { Manifold: M } = K();
  const g = f.geometry as Record<string, Vec3 & number>;
  if (f.kind === "pole") {
    const d = unit(g.axisDirection), a = unit(cross(d, Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0])), b = cross(d, a);
    const r = Math.max(0.1, f.diameter!.value / 2 + grow), L = 1000;
    // inscribed polygon error at 256 sides is under 2 um for a 50 mm pole
    return M.cylinder(L, r, r, 256).transform([...a, 0, ...b, 0, ...d, 0, ...sub(g.axisPoint, scale(d, L / 2)), 1] as never);
  }
  if (f.kind === "block") {
    const a = sub(g.min, [grow, grow, 0]), b = sub(g.max, [-grow, -grow, -grow]);
    return M.cube(sub(b, a) as never).translate(a as never);
  }
  return null;
}

const into = (f: Axes) => [...f.x, 0, ...f.y, 0, ...f.z, 0, ...f.origin, 1] as never;

/** A thing at one end of its interval. Its front stays put, doubt about the thickness goes backwards. */
function thingSolid(t: BriefThing, k: number): Manifold {
  const w = t.width.value + k * t.width.plusMinus - 2 * REST, h = t.height.value + k * t.height.plusMinus - 2 * REST, z = t.thickness!.value + k * t.thickness!.plusMinus;
  const r = t.cornerRadius ? t.cornerRadius.value - k * t.cornerRadius.plusMinus : 0;
  return new (K().CrossSection)([outline({ w, h, r }, 12).reverse()]).extrude(z - 2 * REST).translate(0, 0, REST - z).transform(into(t.frame));
}

/** `around`: id of the thing in whose own coordinates the mesh is drawn. Without it, the site's. */
export function checkPart(brief: Brief, mesh: MeshData, around?: string): Report {
  const host = around === undefined ? null : brief.things?.find((t) => t.id === around);
  if (host === undefined) throw new Error(`The brief has no thing called ${around}.`);
  return arena(() => {
    const { Manifold: M } = K();
    let part: Manifold;
    try {
      part = fromMesh(mesh);
      if (host) part = part.transform(into(host.frame));
      if (part.volume() <= 0) throw new Error("inside out");
    } catch {
      return {
        ok: false, watertight: false, size: [0, 0, 0], volume: 0, pieces: 0, findings: [],
        advice: ["The mesh is not watertight, so nothing else can be checked. Repair it or export it again."],
      };
    }
    const bb = part.boundingBox();
    const findings: Finding[] = [], advice: string[] = [];
    const judge = (name: string, make: (grow: number) => Manifold | null, u: number) => {
      const at = [-u, 0, u].map(make);
      if (at.some((x) => !x)) return;
      const overlap = at.map((x) => Math.round(part.intersect(x!).volume() * 10) / 10) as Finding["overlap"];
      const verdict = overlap[0] > 1 ? "collides" : overlap[2] > 1 ? "maybe" : "clear";
      findings.push({ feature: name, verdict, overlap, gap: overlap[1] > 0 ? 0 : Math.round(part.minGap(at[1]!, 20) * 100) / 100 });
      if (verdict === "collides") advice.push(`It cuts ${overlap[0]} mm³ into ${name} even if ${name} is as small as the measurement allows. Move it or open it up.`);
      if (verdict === "maybe") advice.push(`It fits ${name} only if the measurement is on the lucky side. Add ${(2 * u).toFixed(1)} mm of adjustment or measure ${name} again.`);
    };
    for (const f of brief.features) {
      // a radius is known to half the diameter's interval; its position adds the rest
      const pos = Math.max(f.positionPlusMinus[0], f.positionPlusMinus[2]);
      judge(f.name, (g) => solidOf(f, g), f.kind === "pole" ? f.diameter!.plusMinus / 2 : Math.max(pos, 0.3));
    }
    for (const t of brief.things ?? []) if (t.role === "thing") judge(t.name, (k) => thingSolid(t, Math.sign(k)), Math.max(t.width.plusMinus, t.height.plusMinus));
    // resting against a surface is what mounts do, so touching it is fine
    if (brief.solid.wall) judge("the surface behind", () => M.cube([4000, 4000, 400]).translate(-2000, -2000, -400 - REST), 0);
    for (const b of brief.solid.slabs) {
      const f = b.frame;
      // the part rests on the top face, so only the far face is in doubt
      judge(b.name, (g) => M.cube([3000, b.thickness + g - REST, 800]).translate(-1500, -b.thickness - g, -800 - REST)
        .transform([...f.x, 0, ...f.y, 0, ...f.z, 0, ...f.origin, 1] as never), b.plusMinus);
    }
    const comps = part.decompose();
    return {
      ok: findings.every((f) => f.verdict === "clear"), watertight: true,
      size: [0, 1, 2].map((i) => Math.round((bb.max[i] - bb.min[i]) * 100) / 100) as Vec3,
      volume: Math.round(part.volume()), pieces: comps.length, findings, advice,
    };
  });
}
