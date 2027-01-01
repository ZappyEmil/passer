/**
 * Parametric parts = a grip (how it holds on) + a carrier (what it holds).
 *
 * Bodies are modelled in their print orientation, resting on Z = 0, so that
 * nothing here needs support material. `toMount` turns them into the mount
 * frame: x right, y up (or along the pole), z away from what it is fixed to.
 */
import { arena, K, toMesh, type CrossSection, type Manifold, type MeshData } from "./kernel";
import { mul4, shift, type M4 } from "./mat4";
import type { GripInput, Spec } from "./spec";

/** standing print: outward is +Y, up is +Z */
const STAND: M4 = [-1, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 1];
/** printed on its side: outward is +X, up is +Y */
const SIDE: M4 = [0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 0, 1];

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
}

export interface Part {
  bodies: Body[];
  windows: Window[];
  hardware: string[];
  notes: string[];
  /** lever arm of the load, mm, and bending section modulus at the root, mm^3 */
  arm: number;
  section: number;
}

const Q = { minAngle: 3, minEdgeLength: 0.35 };
const LAYER = 0.2;
const CHAMFER = 4;

const M = () => K().Manifold;
const S = () => K().CrossSection;
const circle = (r: number, x = 0, y = 0) => S().circle(r, Q).translate(x, y);
const rect = (x0: number, y0: number, x1: number, y1: number) => S().square([x1 - x0, y1 - y0]).translate(x0, y0);
const poly = (p: [number, number][]) => S().evenOdd([p]);
const round = (c: CrossSection, r: number) => c.offset(-r, "Round", 2, Q).offset(r, "Round", 2, Q);
const fill = (c: CrossSection, r: number) => c.offset(r, "Round", 2, Q).offset(-r, "Round", 2, Q);

/** Extrude with bed and top edges broken by a chamfer stepped at layer height. */
function slab(c: CrossSection, h: number, steps = CHAMFER): Manifold {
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
const across = (c: CrossSection, w: number) =>
  slab(c, w).translate(0, 0, -w / 2).transform([0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 1]);
/** Cylinder along Y from y0 to y1. */
const rodY = (r0: number, r1: number, x: number, y0: number, y1: number, z: number, q: number | typeof Q = Q) =>
  M().cylinder(y1 - y0, r0, r1, q).rotate(-90, 0, 0).translate(x, y0, z);

const M4_BOLT = { hole: 4.4, head: 8, headH: 4.2, nut: 7.25, nutH: 3.5 };
const hex = (af: number) => af / Math.sqrt(3);

interface Root {
  solids: Manifold[];
  /** other printed pieces */
  extra: { name: string; s: Manifold }[];
  /** Y where the carrier may start, and how far back it may reach to merge */
  y: number;
  back: number;
  /** widest neck that leaves the fasteners reachable */
  neck: number;
  h: number;
  /** cut last, so that fasteners stay clear */
  cuts: Manifold[];
  /** mount-frame y of the bed plane */
  y0: number;
}

const carrierHeight = (s: Spec) =>
  s.carry === "hook" ? Math.max(26, s.hook.lip + 8) : s.carry === "ring" ? 24 : s.carry === "tray" ? Math.min(44, Math.max(24, s.tray.h * 0.7)) : 44;

function clamp(s: Spec, g: GripInput, part: Part): Root {
  const d = g.d!;
  // The halves close on a smaller pole and stand slightly apart on a bigger one.
  const over = 0.5;
  const gap = Math.min(7, Math.max(2, 2 * g.u + 0.8));
  const id = d + (gap - over) / 2;
  const r = id / 2, t = s.wall, ro = r + t;
  const h = Math.max(22, Math.min(30, carrierHeight(s)));
  const bx = Math.max(ro + 2.5, r + 7.5), fx = bx + 6.5, ft = 9;
  const body = (sgn: 1 | -1) => {
    const flange = rect(-fx, sgn > 0 ? 0 : -ft - gap / 2, fx, sgn > 0 ? ft + gap / 2 : 0);
    const half = fill(circle(ro).add(round(flange, 2)), 4).subtract(circle(r));
    return half.intersect(sgn > 0 ? rect(-99, gap / 2, 99, 99) : rect(-99, -99, 99, -gap / 2));
  };
  const zs = h >= 40 ? [h * 0.25, h * 0.75] : [h / 2];
  // Bolts go in from behind, so that nothing in front has to leave room for a screwdriver.
  // The nuts drop into pockets on the front flange before the clamp is put up.
  const cuts: Manifold[] = [], back: Manifold[] = [];
  const face = ft + gap / 2, free = Math.max(face + 1, ro + s.reach - 0.8);
  for (const x of [-bx, bx])
    for (const z of zs) {
      cuts.push(rodY(M4_BOLT.hole / 2, M4_BOLT.hole / 2, x, -1, face, z), rodY(hex(M4_BOLT.nut), hex(M4_BOLT.nut), x, face - M4_BOLT.nutH, free, z, 6));
      back.push(
        rodY(M4_BOLT.hole / 2, M4_BOLT.hole / 2, x, -60, 1, z),
        rodY(M4_BOLT.head / 2, M4_BOLT.head / 2, x, -face - 30, -face + 2, z),
      );
    }
  part.windows.push({ key: "size", label: "Pole diameter", lo: id - gap + 0.1, hi: id + over });
  part.hardware.push(`${2 * zs.length} × M4 bolt, ${Math.ceil((2 * face - 2) / 5) * 5} mm`, `${2 * zs.length} × M4 nut`);
  part.notes.push("Drop the nuts into the front pockets first. A dab of glue keeps them there.", "Stick a strip of rubber or cloth tape inside the clamp if it slips.");
  return {
    solids: [slab(body(1), h)], extra: [{ name: "Back half", s: M().difference([slab(body(-1), h), ...back]) }],
    y: ro, back: ro - 2, neck: 2 * (bx - 5.2), h, cuts: [circle(r).extrude(h + 2).translate(0, 0, -1), ...cuts], y0: -h / 2,
  };
}

function saddle(s: Spec, g: GripInput, part: Part): Root {
  const r = g.d! / 2, rMax = r + Math.max(2, g.u * 1.5), B = Math.PI / 3;
  const hw = Math.max(11, rMax * 0.5 + 6);
  const apex = r / Math.sin(B), mouth = apex - hw / Math.tan(B);
  const h = Math.max(38, carrierHeight(s)), y1 = apex + 9;
  const prof = round(rect(-hw, mouth - 1, hw, y1), 2).subtract(poly([[0, apex], [-hw - 5, apex - (hw + 5) / Math.tan(B)], [-hw - 5, -99], [hw + 5, -99], [hw + 5, apex - (hw + 5) / Math.tan(B)]]));
  const cuts = [9, h - 9].map((z) => M().cube([200, 2.6, 6.4]).translate(-100, apex + 2.2, z - 3.2));
  part.windows.push({ key: "size", label: "Pole diameter", lo: Math.max(8, g.d! * 0.45), hi: 4 * (hw - 2) });
  part.hardware.push("2 × cable tie, up to 4.8 mm wide");
  part.notes.push("Pull the ties tight by hand, then cut them flush.");
  return { solids: [slab(prof, h)], extra: [], y: y1, back: y1 - 2, neck: 2 * hw, h, cuts, y0: -h / 2 };
}

function backplate(s: Spec, g: GripInput, part: Part): Root {
  const t = Math.max(5, s.wall), ch = carrierHeight(s);
  const cw = s.carry === "hook" ? s.hook.width : s.carry === "tray" ? Math.min(s.tray.w, 70) : 40;
  let hw: number, lo: number, hi: number;
  const cuts: Manifold[] = [];
  const holes = s.grip === "plate" ? g.holes! : [];
  if (holes.length) {
    const sd = s.screw, play = Math.max(0.6, g.u + 0.4);
    const xs = holes.map((p) => p[0]), ys = holes.map((p) => p[1]);
    const edge = sd + 7;
    hw = Math.max(cw / 2 + 4, ...xs.map((x) => Math.abs(x) + edge + play));
    hi = Math.max(...ys) + edge + play;
    lo = Math.min(...ys) - Math.max(edge + play, ch + sd + 4);
    const dx = holes.length > 1 ? holes[1][0] - holes[0][0] : 0, dy = holes.length > 1 ? holes[1][1] - holes[0][1] : 1;
    const L = Math.hypot(dx, dy);
    holes.forEach(([x, y], i) => {
      // first hole is round and sets the position, the rest are slots towards it
      const p = i === 0 ? 0 : play;
      const at = (k: number, r0: number, r1: number, y0: number, y1: number) =>
        rodY(r0, r1, -(x + (dx / L) * p * k), y0, y1, y + (dy / L) * p * k - lo);
      const c = sd / 2 + 0.3;
      cuts.push(
        M().hull([at(-1, c, c, -1, t + 1), at(1, c, c, -1, t + 1)]),
        M().hull([at(-1, c, sd + 0.3, t - sd / 2 - 0.5, t + 0.01), at(1, c, sd + 0.3, t - sd / 2 - 0.5, t + 0.01)]),
        M().hull([at(-1, sd + 0.3, sd + 0.3, t, 200), at(1, sd + 0.3, sd + 0.3, t, 200)]),
      );
      if (i) part.windows.push({ key: `pitch${i}`, label: "Hole spacing", lo: L - p - 0.5, hi: L + p + 0.5 });
    });
    part.hardware.push(`${holes.length} × countersunk screw, ${sd} mm`);
  } else {
    // mounting tape wants area and peels from the top, so go tall
    hw = Math.max(cw / 2 + 8, 24);
    hi = Math.max(ch + 14, 56) / 2;
    lo = -hi;
    part.hardware.push("Double-sided mounting tape on the whole back");
    part.notes.push("Clean the surface with alcohol first and wait a day before loading it.");
  }
  const face = round(rect(-hw, 0, hw, hi - lo), 5).add(rect(-hw + 5, 0, hw - 5, 6));
  // (X, Z) profile extruded towards +Y
  const plate = slab(face, t, 3).transform([1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, t, 0, 1]);
  return { solids: [plate], extra: [], y: t, back: t - 1, neck: 2 * hw - 6, h: Math.min(ch, hi - lo), cuts, y0: lo };
}

/** Adds the carrier onto a standing root. */
function carry(s: Spec, r: Root, part: Part): Manifold[] {
  const y = r.y + s.reach, out: Manifold[] = [];
  const wall = s.wall;
  if (s.carry === "hook") {
    const w = Math.min(s.hook.width, r.neck), a = Math.max(5, wall + 1), end = y + s.hook.depth + a;
    const root = Math.min(r.h, 30);
    const p = poly([[r.back, 0], [end, 0], [end, a + s.hook.lip], [end - a, a + s.hook.lip], [end - a, a], [y + 4, a], [r.y, root], [r.back, root]]);
    out.push(across(round(fill(p, 5), 1.6).add(rect(r.back, 0, r.y + 3, 4)), w));
    part.arm = y - r.y + s.hook.depth;
    part.section = (w * a * a) / 6;
  } else if (s.carry === "ring") {
    const ri = s.ring.diameter / 2 + 0.4, ro = ri + Math.max(3.2, wall - 1), c = y + ro, w = Math.min(r.neck, Math.max(16, ri));
    let p = fill(circle(ro, 0, c).add(rect(-w / 2, r.back, w / 2, c)), 5).subtract(circle(ri, 0, c)).intersect(rect(-999, r.back, 999, 999));
    if (s.ring.open > 0) p = round(p.subtract(rect(-s.ring.open / 2, c, s.ring.open / 2, 999)), 1.2);
    const h = Math.min(r.h, 24);
    out.push(slab(p, h));
    // a small lip so that things do not fall through
    out.push(circle(ri + 1, 0, c).subtract(circle(Math.max(2, ri - 3.5), 0, c)).intersect(s.ring.open > 0 ? rect(-999, -999, 999, c) : rect(-999, -999, 999, 999)).extrude(2.4));
    part.windows.push({ key: "object", label: "Object diameter", lo: 2, hi: 2 * ri });
    part.arm = c - r.y;
    part.section = (w * h * h) / 6;
  } else if (s.carry === "tray") {
    const tw = 2.8, W = s.tray.w + 1 + 2 * tw, D = s.tray.d + 1 + 2 * tw, H = s.tray.h + tw;
    const box = round(rect(-W / 2, y, W / 2, y + D), 5);
    const inner = round(rect(-W / 2 + tw, y + tw, W / 2 - tw, y + D - tw), 2.5);
    const w = Math.min(r.neck, W - 8), h = Math.min(r.h, H);
    const shell = slab(box, H).subtract(inner.extrude(H).translate(0, 0, tw));
    // front cut-out to see and reach the contents
    const nw = W * 0.5, nh = H * 0.55;
    const notch = across(round(rect(-20, H - nh, 20, H + 30), 5), nw);
    out.push(shell.subtract(notch.translate(0, y + D, 0)), slab(rect(-w / 2, r.back, w / 2, y + 2), h));
    part.arm = y - r.y + D / 2;
    part.section = (w * h * h) / 6;
  } else {
    const W = 44, t = 6, w = Math.min(r.neck, 26);
    const plate = slab(round(rect(-W / 2, 0, W / 2, W), 4).add(rect(-W / 2 + 4, 0, W / 2 - 4, 5)), t, 3)
      .transform([1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, y + t, 0, 1]);
    const cuts = [-14, 14].flatMap((x) => [W / 2 - 14, W / 2 + 14].flatMap((z) => [
      rodY(2.2, 2.2, x, y - 1, y + t + 1, z), rodY(hex(M4_BOLT.nut), hex(M4_BOLT.nut), x, r.y + 0.5, y + 2.6, z, 6),
    ]));
    out.push(plate.add(slab(rect(-w / 2, r.back, w / 2, y + 1), Math.min(r.h, W))).subtract(M().union(cuts)));
    part.hardware.push("4 × M4 nut for the face");
    part.arm = y - r.y + t;
    part.section = (w * Math.min(r.h, W) ** 2) / 6;
  }
  return out;
}

/** Edge clamp: one profile, printed on its side, so every load runs along the layers. */
function edgeClip(s: Spec, g: GripInput, part: Part): Manifold {
  const room = Math.max(1, g.u + 0.6), T = g.t! + room;
  const L = 34, tj = s.wall + 1, back = s.wall + 2, low = 9, w = Math.max(20, s.hook.width);
  // outward +X, up +Y; slab top at y = 0
  let p = round(rect(-L, -T - low, back, tj), 2.5).subtract(round(rect(-L - 20, -T, 0, 0), 0.8).add(rect(-L - 20, -T, -L + 3, 0)));
  const rOut = s.hook.depth / 2;
  const cuts: Manifold[] = [];
  const ty = -T - low;
  if (s.carry === "hook") {
    const a = Math.max(6, s.wall + 1.5), cy = ty - s.reach - 6, cx = back + rOut;
    const ring = circle(rOut + a, cx, cy).subtract(circle(rOut, cx, cy)).intersect(rect(back - a - 1, cy - rOut - a - 1, cx + rOut + a + 1, cy));
    const stem = rect(back - a, cy - 0.5, back, -T);
    const lip = round(rect(cx + rOut, cy - 1, cx + rOut + a, cy + s.hook.lip), a * 0.45).add(rect(cx + rOut, cy - 0.5, cx + rOut + a, cy + a));
    p = fill(p.add(ring).add(stem).add(lip), 1.5);
    part.arm = s.hook.depth / 2 + a / 2;
    part.section = (w * a * a) / 6;
  } else {
    const H = 44;
    p = p.add(rect(back - 1, -T - low, back + 1, tj)).add(round(rect(back - 6, ty - H + low, back, ty + low), 1.5));
    for (const z of [w / 2 - 6, w / 2 + 6].filter(() => w >= 20))
      for (const y of [ty - H + low + 8, ty - 6])
        cuts.push(M().cylinder(40, 2.2, 2.2, Q).rotate(0, 90, 0).translate(back - 20, y, z));
    part.arm = 10;
    part.section = (w * 36) / 6;
  }
  // round relief in both inner corners: table tops can have sharp edges there
  const body = slab(p.subtract(circle(1.6, -0.5, -0.5).add(circle(1.6, -0.5, -T + 0.5))), w);
  // M5 clamping screw through the lower jaw, captive nut from the side
  const sx = -L + 13;
  cuts.push(
    M().cylinder(60, 2.75, 2.75, Q).rotate(90, 0, 0).translate(sx, -T + 1, w / 2).trimByPlane([0, 1, 0], ty - 0.5),
    M().cylinder(4.6, hex(8.3), hex(8.3), 6).rotate(90, 0, 0).translate(sx, -T - 1.9, w / 2),
    M().cube([8.3, 4.6, w]).translate(sx - 4.15, -T - 6.5, w / 2),
  );
  part.windows.push({ key: "size", label: "Edge thickness", lo: Math.max(2, T - 12), hi: T - 0.2 });
  part.hardware.push("1 × M5 screw, 25 mm", "1 × M5 nut");
  part.notes.push("Put a coin or a scrap of wood under the screw tip so that it does not mark the underside.");
  return M().difference([body, ...cuts]);
}

const bodyOf = (name: string, s: Manifold, toMount: M4): Body => {
  const b = s.boundingBox();
  const m = s.translate(-(b.min[0] + b.max[0]) / 2, -(b.min[1] + b.max[1]) / 2, -b.min[2]);
  return {
    name, ...toMesh(m), volume: s.volume(),
    size: [0, 1, 2].map((i) => b.max[i] - b.min[i]) as Body["size"],
    toMount: mul4(toMount, shift((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, b.min[2])),
  };
};

export function buildPart(s: Spec, g: GripInput): Part {
  return arena(() => {
    const part: Part = { bodies: [], windows: [], hardware: [], notes: [], arm: 0, section: 1 };
    if (s.grip === "clip") {
      const c = edgeClip(s, g, part);
      const w = Math.max(20, s.hook.width);
      part.bodies.push(bodyOf("Edge clamp", c, mul4(SIDE, shift(0, 0, -w / 2))));
      return part;
    }
    const r = s.grip === "clamp" ? clamp(s, g, part) : s.grip === "saddle" ? saddle(s, g, part) : backplate(s, g, part);
    const main = M().union([...r.solids, ...carry(s, r, part)]);
    const place = mul4(shift(0, r.y0, 0), STAND);
    part.bodies.push(bodyOf(s.grip === "clamp" ? "Front half" : "Part", M().difference([main, ...r.cuts]), place));
    for (const e of r.extra) part.bodies.push(bodyOf(e.name, e.s, place));
    return part;
  });
}
