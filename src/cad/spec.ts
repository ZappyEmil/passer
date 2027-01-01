import type { Vec3 } from "../core/linalg";
import type { KitKind } from "./kits";

export type GripKind = "clamp" | "saddle" | "plate" | "pad" | "clip";
export type CarryKind = "hook" | "ring" | "tray" | "mount";

export const GRIPS: Record<GripKind, { label: string; on: string; blurb: string }> = {
  clamp: { label: "Bolted clamp", on: "pole", blurb: "Two halves and M4 bolts. Firm, but only takes a narrow range of diameters." },
  saddle: { label: "Strapped saddle", on: "pole", blurb: "A V-block held by cable ties. Forgives a poor measurement." },
  plate: { label: "Screw plate", on: "holes", blurb: "Lands on holes that are already there. Slots soak up the doubt." },
  pad: { label: "Adhesive pad", on: "surface", blurb: "Flat back for mounting tape. Needs no holes." },
  clip: { label: "Edge clamp", on: "edges", blurb: "Grips a shelf or table top from the side, with a screw from below." },
};
export const CARRIES: Record<CarryKind, { label: string; blurb: string }> = {
  hook: { label: "Hook", blurb: "Bags, cables, helmets, hoses." },
  ring: { label: "Ring", blurb: "Anything round: a bottle, a torch, a tool handle." },
  tray: { label: "Tray", blurb: "An open box sized around an object." },
  mount: { label: "Blank mount", blurb: "A flat face with four M4 holes for your own design." },
};

export interface Spec {
  /** a mount (grip + carrier), or one of the ready-made parts in kits.ts */
  kind: "mount" | KitKind;
  /** options of a ready-made part that differ from what suits the measurement */
  p: Record<string, number>;
  grip: GripKind;
  carry: CarryKind;
  /** feature ids the grip holds on to */
  on: string[];
  /** mm along the pole or edge, or sideways on a surface */
  along: number;
  /** mm up the surface (pad only) */
  up: number;
  /** degrees around the pole */
  turn: number;
  /** gap between grip and carrier, mm */
  reach: number;
  hook: { depth: number; lip: number; width: number };
  ring: { diameter: number; open: number };
  tray: { w: number; d: number; h: number };
  /** expected load, kg */
  load: number;
  /** thickness of the structural walls */
  wall: number;
  screw: number;
}

export const DEFAULT_SPEC: Spec = {
  kind: "mount", p: {}, grip: "clamp", carry: "hook", on: [], along: 0, up: 0, turn: 0, reach: 6,
  hook: { depth: 42, lip: 16, width: 20 }, ring: { diameter: 50, open: 0 }, tray: { w: 80, d: 30, h: 40 },
  load: 1, wall: 5, screw: 4,
};

/** What a printer adds: 1 sigma on an outside or inside dimension, mm. */
export const PRINTER_SIGMA = 0.12;

/** Everything the part builder needs to know about the site. Mount frame: y up / along, z out. */
export interface GripInput {
  /** pole diameter */
  d?: number;
  /** hole centres in the mount frame */
  holes?: [number, number][];
  /** slab thickness */
  t?: number;
  /** half-width of the 95 % interval on the gripped size, mm */
  u: number;
}

export interface Frame {
  o: Vec3;
  x: Vec3;
  y: Vec3;
  z: Vec3;
}
