/** Shared between all part builders: outlines, chamfered slabs, print orientation. */
import { outline } from "../core/face";
import { K, toMesh, type CrossSection, type Manifold, type MeshData } from "./kernel";
import { mul4, shift, type M4 } from "./mat4";

/** standing print: outward is +Y, up is +Z */
export const STAND: M4 = [-1, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 1];
/** printed on its side: outward is +X, up is +Y */
export const SIDE: M4 = [0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 0, 1];
/** printed the way it sits, and face down */
export const UP: M4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
export const DOWN: M4 = [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1];
/** standing on its upper end */
export const HEAD: M4 = [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1];

export interface Body extends MeshData {
  name: string;
  toMount: M4;
  volume: number;
  size: [number, number, number];
}

/** One thing that has to match reality for the part to fit. */
export interface Window {
  key: string;
  label: string;
  /** real sizes the part accepts */
  lo: number;
  hi: number;
  /** what was measured, 1 sigma; left out when the site's own gripped size is meant */
  m?: { value: number; sigma: number };
}

export interface Part {
  bodies: Body[];
  windows: Window[];
  hardware: string[];
  notes: string[];
  /** lever arm of the load, mm, and bending section modulus at the root, mm^3 */
  arm: number;
  section: number;
  /** heights to keep of each body for a quick test print, in print orientation */
  test?: { body: number; from: number; to: number }[];
}

export const Q = { minAngle: 3, minEdgeLength: 0.35 };
export const LAYER = 0.2;
export const CHAMFER = 4;

export const M = () => K().Manifold;
export const S = () => K().CrossSection;
export const circle = (r: number, x = 0, y = 0) => S().circle(r, Q).translate(x, y);
export const rect = (x0: number, y0: number, x1: number, y1: number) => S().square([x1 - x0, y1 - y0]).translate(x0, y0);
export const poly = (p: [number, number][]) => S().evenOdd([p]);
export const round = (c: CrossSection, r: number) => c.offset(-r, "Round", 2, Q).offset(r, "Round", 2, Q);
export const fill = (c: CrossSection, r: number) => c.offset(r, "Round", 2, Q).offset(-r, "Round", 2, Q);

/** Extrude with bed and top edges broken by a chamfer stepped at layer height. */
export function slab(c: CrossSection, h: number, most = CHAMFER): Manifold {
  const steps = Math.max(0, Math.min(most, Math.floor((h - 0.5) / (2 * LAYER))));
  const out = [c.extrude(h - 2 * steps * LAYER).translate(0, 0, steps * LAYER)];
  for (let i = 0; i < steps; i++) {
    const s = c.offset(-(steps - i) * LAYER * 0.8, "Round", 2, Q);
    if (s.isEmpty()) continue;
    const e = s.extrude(LAYER + 0.01);
    out.push(e.translate(0, 0, i * LAYER), e.translate(0, 0, h - (i + 1) * LAYER - 0.01));
  }
  return M().union(out);
}
/** Profile in (Y, Z), extruded across X and centred. */
export const across = (c: CrossSection, w: number) =>
  slab(c, w).translate(0, 0, -w / 2).transform([0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 1]);
/** Cylinder along Y from y0 to y1. */
export const rodY = (r0: number, r1: number, x: number, y0: number, y1: number, z: number, q: number | typeof Q = Q) =>
  M().cylinder(y1 - y0, r0, r1, q).rotate(-90, 0, 0).translate(x, y0, z);

/** Rounded rectangle around (x, y). */
export const rr = (w: number, h: number, r: number, x = 0, y = 0) =>
  poly(outline({ w, h, r }, r > 0.05 ? Math.max(4, Math.min(24, Math.ceil(r * 2.5))) : 0) as [number, number][]).translate(x, y);

export const bodyOf = (name: string, s: Manifold, toMount: M4): Body => {
  const b = s.boundingBox();
  const m = s.translate(-(b.min[0] + b.max[0]) / 2, -(b.min[1] + b.max[1]) / 2, -b.min[2]);
  return {
    name, ...toMesh(m), volume: s.volume(),
    size: [0, 1, 2].map((i) => b.max[i] - b.min[i]) as Body["size"],
    toMount: mul4(toMount, shift((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, b.min[2])),
  };
};

/** A solid modelled where it sits, turned the way it prints. `way` maps print axes to part axes. */
export function piece(name: string, s: Manifold, way: M4): Body {
  const [a, b, c, , d, e, f, , g, h, i] = way;
  return bodyOf(name, s.transform([a, d, g, 0, b, e, h, 0, c, f, i, 0, 0, 0, 0, 1]), way);
}
