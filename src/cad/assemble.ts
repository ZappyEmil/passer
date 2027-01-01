/** From measurements and a choice to a part with its checks. The one way in for the app, the CLI and the tests. */
import { add, scale, type Vec3 } from "../core/linalg";
import { localOf, type Face } from "../core/face";
import type { Feature, Geometry, Project } from "../core/model";
import { geometryOf, sizeOf, type Solution } from "../core/solve";
import { checks, strength, type Check } from "./fit";
import { buildKit, KITS, kitParams, type DetailIn, type KitInput, type KitKind, type Needs, type Qty } from "./kits";
import { arena, fromMesh, type MeshData } from "./kernel";
import { buildPart } from "./parts";
import { bodyOf, UP, type Body, type Part } from "./shapes";
import { byId, mounting, options, Z95, type Mounting } from "./site";
import { DEFAULT_SPEC, type Frame, type Spec } from "./spec";

export interface KitOffer { kind: KitKind; on: string[]; label: string }
export interface OfferGroup { needs: Needs; on: string[]; title: string; kits: KitKind[] }

const kitsFor = (n: Needs) => (Object.keys(KITS) as KitKind[]).filter((k) => KITS[k].needs === n);

/** Ready-made parts that suit what has been measured, grouped by what they are for. */
export function kitOffers(pr: Project, s: Solution): OfferGroup[] {
  const ok = pr.features.filter((f) => s.slots.has(f.id)), out: OfferGroup[] = [];
  for (const f of ok) {
    if (f.kind === "face" && !f.on) out.push(f.flush ? { needs: "opening", on: [f.id], title: f.name, kits: kitsFor("opening") } : { needs: "thing", on: [f.id], title: f.name, kits: kitsFor("thing") });
  }
  const holes = ok.filter((f) => f.kind === "hole" && !f.on);
  for (const f of holes) {
    const d = sizeOf(s, f)!.value;
    out.push({ needs: "hole", on: [f.id], title: f.name, kits: kitsFor("hole").filter((k) => k !== "grommet" || d > 9) });
  }
  if (holes.length > 1) out.push({ needs: "hole", on: holes.map((h) => h.id), title: "all holes", kits: ["template"] });
  for (const f of ok.filter((q) => q.kind === "pole")) out.push({ needs: "pole", on: [f.id], title: f.name, kits: kitsFor("pole") });
  for (const o of options(pr, s).filter((q) => q.grip === "clip")) out.push({ needs: "edges", on: o.on, title: o.on.map((id) => byId(pr, id)!.name).join(" and "), kits: kitsFor("edges") });
  return out;
}

const qty = (s: Solution, pr: Project, f: Feature, k: Parameters<typeof sizeOf>[2]): Qty => {
  const m = sizeOf(s, f, k, pr)!;
  return { v: m.value, u: Z95 * m.sigma };
};

export function detailsOf(pr: Project, s: Solution, host: Feature): DetailIn[] {
  const H = geometryOf(s, host) as Face;
  return pr.features.filter((f) => f.on === host.id && s.slots.has(f.id) && (f.kind === "face" || f.kind === "hole")).map((f) => {
    const g = geometryOf(s, f) as Extract<Geometry, { kind: "face" | "hole" }>, c = localOf(H, g.p);
    const at = Math.max(qty(s, pr, f, "x").u, qty(s, pr, f, "y").u);
    if (g.kind === "hole") {
      const d = qty(s, pr, f, "d");
      return { name: f.name, round: true, x: c[0], y: c[1], w: d, h: d, r: 0, at };
    }
    const r = qty(s, pr, f, "r");
    return { name: f.name, round: false, x: c[0], y: c[1], w: qty(s, pr, f, "w"), h: qty(s, pr, f, "h"), r: r.u < 3 ? r.v : 0.5, at };
  });
}

/** What the builder gets to know, and where the result goes. */
export function kitSite(pr: Project, s: Solution, spec: Spec): { frame: Frame; input: KitInput; span: [number, number] } | { error: string } {
  const kind = spec.kind as KitKind, kit = KITS[kind];
  const f = byId(pr, spec.on[0] ?? ""), g = f && geometryOf(s, f);
  if (!f || !g) return { error: "Measure the thing first." };
  const flat = (p: Vec3, a = 0): Frame => ({ o: p, x: [Math.cos(a), Math.sin(a), 0], y: [-Math.sin(a), Math.cos(a), 0], z: [0, 0, 1] });
  const NO: [number, number] = [0, 0];
  if (kind === "template" && g.kind === "hole") {
    const hs = spec.on.map((id) => byId(pr, id)).filter((q): q is Feature => !!q && s.slots.has(q.id));
    const m = mounting(pr, s, { ...DEFAULT_SPEC, grip: "plate", on: hs.map((h) => h.id) });
    if ("error" in m) return m;
    return { frame: m.frame, span: NO, input: { name: pr.name, holes: m.input.holes!, d: qty(s, pr, f, "d"), ...(m.size && hs.length === 2 ? { pitch: { v: m.size.value, u: Z95 * m.size.sigma } } : {}) } };
  }
  if (kit.needs === "thing" || kit.needs === "opening") {
    if (g.kind !== "face") return { error: "This part needs a thing with four sides. Measure one with the Thing tool." };
    const input: KitInput = { name: f.name, w: qty(s, pr, f, "w"), h: qty(s, pr, f, "h"), r: qty(s, pr, f, "r"), t: qty(s, pr, f, "z"), details: detailsOf(pr, s, f) };
    if (kit.needs === "thing" && input.t!.v < 1.5) return { error: `${f.name} seems to have no thickness. Is it lying on the same surface as the sheet?` };
    if (kind === "stand") {
      // beside the thing, standing on the surface it lies on
      const up = flat(add(g.p, [0, 0, -g.p[2]]), g.a);
      return { input, span: NO, frame: { o: add(add(up.o, scale(up.x, 0)), scale(up.y, -g.h / 2 - 40)), x: up.x, y: [0, 0, 1], z: scale(up.y, -1) } };
    }
    return { input, frame: flat(g.p, g.a), span: NO };
  }
  if (kit.needs === "hole") {
    if (g.kind !== "hole") return { error: "This part needs a round hole." };
    return { input: { name: f.name, d: qty(s, pr, f, "d") }, frame: flat(g.p), span: NO };
  }
  const m = mounting(pr, s, { ...DEFAULT_SPEC, grip: kit.needs === "pole" ? "clamp" : "clip", on: spec.on, along: spec.along, turn: spec.turn });
  if ("error" in m) return m;
  const q = { v: m.size!.value, u: Z95 * m.size!.sigma };
  return { frame: m.frame, span: m.span, input: { name: f.name, ...(kit.needs === "pole" ? { d: q } : { t: q }) } };
}

export interface Assembly {
  frame: Frame;
  span: [number, number];
  part: Part;
  checks: Check[];
  /** only for parts that carry something */
  strength: ReturnType<typeof strength> | null;
}

/** Keeps the last shape: moving a part along a pole does not change it. */
let last: { key: string; part: Part } | null = null;
const cached = (key: unknown, make: () => Part) => {
  const k = JSON.stringify(key);
  if (last?.key !== k) last = { key: k, part: make() };
  return last.part;
};

export function assemble(pr: Project, s: Solution, spec: Spec): Assembly | { error: string } {
  if (spec.kind === "mount") {
    const m = mounting(pr, s, spec);
    if ("error" in m) return m;
    const { along: _a, up: _u, turn: _t, load: _l, ...shape } = spec;
    const part = cached([shape, m.input], () => buildPart(spec, m.input));
    return { frame: m.frame, span: m.span, part, checks: checks(pr, s, spec, m, part), strength: strength(spec, part) };
  }
  const k = kitSite(pr, s, spec);
  if ("error" in k) return k;
  const kind = spec.kind, part = cached([kind, spec.p, k.input], () => buildKit(kind, k.input, spec.p));
  const mt: Mounting = { frame: k.frame, input: { u: 0 }, size: null, span: k.span };
  return { frame: k.frame, span: k.span, part, checks: checks(pr, s, spec, mt, part), strength: null };
}

/** The sliders a kit offers, with their present values. */
export function kitState(pr: Project, s: Solution, spec: Spec) {
  if (spec.kind === "mount") return null;
  const k = kitSite(pr, s, spec);
  return "error" in k ? null : { params: KITS[spec.kind].params, values: kitParams(spec.kind, k.input, spec.p) };
}

/** A thin slice through the places that have to fit: minutes instead of hours to find out. */
export function testSlice(part: Part): Body[] {
  return arena(() => (part.test ?? []).map((t) => {
    const b = part.bodies[t.body], m = fromMesh(b as MeshData);
    return bodyOf(`${b.name}, test slice`, m.trimByPlane([0, 0, 1], t.from).trimByPlane([0, 0, -1], -t.to), UP);
  }));
}

export const partName = (spec: Spec) => (spec.kind === "mount" ? `${spec.grip}-${spec.carry}` : spec.kind);
