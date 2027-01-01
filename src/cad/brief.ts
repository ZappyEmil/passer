/**
 * The site brief: everything a designer, human or AI, needs in order to make
 * something that fits, including how much not to trust each number.
 */
import type { Vec3 } from "../core/linalg";
import { localOf, type Face } from "../core/face";
import type { Feature, Geometry, Project, Side } from "../core/model";
import { dimensionOf, geometryAt, geometryOf, measure, sizeOf, type Measured, type SizeKey, type Solution } from "../core/solve";
import { numbersTable, rows } from "./drawing";
import { mounting, options, Z95 } from "./site";
import { DEFAULT_SPEC, type Frame } from "./spec";

const r2 = (v: number) => Math.round(v * 100) / 100 + 0;
const v3 = (v: Vec3): Vec3 => [r2(v[0]), r2(v[1]), r2(v[2])];
// adding zero turns -0 into 0, which JSON cannot tell apart
const u3 = (v: Vec3): Vec3 => v.map((x) => Math.round(x * 1e5) / 1e5 + 0) as Vec3;

export interface Quantity {
  value: number;
  /** half-width of the 95 % interval */
  plusMinus: number;
  source: "photo" | "photo + caliper" | "photo + gauge" | "typed";
}

export interface BriefFeature {
  id: string;
  name: string;
  kind: Geometry["kind"];
  /** shape in the site frame, mm */
  geometry: Record<string, number | Vec3 | [number, number]>;
  diameter?: Quantity;
  /** 95 % half-widths of the position along x, y, z */
  positionPlusMinus: Vec3;
  seenIn: number;
  warning?: string;
}

/** A rectangle or a circle on the front of a thing. Distances of a circle are to its centre. */
export interface BriefDetail {
  id: string;
  name: string;
  shape: "rectangle" | "circle";
  /** from the middle of the front, x right, y up */
  centre: [number, number];
  centrePlusMinus: [number, number];
  width?: Quantity;
  height?: Quantity;
  diameter?: Quantity;
  cornerRadius?: Quantity;
  fromLeft: Quantity;
  fromRight: Quantity;
  fromTop: Quantity;
  fromBottom: Quantity;
}
export interface BriefThing {
  id: string;
  name: string;
  /** an opening lies in the surface the sheet is on, a thing stands out from it */
  role: "thing" | "opening";
  /** origin in the middle of the front, x right, y up, z out */
  frame: Axes;
  width: Quantity;
  height: Quantity;
  thickness?: Quantity;
  /** left out when the photos could not settle it */
  cornerRadius?: Quantity;
  details: BriefDetail[];
}

export interface Axes { origin: Vec3; x: Vec3; y: Vec3; z: Vec3 }

export interface Brief {
  format: "passer-brief";
  version: 1;
  name: string;
  units: "mm";
  frame: string;
  scale: { reference: string; checkedWithRuler: boolean };
  /** things with a flat front, and openings, each in its own coordinates */
  things: BriefThing[];
  features: BriefFeature[];
  distances: (Quantity & { between: [string, string]; name: string })[];
  solid: {
    /** everything behind the sheet, z < 0 */
    wall: boolean;
    /** shelves and table tops: y from -thickness to 0 and z below 0 in the slab's own frame */
    slabs: { name: string; between: [string, string]; thickness: number; plusMinus: number; frame: Axes }[];
    note: string;
  };
  attach: { grip: string; on: string[]; why: string; frame: Axes }[];
  rules: string[];
}

const q = (m: Measured, by?: string): Quantity => ({
  value: r2(m.value), plusMinus: Math.max(0.01, r2(Z95 * m.sigma)),
  source: by === "caliper" ? "photo + caliper" : by === "gauge" ? "photo + gauge" : "photo",
});

function thingsOf(pr: Project, s: Solution): BriefThing[] {
  const size = (f: Feature, k: SizeKey) => q(sizeOf(s, f, k, pr)!, (k === "d" ? f.reading : f.readings?.[k as Side])?.by);
  // a radius the photos never showed is worse than none
  const radius = (f: Feature) => {
    const r = size(f, "r");
    return r.plusMinus < 3 ? { cornerRadius: r } : {};
  };
  return pr.features.filter((f) => f.kind === "face" && !f.on && s.slots.has(f.id)).map((f) => {
    const g = geometryOf(s, f) as Face, c = Math.cos(g.a), n = Math.sin(g.a);
    return {
      id: f.id, name: f.name, role: f.flush ? "opening" : "thing",
      frame: { origin: v3(g.p), x: u3([c, n, 0]), y: u3([-n, c, 0]), z: [0, 0, 1] },
      width: size(f, "w"), height: size(f, "h"), ...(f.flush ? {} : { thickness: size(f, "z") }), ...radius(f),
      details: pr.features.filter((d) => d.on === f.id && s.slots.has(d.id) && (d.kind === "face" || d.kind === "hole")).map((d): BriefDetail => {
        const h = geometryOf(s, d) as Extract<Geometry, { kind: "face" | "hole" }>, at = localOf(g, h.p);
        return {
          id: d.id, name: d.name, shape: h.kind === "hole" ? "circle" : "rectangle", centre: [r2(at[0]), r2(at[1])], centrePlusMinus: [size(d, "x").plusMinus, size(d, "y").plusMinus],
          ...(h.kind === "hole" ? { diameter: size(d, "d") } : { width: size(d, "w"), height: size(d, "h"), ...radius(d) }),
          fromLeft: size(d, "left"), fromRight: size(d, "right"), fromTop: size(d, "top"), fromBottom: size(d, "bottom"),
        };
      }),
    };
  });
}

export function makeBrief(pr: Project, s: Solution): Brief {
  const features = pr.features.flatMap((f): BriefFeature[] => {
    const g = geometryOf(s, f), k = s.slots.get(f.id);
    if (!g || !k) return [];
    const geometry: BriefFeature["geometry"] =
      g.kind === "pole" ? { axisPoint: v3(g.p), axisDirection: u3(g.d), radius: r2(g.r), seenAlong: [r2(g.span[0]), r2(g.span[1])] }
      : g.kind === "edge" ? { point: v3(g.p), direction: u3(g.d), seenAlong: [r2(g.span[0]), r2(g.span[1])] }
      : g.kind === "hole" ? { centre: v3(g.p), radius: r2(g.r), axisDirection: [0, 0, 1] }
      : g.kind === "point" ? { position: v3(g.p) }
      : g.kind === "face" ? { centre: v3(g.p), width: r2(g.w), height: r2(g.h), cornerRadius: r2(g.r), turnedDegrees: r2((g.a * 180) / Math.PI) }
      : { min: v3(g.min), max: v3(g.max) };
    const t = s.tension.get(f.id) ?? 1, d = sizeOf(s, f);
    const pos = [0, 1, 2].map((i) => r2(Z95 * measure(s, (p) => {
      const h = geometryAt(p, f, k);
      return h.kind === "block" ? (h.min[i] + h.max[i]) / 2 : h.p[i];
    }, t).sigma)) as Vec3;
    return [{
      id: f.id, name: f.name, kind: g.kind, geometry, ...(d ? { diameter: q(d, f.reading?.by) } : {}),
      positionPlusMinus: pos, seenIn: Object.keys(f.obs).length,
      ...(t > 2.5 ? { warning: "The photos disagree about this one. Its intervals have been widened; measure it again." } : {}),
    }];
  });
  const attach = options(pr, s).flatMap((o) => {
    const m = mounting(pr, s, { ...DEFAULT_SPEC, grip: o.grip, on: o.on });
    if ("error" in m) return [];
    const f: Frame = m.frame;
    return [{ m, grip: o.grip, on: o.on, why: o.why, frame: { origin: v3(f.o), x: u3(f.x), y: u3(f.y), z: u3(f.z) } }];
  });
  const slabs = attach.filter((a) => a.grip === "clip").map((a) => ({
    name: "the slab", between: a.on as [string, string], thickness: r2(a.m.size!.value), plusMinus: r2(Z95 * a.m.size!.sigma), frame: a.frame,
  }));
  // when the sheet lies on the slab itself, there is nothing behind it but the slab
  const wall = pr.wall && !slabs.some((b) => Math.abs(b.frame.y[2]) > 0.5);
  return {
    format: "passer-brief", version: 1, name: pr.name, units: "mm",
    frame: "Right-handed. Origin at the centre of the reference sheet, x to its right, y to its top, z out of the surface it is taped to.",
    scale: { reference: pr.target, checkedWithRuler: pr.target !== "sheet" || !!(pr.check?.x || pr.check?.y) },
    things: thingsOf(pr, s), features,
    distances: pr.dims.flatMap((d) => {
      const m = dimensionOf(s, pr, d);
      return m ? [{ name: d.name, between: [d.a, d.b] as [string, string], ...q(m, d.reading?.by) }] : [];
    }),
    solid: {
      wall, slabs, note: [
        wall ? "Everything at z < 0 is solid." : "Nothing behind the sheet counts as solid except what is listed.", "Blocks, poles and things are solid.",
        ...slabs.map((b) => `Between ${b.between.join(" and ")} there is a solid slab, ${b.thickness} ± ${b.plusMinus} mm thick.`),
      ].join(" "),
    },
    attach: attach.map(({ m: _, ...a }) => a),
    rules: [
      "plusMinus is a 95 % interval. Design for the whole interval, not for the value alone.",
      "Add printer tolerance on top: about 0.25 mm on a diameter or a slot for a tuned FDM printer.",
      "Where the interval is wider than the joint allows, add a slot, a split, a V-block or a shim instead of pretending.",
      "Do not invent dimensions that are not listed. Ask for a measurement.",
      ...(pr.features.some((f) => f.kind === "face") ? ["A pocket for a thing starts at value + plusMinus. Let ribs, foam or a clip take up the rest."] : []),
      "Model in the site frame, in millimetres, and run `passer check part.stl brief.json` before calling it done.",
    ],
  };
}

export function briefMarkdown(b: Brief): string {
  const L = [`# ${b.name}`, "", `Measured with Passer. ${b.frame}`, ""];
  if (rows(b).length) L.push("## Sizes", "", numbersTable(b));
  if (b.things.length) {
    L.push("## Things", "", "Each has its own coordinates: origin in the middle of the front, x right, y up, z out of the front.", "");
    for (const t of b.things) {
      L.push(`- **${t.name}** (${t.role}, id \`${t.id}\`). Middle of the front at ${JSON.stringify(t.frame.origin)} in the site frame, x axis ${JSON.stringify(t.frame.x)}.`);
      for (const d of t.details) L.push(`  - **${d.name}** (${d.shape}, id \`${d.id}\`): centre ${JSON.stringify(d.centre)} ± ${d.centrePlusMinus.join(" / ")} mm.`);
    }
    L.push("");
  }
  const rest = b.features.filter((f) => f.kind !== "face" && !b.things.some((t) => t.details.some((d) => d.id === f.id)));
  if (rest.length) L.push("## In the site frame", "");
  for (const f of rest) {
    const g = Object.entries(f.geometry).map(([k, v]) => `${k} ${JSON.stringify(v)}`).join(", ");
    L.push(`- **${f.name}** (${f.kind}, id \`${f.id}\`). ${g}. Position ± ${f.positionPlusMinus.join(" / ")} mm in x / y / z.${f.warning ? ` Warning: ${f.warning}` : ""}`);
  }
  L.push("", "## Solid surroundings", "", b.solid.note, "", "## Where to attach", "");
  for (const a of b.attach) L.push(`- ${a.grip}${a.on.length ? ` on ${a.on.join(" + ")}` : ""}: ${a.why} Origin ${JSON.stringify(a.frame.origin)}, outward ${JSON.stringify(a.frame.z)}.`);
  if (!b.scale.checkedWithRuler) L.push("", "Note: nobody has checked the printed sheet with a ruler, so all sizes share an unknown scale error of about ±2.4 %. It is already included in the intervals.");
  L.push("", "## Rules", "", ...b.rules.map((r) => `- ${r}`), "");
  return L.join("\n");
}

/** The same numbers as OpenSCAD variables. */
export function briefSCAD(b: Brief): string {
  const id = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "x";
  const J = JSON.stringify, loose = b.features.filter((f) => f.kind !== "face" && !b.things.some((t) => t.details.some((d) => d.id === f.id)));
  const L = [`// ${b.name}. Measured with Passer. Millimetres, 95 % intervals in *_pm.`, `// ${b.frame}`, ""];
  for (const r of rows(b)) L.push(`${r.name} = ${r.q.value}; ${r.name}_pm = ${r.q.plusMinus};`);
  for (const f of loose) {
    const n = id(f.name);
    for (const [k, v] of Object.entries(f.geometry)) L.push(`${n}_${k.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase())} = ${JSON.stringify(v)};`);
  }
  for (const t of b.things) {
    L.push("", `// ${t.name}, origin in the middle of its front. grow = room on every side.`, `module ${id(t.name)}(grow = 0) {`);
    const box = (w: number, h: number, r: number, z0: number, z1: number) => `  translate([0, 0, ${z0}]) linear_extrude(${r2(z1 - z0)}) offset(r = grow) offset(r = ${r}) square([${r2(w - 2 * r)}, ${r2(h - 2 * r)}], center = true);`;
    L.push(box(t.width.value, t.height.value, Math.min(t.cornerRadius?.value ?? 0, t.width.value / 2 - 0.1, t.height.value / 2 - 0.1), r2(-(t.thickness?.value ?? 1)), 0), "}", `// its openings, to cut out of whatever covers it`, `module ${id(t.name)}_openings(grow = 0, depth = 20) {`);
    for (const d of t.details) L.push(`  // ${d.name}`, `  translate([${d.centre[0]}, ${d.centre[1]}, -depth / 2]) linear_extrude(depth) offset(r = grow) ${d.shape === "circle" ? `circle(d = ${d.diameter!.value}, $fn = 64)` : `square([${d.width!.value}, ${d.height!.value}], center = true)`};`);
    L.push("}");
  }
  L.push("", "// The surroundings, for checking a design against.", "module site() {");
  for (const f of b.features) {
    const g = f.geometry as Record<string, never>;
    if (f.kind === "pole") L.push(`  // ${f.name}`, `  multmatrix(look_along(${JSON.stringify(g.axisPoint)}, ${JSON.stringify(g.axisDirection)})) cylinder(h = 400, r = ${g.radius}, center = true, $fn = 96);`);
    if (f.kind === "block") L.push(`  // ${f.name}`, `  translate(${JSON.stringify(g.min)}) cube(${JSON.stringify(g.max)} - ${JSON.stringify(g.min)});`);
  }
  for (const t of b.things.filter((q) => q.role === "thing")) {
    const a = t.frame;
    L.push(`  // ${t.name}`, `  multmatrix(${J([0, 1, 2].map((i) => [a.x[i], a.y[i], a.z[i], a.origin[i]]).concat([[0, 0, 0, 1]]))}) ${id(t.name)}();`);
  }
  L.push("}", "function unit(v) = v / norm(v);", "function look_along(p, d) = let(a = unit(cross(d, abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0])), b = cross(d, a))",
    "  [[a[0], b[0], d[0], p[0]], [a[1], b[1], d[1], p[1]], [a[2], b[2], d[2], p[2]], [0, 0, 0, 1]];", "");
  return L.join("\n");
}
