/**
 * Ready-made parts for a measured thing, opening, hole, pole or edge.
 *
 * Every solid is modelled where it will sit. Part frame of a thing: origin in
 * the middle of its front, x right, y up, z out of the front. Openings and
 * holes: the same, on their surface. Poles: y along the pole. Edges: x along
 * the edge, y up with the top at 0, z away from the slab.
 *
 * One rule runs through all of them: a pocket is made for the largest size the
 * interval allows and small ribs take up the slack, a plug for the smallest.
 */
import type { CrossSection, Manifold } from "./kernel";
import { arena } from "./kernel";
import type { Mat4 } from "manifold-3d";
import { circle, DOWN, fill, HEAD, M, piece, poly, Q, rect, round, rr, S, SIDE, slab, STAND, UP, type Part } from "./shapes";

/** A measured number: value and half the width of its 95 % interval. */
export interface Qty { v: number; u: number }
export interface DetailIn { name: string; round: boolean; x: number; y: number; w: Qty; h: Qty; r: number; /** doubt about where its edges are */ at: number }
/** Everything the builders may ask about. Only what suits the kind is filled in. */
export interface KitInput {
  w?: Qty; h?: Qty; t?: Qty; r?: Qty;
  d?: Qty;
  details?: DetailIn[];
  holes?: [number, number][];
  /** hole spacing */
  pitch?: Qty;
  name: string;
}

export type KitKind =
  | "case" | "tray" | "holder" | "stand" | "hood" | "guards" | "template"
  | "cover" | "bin" | "plug" | "grommet" | "sleeve" | "cap" | "snap" | "rail";
export type Needs = "thing" | "opening" | "hole" | "pole" | "edges";

export interface Param {
  k: string;
  label: string;
  /** slider, or a list of choices numbered from 0 */
  min?: number; max?: number; step?: number; unit?: string;
  pick?: string[];
  def: (i: KitInput) => number;
  /** hide it unless this is true */
  when?: (p: Record<string, number>) => boolean;
}

interface Kit {
  label: string;
  needs: Needs;
  blurb: string;
  params: Param[];
  build: (i: KitInput, p: Record<string, number>, part: Part) => void;
}

/** room a printer needs on a diameter or a width, mm */
const PLAY = 0.3;
const at = <T,>(v: T) => () => v;
const mm = (k: string, label: string, min: number, max: number, def: Param["def"], step = 1): Param => ({ k, label, min, max, step, def });
const clampTo = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const join = (s: Manifold[]) => M().union(s);
const less = (a: Manifold, ...b: Manifold[]) => M().difference([a, ...b]);
/** Extrude from z0 to z1. */
const ext = (c: CrossSection, z0: number, z1: number) => c.extrude(z1 - z0).translate(0, 0, z0);
const block = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => M().cube([x1 - x0, y1 - y0, z1 - z0]).translate(x0, y0, z0);
/** From one outline at z0 to another at z1; both convex. */
const loft = (a: CrossSection, z0: number, b: CrossSection, z1: number) => M().hull([ext(a, Math.min(z0, z0), z0 + 0.01), ext(b, z1 - 0.01, z1)]);
/** Profile in (z, y), run along x. */
const along = (c: CrossSection, L: number, soft = true) =>
  (soft ? slab(c, L, 3) : c.extrude(L)).translate(0, 0, -L / 2).transform([0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 0, 1]);
/** Profile in (x, z), run along y from y0 to y1. */
const upward = (c: CrossSection, y0: number, y1: number) => c.extrude(y1 - y0).transform([1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, y1, 0, 1]);

const win = (part: Part, key: string, label: string, lo: number, hi: number, q: Qty) =>
  part.windows.push({ key, label, lo, hi, m: { value: q.v, sigma: q.u / 1.96 } });

/** The pocket a thing drops into, and the ribs that hold it whichever end of the interval is true. */
function pocket(i: KitInput) {
  const w = i.w!, h = i.h!, W = w.v + w.u + PLAY, H = h.v + h.u + PLAY;
  // a pocket corner sharper than the thing's always clears it
  const r = Math.max(0.4, i.r && i.r.u < 3 ? i.r.v - i.r.u - 0.3 : 0.4);
  const ribs = (z0: number, z1: number, sides = "lrtb") => {
    const out: Manifold[] = [];
    const rib = (x: number, y: number, nx: number, ny: number, u: number) => {
      const p = Math.min(1.5, u + PLAY / 2), b = p + 0.5;
      const c = poly([[x - nx * 0.05 - ny * b, y - ny * 0.05 + nx * b], [x + nx * p, y + ny * p], [x - nx * 0.05 + ny * b, y - ny * 0.05 - nx * b]]);
      out.push(ext(c, z0, z1));
    };
    for (const k of [-0.28, 0.28]) {
      if (sides.includes("l")) rib(-W / 2, k * H, 1, 0, w.u);
      if (sides.includes("r")) rib(W / 2, k * H, -1, 0, w.u);
      if (sides.includes("b")) rib(k * W, -H / 2, 0, 1, h.u);
      if (sides.includes("t")) rib(k * W, H / 2, 0, -1, h.u);
    }
    return out;
  };
  const say = (part: Part) => {
    win(part, "w", "Width", W - 2 * Math.min(1.5, w.u + PLAY / 2) - 0.1, W, w);
    win(part, "h", "Height", H - 2 * Math.min(1.5, h.u + PLAY / 2) - 0.1, H, h);
  };
  return { W, H, r, ribs, say };
}

/** Distance from the thing's outline in to the nearest detail. */
const border = (i: KitInput) => Math.min(99, ...(i.details ?? []).flatMap((d) => [
  i.w!.v / 2 - Math.abs(d.x) - d.w.v / 2, i.h!.v / 2 - Math.abs(d.y) - d.h.v / 2,
]).map((v) => v - 0.6));

/** Openings for screens, buttons and ports: never covering them, at either end of the interval. */
function openings(i: KitInput, z0: number, z1: number, room: number, W: number, H: number, part: Part | null): Manifold[] {
  return (i.details ?? []).map((d) => {
    const grow = (q: Qty) => q.v + q.u + 2 * (d.at + room), lim = (x: number, half: number, edge: number) => Math.min(half, edge - Math.abs(x) - 0.6);
    const hw = lim(d.x, grow(d.w) / 2, W / 2), hh = lim(d.y, grow(d.h) / 2, H / 2);
    if (part) {
      // how far off the opening may sit before it hides something
      const q = { v: 0, u: d.at }, free = Math.min(hw - d.w.v / 2, hh - d.h.v / 2);
      win(part, `open-${d.name}`, `${d.name} stays in the clear`, -free, free, q);
    }
    const t = z1 - z0, c = Math.min(0.8, t * 0.45);
    const shape = (e: number) => (d.round ? circle(Math.min(hw, hh) + e, d.x, d.y) : rr(2 * (hw + e), 2 * (hh + e), Math.max(0.3, d.r + room * 0.5 + e), d.x, d.y));
    return ext(shape(0), z0 - 0.01, z1 - c).add(loft(shape(0), z1 - c - 0.01, shape(c), z1 + 0.01));
  });
}

const screwHole = (x: number, y: number, z0: number, z1: number, d: number) => {
  // countersunk from z1
  const r = d / 2 + 0.3, h = d / 2;
  return join([M().cylinder(z1 - z0 + 2, r, r, Q).translate(x, y, z0 - 1), M().cylinder(h, r, d + 0.3, Q).translate(x, y, z1 - h), M().cylinder(40, d + 0.3, d + 0.3, Q).translate(x, y, z1 - 0.01)]);
};

/** Ribs on the outside of a plug. */
const studs = (r: number, out: number, z0: number, z1: number, n = 4) => Array.from({ length: n }, (_, k) => {
  const a = (k / n) * 2 * Math.PI + Math.PI / 4, b = Math.min(0.9, r * 0.35), c = Math.cos(a), s = Math.sin(a), P = (x: number, y: number): [number, number] => [x * c - y * s, x * s + y * c];
  const low = poly([P(r - 0.3, -b), P(out, 0), P(r - 0.3, b)]), tip = poly([P(r - 0.3, -b), P(r + 0.01, 0), P(r - 0.3, b)]);
  return loft(tip, z0, low, Math.min(z1, z0 + 1.5)).add(ext(low, Math.min(z1, z0 + 1.49), z1));
});

const rimRibs = (w: number, h: number, pw: number, ph: number, z0: number, z1: number) => {
  const out: Manifold[] = [];
  const rib = (x: number, y: number, nx: number, ny: number, p: number) => {
    const b = p + 0.5, c = (q: number) => poly([[x - nx * 0.3 - ny * b, y - ny * 0.3 + nx * b], [x + nx * q, y + ny * q], [x - nx * 0.3 + ny * b, y - ny * 0.3 - nx * b]]);
    out.push(loft(c(0.01), z0, c(p), z0 + 1.5).add(ext(c(p), z0 + 1.49, z1)));
  };
  for (const k of [-0.28, 0.28]) {
    rib(-w / 2, k * h, -1, 0, pw);
    rib(w / 2, k * h, 1, 0, pw);
    rib(k * w, -h / 2, 0, -1, ph);
    rib(k * w, h / 2, 0, 1, ph);
  }
  return out;
};

const SIDES = ["None", "Top", "Bottom", "Left", "Right"];
/** A gap in the wall for a cable, as a box reaching out through one side. */
const gap = (side: number, off: number, width: number, W: number, H: number, z0: number, z1: number): Manifold[] => {
  if (!side) return [];
  const far = Math.max(W, H), v = side < 3, edge = (v ? H : W) / 2, o = clampTo(off, -(v ? W : H) / 2 + width / 2 + 2, (v ? W : H) / 2 - width / 2 - 2);
  const c = side === 1 || side === 4 ? [edge - 1, far] : [-far, -edge + 1];
  return [v ? block(o - width / 2, c[0], z0, o + width / 2, c[1], z1) : block(c[0], o - width / 2, z0, c[1], o + width / 2, z1)];
};
const CABLE: Param[] = [
  { k: "cable", label: "Gap for a cable", pick: SIDES, def: at(0) },
  { ...mm("cableAt", "Where along that side", -80, 80, at(0)), when: (p) => p.cable > 0 },
  { ...mm("cableW", "Width of the gap", 5, 50, at(14)), when: (p) => p.cable > 0 },
];

export const KITS: Record<KitKind, Kit> = {
  case: {
    label: "Case", needs: "thing", blurb: "Front with openings where you measured them, and a lid that clicks in from behind.",
    params: [mm("wall", "Wall", 1.6, 5, at(2.4), 0.2), mm("front", "Front thickness", 1.2, 4, at(1.8), 0.2), mm("room", "Extra room around openings", 0, 4, at(0.3), 0.1), ...CABLE],
    build(i, p, part) {
      const k = pocket(i), T = i.t!.v + i.t!.u + 0.2, lid = 2.4, w = p.wall, z0 = -T - lid;
      const shell = slab(rr(k.W + 2 * w, k.H + 2 * w, k.r + w), p.front - z0).translate(0, 0, z0);
      const groove = (e: number, z: number) => [-0.3, 0.3].flatMap((q) => [[1, 0], [-1, 0]].map(([s]) => {
        const c = poly([[0, -0.6 - e], [0.55 + e, 0], [0, 0.6 + e]]);
        // a ridge along y on the left and right wall
        return c.extrude(12 + 4 * e).translate(0, 0, -6 - 2 * e).transform([s, 0, 0, 0, 0, 0, 1, 0, 0, -s, 0, 0, (s * k.W) / 2 - s * (e ? 0.02 : 0.25), q * k.H, z, 1]);
      }));
      const zl = -T - lid / 2;
      const front = less(shell, ext(rr(k.W, k.H, k.r), z0 - 1, 0), ...openings(i, 0, p.front, p.room, k.W, k.H, part),
        ...groove(0.15, zl), ...gap(p.cable, p.cableAt, p.cableW, k.W, k.H, z0 - 1, -Math.min(2, T * 0.2)));
      part.bodies.push(piece("Front", join([front, ...k.ribs(-T, -0.01).map((r) => r.intersect(block(-k.W / 2 - 0.1, -k.H / 2 - 0.1, -T, k.W / 2 + 0.1, k.H / 2 + 0.1, 0)))]), DOWN));
      const plate = ext(rr(k.W - 0.35, k.H - 0.35, k.r), z0, -T);
      part.bodies.push(piece("Lid", less(join([plate, ...groove(0, zl)]), M().cylinder(lid + 2, 7, 7, Q).translate(0, -k.H / 2, z0 - 1)), UP));
      k.say(part);
      win(part, "t", "Thickness", T - 2 * i.t!.u - 2, T, i.t!);
      part.test = [{ body: 0, from: 0, to: p.front + 3 }];
      part.notes.push("Put a strip of foam on the lid if the thing can move back and forth.", "The half-round notch in the lid is for a fingernail.");
    },
  },
  tray: {
    label: "Tray", needs: "thing", blurb: "It drops in from above and stays put. For a drawer, a desk or a dashboard.",
    params: [mm("depth", "How deep it sits", 3, 60, (i) => Math.max(4, Math.round(i.t!.v * 0.6))), mm("wall", "Wall", 1.6, 6, at(2.4), 0.2), { k: "grip", label: "Finger notches", pick: ["No", "Yes"], def: at(1) }, ...CABLE],
    build(i, p, part) {
      const k = pocket(i), t = i.t!.v, floor = 2, w = p.wall, z0 = -t - floor, z1 = -t + Math.min(p.depth, t + 20);
      const body = slab(rr(k.W + 2 * w, k.H + 2 * w, k.r + w), z1 - z0).translate(0, 0, z0);
      const notch = p.grip ? [-1, 1].map((s) => M().cylinder(k.W, 11, 11, Q).rotate(0, 90, 0).translate(-k.W / 2, 0, 0)
        .intersect(block(s > 0 ? 0 : -k.W, -99, -99, s > 0 ? k.W : 0, 99, 99)).translate(s * (k.W / 2), 0, Math.max(z1, -t + 11.5))) : [];
      part.bodies.push(piece("Tray", less(join([less(body, ext(rr(k.W, k.H, k.r), -t, z1 + 1)), ...k.ribs(-t - 0.1, z1 - 1)]), ...notch, ...gap(p.cable, p.cableAt, p.cableW, k.W, k.H, -t, z1 + 1)), UP));
      k.say(part);
      part.test = [{ body: 0, from: floor - 0.4, to: floor + 3.6 }];
    },
  },
  holder: {
    label: "Wall holder", needs: "thing", blurb: "Screws to a wall or a van panel. The thing slides in from above.",
    params: [mm("tall", "How far up it reaches", 15, 200, (i) => Math.round(i.h!.v * 0.6)), mm("lip", "Grip over the front edge", 1, 12, at(3), 0.5), mm("wall", "Wall", 2, 6, at(3), 0.2), mm("screw", "Screw", 3, 6, at(4), 0.5), mm("cableW", "Cable gap below", 0, 60, at(14))],
    build(i, p, part) {
      const k = pocket(i), T = i.t!.v + i.t!.u + 0.3, w = p.wall, back = Math.max(3, p.screw / 2 + 1.5), X = k.W / 2, zb = -T - back, lt = 2.4;
      const lip = clampTo(Math.min(p.lip, border(i) + i.w!.u), 0.8, X * 0.5);
      const c = round(rect(-X - w, zb, X + w, lt), 1.5).subtract(rect(-X, -T, X, 0).add(rect(-X + lip, -1, X - lip, lt + 9)));
      const y0 = -k.H / 2, y1 = y0 + Math.min(p.tall, k.H + 20), fl = Math.max(3, w);
      const foot = round(rect(-X - w, zb, X + w, lt), 1.5);
      const body = join([upward(c, y0 - 0.01, y1), upward(foot, y0 - fl, y0)]);
      const cuts = [-1, 1].map((s) => screwHole(s * X * 0.55, clampTo((y0 + y1) / 2, y0 + 9, y1 - 8), zb, -T, p.screw));
      if (p.cableW > 0) cuts.push(block(-Math.min(p.cableW, k.W - 12) / 2, y0 - fl - 1, -T, Math.min(p.cableW, k.W - 12) / 2, y0 + 0.5, lt + 9));
      // open up in front so that the lower edge of the front is not covered
      cuts.push(block(-X + lip, y0 - 0.02, 0, X - lip, y0 + 0.02, lt + 9));
      part.bodies.push(piece("Holder", less(body, ...cuts), STAND));
      win(part, "w", "Width", i.w!.v - Math.max(2 * lip, 2), k.W, i.w!);
      win(part, "t", "Thickness", T * 0.5, T, i.t!);
      part.test = [{ body: 0, from: 0, to: fl + 3 }];
      part.hardware.push(`2 × countersunk screw, ${p.screw} mm`);
      part.notes.push("Screw it up first, then slide the thing in.");
    },
  },
  stand: {
    label: "Desk stand", needs: "thing", blurb: "Leans the thing back on a desk. One solid piece, printed on its side.",
    params: [{ ...mm("angle", "Lean", 45, 85, at(70)), unit: "°" }, mm("wide", "Width", 20, 180, (i) => Math.round(clampTo(i.w!.v * 0.6, 30, 120))), mm("lip", "Lip in front", 3, 25, at(7)), mm("high", "Lift off the desk", 4, 40, at(8)), mm("cableW", "Cable gap in the middle", 0, 40, at(0))],
    build(i, p, part) {
      const a = (p.angle * Math.PI) / 180, T = i.t!.v + i.t!.u + 0.5, t = 4, lip = Math.max(2, Math.min(p.lip, border(i) + 0.3));
      const Lb = i.h!.v * 0.62, u = [-Math.cos(a), Math.sin(a)], n = [Math.sin(a), Math.cos(a)];
      // B: where the lower back edge of the thing rests. First number is z (towards you), second is up.
      const B = [0, p.high + T * 0 + 2], P = (s: number, q: number): [number, number] => [B[0] + u[0] * s + n[0] * q, B[1] + u[1] * s + n[1] * q];
      const rest = poly([P(-t, -t), P(Lb, -t), P(Lb, 0), P(-t, 0)]);
      const shelf = poly([P(-t, -t), P(-t, T + t), P(0, T + t), P(0, -t)]);
      const nose = poly([P(-t, T), P(lip, T), P(lip, T + t * 0.8), P(-t, T + t)]);
      const top = P(Lb, -t), tail = Math.min(top[0] - 3, B[0] - 22), toe = P(-t, T + t)[0];
      const leg = poly([[top[0], top[1]], P(Lb - 7, -t), [tail + 5, 0], [tail, 0]]);
      const base = rect(tail, 0, toe, t);
      const front = poly([P(-t, T + t), P(-t, T * 0.4), [B[0] + (toe - B[0]) * 0.3, 0], [toe, 0]]);
      const c = round(fill(M2([rest, shelf, nose, leg, base, front]), 2.5), 1.2).intersect(rect(-999, 0, 999, 999));
      const W = Math.min(p.wide, 200);
      let s = along(c, W);
      if (p.cableW > 0) s = s.subtract(along(poly([P(-t - 30, 0.01), P(lip + 9, 0.01), P(lip + 9, T + 60), P(-t - 30, T + 60)]), Math.min(p.cableW, W - 16), false));
      part.bodies.push(piece("Stand", s, SIDE));
      win(part, "t", "Thickness", i.t!.v * 0.4, T - 0.2, i.t!);
      part.test = [{ body: 0, from: 0, to: 5 }];
    },
  },
  hood: {
    label: "Sun hood", needs: "thing", blurb: "Shades a screen from above and from the sides, and grips the edge of the thing.",
    params: [mm("depth", "How far it sticks out", 10, 110, at(45)), { ...mm("low", "Depth at the bottom", 0, 100, at(30), 5), unit: " %" }, mm("grip", "Grip on the sides", 4, 30, (i) => Math.round(clampTo(i.t!.v * 0.7, 4, 14))), { k: "floor", label: "Bottom", pick: ["Open", "Closed"], def: at(0) }, mm("wall", "Wall", 1.2, 4, at(2), 0.2)],
    build(i, p, part) {
      const k = pocket(i), w = p.wall, g = Math.min(p.grip, i.t!.v), D = p.depth, lip = clampTo(border(i), 0.4, 1.6);
      const outer = ext(rr(k.W + 2 * w, k.H + 2 * w, k.r + w), -g, D);
      const inner = rr(k.W - 2 * lip, k.H - 2 * lip, Math.max(0.4, k.r - lip));
      // the step that stops against the front is a 45 degree slope, so it prints without support
      let s = less(outer, ext(rr(k.W, k.H, k.r), -g - 1, 0.01), loft(rr(k.W, k.H, k.r), 0, inner, lip), ext(inner, lip - 0.01, D + 1));
      const yT = k.H / 2 + w, low = (D * p.low) / 100 + lip + 1, b = (D - low) / (2 * yT), a = low + b * yT, L = Math.hypot(b, 1);
      s = join([s.trimByPlane([0, b / L, -1 / L], -a / L), ...k.ribs(-g, -0.5, p.floor ? "lrtb" : "lr")]);
      if (!p.floor) s = s.subtract(block(-k.W, -yT - 1, -g - 1, k.W, -k.H / 2 + Math.max(k.r, lip) + 1, D + 1));
      part.bodies.push(piece("Hood", s, UP));
      win(part, "w", "Width", k.W - 2 * Math.min(1.5, i.w!.u + PLAY / 2) - 0.1, k.W, i.w!);
      if (p.floor) win(part, "h", "Height", k.H - 2 * Math.min(1.5, i.h!.u + PLAY / 2) - 0.1, k.H, i.h!);
      part.test = [{ body: 0, from: 0, to: 5 }];
      part.notes.push("Print it in matt black so that it does not throw light back on the screen.", "A strip of thin foam tape inside keeps it from rattling in a car.");
    },
  },
  guards: {
    label: "Corner guards", needs: "thing", blurb: "Four bumpers for the corners that hit the floor first.",
    params: [mm("leg", "Length along each side", 8, 50, at(18)), mm("wall", "Wall", 1.6, 8, at(3), 0.2), mm("lip", "Lip over the front", 1, 10, at(3), 0.5), mm("front", "Front thickness", 0.8, 5, at(1.6), 0.2)],
    build(i, p, part) {
      const k = pocket(i), w = p.wall, d = Math.max(3, i.t!.v - 0.5), lip = clampTo(Math.min(p.lip, border(i)), 0.8, 10), X = k.W / 2, Y = k.H / 2;
      const ring = less(slab(rr(k.W + 2 * w, k.H + 2 * w, k.r + w), d + p.front).translate(0, 0, -d), ext(rr(k.W, k.H, k.r), -d - 1, 0), ext(rr(k.W - 2 * lip, k.H - 2 * lip, Math.max(0.5, k.r - lip)), -1, p.front + 1));
      const L = Math.min(p.leg, X - 1, Y - 1);
      for (const [sx, sy, n] of [[-1, 1, "top left"], [1, 1, "top right"], [-1, -1, "bottom left"], [1, -1, "bottom right"]] as const) {
        const c = round(rect(0, 0, L + w, L + w), 0.8).translate(sx > 0 ? X - L : -X - w, sy > 0 ? Y - L : -Y - w);
        part.bodies.push(piece(`Corner, ${n}`, ring.intersect(ext(c, -d - 1, p.front + 1)), DOWN));
      }
      const rr0 = i.r && i.r.u < 3 ? i.r : null;
      if (rr0) win(part, "r", "Corner radius", k.r - 0.1, rr0.v + rr0.u + 4, rr0);
      win(part, "t", "Thickness", d, d + 50, i.t!);
      part.test = [{ body: 0, from: 0, to: p.front + 3 }];
      part.hardware.push("Thin double-sided tape for each corner");
    },
  },
  template: {
    label: "Flat template", needs: "thing", blurb: "A thin sheet with the outline and every opening. Lay it on top: if it lines up, the numbers are right.",
    params: [mm("thick", "Thickness", 0.6, 3, at(1), 0.2)],
    build(i, p, part) {
      if (i.holes) {
        const X = i.holes.map((h) => h[0]), Y = i.holes.map((h) => h[1]), e = (i.d?.v ?? 5) / 2 + 7;
        const c = S().hull(i.holes.map(([x, y]) => circle(e, x, y))).subtract(S().union(i.holes.map(([x, y]) => circle((i.d?.v ?? 5) / 2, x, y))));
        part.bodies.push(piece("Template", ext(c, 0, p.thick), UP));
        void X; void Y;
        if (i.pitch) win(part, "pitch", "Hole spacing", i.pitch.v - 0.6, i.pitch.v + 0.6, i.pitch);
        return;
      }
      const c = rr(i.w!.v, i.h!.v, i.r && i.r.u < 3 ? i.r.v : 0.4);
      const d = (i.details ?? []).map((q) => (q.round ? circle(q.w.v / 2, q.x, q.y) : rr(q.w.v, q.h.v, q.r, q.x, q.y)));
      part.bodies.push(piece("Template", ext(d.length ? c.subtract(S().union(d)) : c, 0.1, p.thick + 0.1), UP));
      win(part, "w", "Width", i.w!.v - 0.6, i.w!.v + 0.6, i.w!);
      win(part, "h", "Height", i.h!.v - 0.6, i.h!.v + 0.6, i.h!);
      part.notes.push("It is drawn at the likeliest size, with no play. Where it sticks out or falls short, you see how far the measurement is off.");
    },
  },
  cover: {
    label: "Cover plate", needs: "opening", blurb: "Closes an opening, or frames it. The rim behind presses itself in place.",
    params: [mm("over", "Reach past the edge", 2, 40, at(8)), mm("thick", "Thickness", 1.2, 6, at(2.4), 0.2), mm("rim", "Rim depth", 3, 30, at(8)), { k: "open", label: "Middle", pick: ["Closed", "Open"], def: at(0) }],
    build(i, p, part) {
      const w = i.w!, h = i.h!, rw = w.v - w.u - PLAY, rh = h.v - h.u - PLAY, r = Math.max(0.5, i.r && i.r.u < 3 ? i.r.v + i.r.u : 2), t = 2;
      const W = w.v + w.u + 2 * p.over, H = h.v + h.u + 2 * p.over;
      const rim = less(ext(rr(rw, rh, r), -p.rim, 0.2), ext(rr(rw - 2 * t, rh - 2 * t, Math.max(0.4, r - t)), -p.rim - 1, p.open ? 99 : 0));
      const pw = w.u + PLAY / 2 + 0.1, ph = h.u + PLAY / 2 + 0.1;
      let s = join([slab(rr(W, H, r + p.over), p.thick, 3), rim, ...rimRibs(rw, rh, pw, ph, -p.rim, 0.1)]);
      if (p.open) s = s.subtract(ext(rr(rw - 2 * t, rh - 2 * t, Math.max(0.4, r - t)), -p.rim - 1, p.thick + 1));
      part.bodies.push(piece("Cover", s, DOWN));
      win(part, "w", "Opening width", rw + 0.05, rw + 2 * pw + 0.1, w);
      win(part, "h", "Opening height", rh + 0.05, rh + 2 * ph + 0.1, h);
      part.test = [{ body: 0, from: p.thick + 0.2, to: p.thick + Math.min(p.rim, 4.2) }];
      part.notes.push("File the ribs on the rim down a little if it is too tight.");
    },
  },
  bin: {
    label: "Drop-in bin", needs: "opening", blurb: "Hangs in an opening in a worktop, a drawer or a console.",
    params: [mm("deep", "Depth", 8, 160, at(40)), mm("wall", "Wall", 1.2, 4, at(1.8), 0.2), mm("over", "Flange", 2, 10, at(4), 0.5)],
    build(i, p, part) {
      const w = i.w!, h = i.h!, bw = w.v - w.u - PLAY, bh = h.v - h.u - PLAY, r = Math.max(0.6, i.r && i.r.u < 3 ? i.r.v + i.r.u : 2), ov = Math.max(p.over, Math.max(w.u, h.u) + 1.5);
      const out = rr(bw, bh, r), top = rr(bw + 2 * ov, bh + 2 * ov, r + ov);
      const s = join([ext(out, -p.deep, 0.1), loft(out, 0, top, ov), ext(top, ov - 0.01, ov + 0.8)]).subtract(ext(rr(bw - 2 * p.wall, bh - 2 * p.wall, Math.max(0.5, r - p.wall)), -p.deep + 2, ov + 2));
      part.bodies.push(piece("Bin", s, UP));
      win(part, "w", "Opening width", bw + 0.05, bw + 2 * ov - 1, w);
      win(part, "h", "Opening height", bh + 0.05, bh + 2 * ov - 1, h);
      part.notes.push("The flange is bevelled underneath, so the bin centres itself and prints without support.");
    },
  },
  plug: {
    label: "Hole plug", needs: "hole", blurb: "Covers an old hole. Ribs on the stem hold it.",
    params: [mm("over", "Reach past the edge", 1.5, 15, at(3), 0.5), mm("thick", "Cap thickness", 1, 4, at(1.6), 0.2), mm("deep", "Stem", 4, 40, at(10))],
    build(i, p, part) {
      const d = i.d!, r = Math.max(1, (d.v - d.u - PLAY) / 2), out = (d.v + d.u) / 2 + 0.1;
      const stem = M().cylinder(1, r - 0.6, r, Q).translate(0, 0, -p.deep).add(M().cylinder(p.deep - 0.8, r, r, Q).translate(0, 0, -p.deep + 0.99));
      let s = join([slab(circle(out + p.over), p.thick, 3), stem, ...studs(r, out, -p.deep + 0.5, 0.1)]);
      if (r > 5) s = s.subtract(M().cylinder(p.deep, r - 1.8, r - 1.8, Q).translate(0, 0, -p.deep - 0.1));
      part.bodies.push(piece("Plug", s, DOWN));
      win(part, "d", "Hole diameter", 2 * r + 0.05, 2 * out + 0.1, d);
    },
  },
  grommet: {
    label: "Cable grommet", needs: "hole", blurb: "Lines a hole so that a cable does not chafe. A slit lets the cable in from the side.",
    params: [mm("cable", "Cable", 2, 40, (i) => Math.round(clampTo(i.d!.v * 0.45, 3, 20)), 0.5), mm("over", "Flange", 2, 15, at(4), 0.5), mm("deep", "Depth", 4, 40, at(12))],
    build(i, p, part) {
      const d = i.d!, r = Math.max(2, (d.v - d.u - PLAY) / 2), out = (d.v + d.u) / 2 + 0.1, rc = Math.min(p.cable / 2 + 0.3, r - 1.2);
      const s = join([slab(circle(out + p.over), 2.2, 3), M().cylinder(p.deep, r - 0.4, r, Q).translate(0, 0, -p.deep), ...studs(r, out, -p.deep + 0.5, 0.1)]);
      const bell = M().cylinder(1.21, rc, rc + 1.2, Q);
      part.bodies.push(piece("Grommet", less(s, M().cylinder(p.deep + 9, rc, rc, Q).translate(0, 0, -p.deep - 1), bell.translate(0, 0, 1), block(-Math.max(0.6, rc * 0.5), -99, -p.deep - 1, Math.max(0.6, rc * 0.5), 0, 9)), DOWN));
      win(part, "d", "Hole diameter", 2 * r + 0.05, 2 * out + 0.1, d);
      if (rc < p.cable / 2) part.notes.push(`The hole only leaves room for a ${(2 * rc - 0.3).toFixed(1)} mm cable.`);
    },
  },
  sleeve: {
    label: "Adapter sleeve", needs: "pole", blurb: "Makes the pole fit something with a larger bore. Split, so it closes around the pole.",
    params: [mm("outer", "Outside diameter", 8, 160, (i) => Math.ceil(i.d!.v + i.d!.u + 6), 0.5), mm("long", "Length", 8, 150, at(40)), { k: "collar", label: "Collar", pick: ["No", "Yes"], def: at(1) }],
    build(i, p, part) {
      const d = i.d!, id = d.v + d.u + PLAY, ro = Math.max(p.outer / 2, id / 2 + 1.2), slit = Math.max(2, Math.PI * 2 * d.u + 1.5), L = p.long;
      let c = ext(circle(ro), 0, L);
      if (p.collar) c = c.add(slab(circle(ro + 3), 3, 3));
      const s = less(c, M().cylinder(L + 2, id / 2, id / 2, Q).translate(0, 0, -1), block(-slit / 2, 0, -1, slit / 2, 999, L + 1));
      // modelled along z, sits along y
      part.bodies.push(piece("Sleeve", s.translate(0, 0, -L / 2).transform(Y_UP), STAND));
      win(part, "d", "Pole diameter", id - slit / Math.PI, id, d);
      part.test = [{ body: 0, from: 0, to: 5 }];
      if (ro > p.outer / 2) part.notes.push(`The wall needs 1.2 mm, so the outside became ${(2 * ro).toFixed(1)} mm.`);
    },
  },
  cap: {
    label: "End cap", needs: "pole", blurb: "Closes the end of a tube or protects a floor from a leg.",
    params: [mm("long", "How far it reaches", 8, 80, at(22)), mm("wall", "Wall", 1.6, 5, at(2.4), 0.2), mm("end", "End thickness", 1.6, 15, at(3), 0.2)],
    build(i, p, part) {
      const d = i.d!, r = (d.v + d.u + PLAY) / 2, rib = Math.min(1.5, d.u + PLAY / 2 + 0.05), H = p.long + p.end;
      const ribs = Array.from({ length: 6 }, (_, k) => {
        const a = (k * 60 * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), b = rib + 0.5, P = (x: number, y: number): [number, number] => [x * c - y * s, x * s + y * c];
        const q = (e: number) => poly([P(r + 0.05, -b), P(r - e, 0), P(r + 0.05, b)]);
        return ext(q(rib), p.end - 0.1, H - 2).add(loft(q(rib), H - 2.01, q(0.02), H - 0.5));
      });
      const s = join([slab(circle(r + p.wall), H).subtract(M().cylinder(H, r, r, Q).translate(0, 0, p.end)), ...ribs]);
      part.bodies.push(piece("Cap", s.transform([1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, H / 2, 0, 1]), HEAD));
      win(part, "d", "Tube diameter", 2 * (r - rib) - 0.05, 2 * r, d);
      part.test = [{ body: 0, from: p.end - 0.6, to: p.end + 4 }];
    },
  },
  snap: {
    label: "Snap clip", needs: "pole", blurb: "Screw it to a wall and press the pipe, tube or cable in.",
    params: [mm("wide", "Width", 6, 40, at(14)), mm("off", "Distance from the wall", 2, 60, at(4)), mm("arm", "Arm thickness", 1.6, 6, (i) => clampTo(+(1.6 + i.d!.v * 0.035).toFixed(1), 1.8, 4.5), 0.1), mm("screw", "Screw", 3, 6, at(4), 0.5)],
    build(i, p, part) {
      const d = i.d!, r = d.v / 2 + 0.1, t = p.arm, zb = -r - t - p.off, hw = Math.max(p.screw + 4, r * 0.75);
      // the jaws reach past the middle and let go at 84 % of the diameter
      const m = r * 0.84, zc = Math.sqrt(r * r - m * m);
      const ring = circle(r + t).subtract(circle(r)).intersect(rect(-99, -99, 99, zc + t * 0.3).subtract(poly([[-m, zc - 0.2], [0, 0], [m, zc - 0.2], [m + t * 1.4, zc + t * 2], [-m - t * 1.4, zc + t * 2]])));
      const foot = rect(-hw, zb, hw, zb + 4), neck = rect(-Math.min(hw, r * 0.6), zb, Math.min(hw, r * 0.6), -r - t * 0.3);
      const c = round(fill(M2([ring, foot, neck]).subtract(circle(r)), 2), Math.min(0.7, t * 0.3)).subtract(circle(r));
      const s = upward(c, -p.wide / 2, p.wide / 2);
      const hole = join([M().cylinder(99, p.screw / 2 + 0.3, p.screw / 2 + 0.3, Q).translate(0, 0, zb - 1), M().cylinder(99, p.screw + 0.4, p.screw + 0.4, Q).translate(0, 0, zb + 3.2)]);
      part.bodies.push(piece("Clip", less(s, hole), STAND));
      win(part, "d", "Pole diameter", 2 * r - Math.max(0.6, d.v * 0.03), 2 * r + Math.max(0.4, d.v * 0.025), d);
      part.hardware.push(`1 × screw with a round head, ${p.screw} mm`);
      part.test = [{ body: 0, from: 0, to: 4 }];
      part.notes.push("Use PETG or nylon. PLA arms crack after a while.");
    },
  },
  rail: {
    label: "Edge guard", needs: "edges", blurb: "A U-shaped strip that grips a shelf or a panel edge.",
    params: [mm("long", "Length", 15, 220, at(90)), mm("leg", "Reach over the surface", 6, 50, at(16)), mm("wall", "Wall", 1.6, 6, at(2.4), 0.2)],
    build(i, p, part) {
      const t = i.t!, T = t.v + t.u + PLAY, w = p.wall, rib = Math.min(1.8, t.u + PLAY / 2 + 0.1) * 2;
      const c = round(rect(-p.leg, -T - w, w, w), Math.min(1.4, w * 0.45)).subtract(rect(-p.leg - 1, -T, 0, 0));
      const n = Math.max(2, Math.round(p.long / 30));
      const ribs = Array.from({ length: n }, (_, k) => {
        const x = ((k + 0.5) / n - 0.5) * p.long, b = rib * 0.6 + 0.5;
        // runs from the mouth to the bottom, lower at the mouth
        return loft(poly([[x - b, -T - 0.2], [x, -T + 0.05], [x + b, -T - 0.2]]), -p.leg + 0.5, poly([[x - b, -T - 0.2], [x, -T + rib], [x + b, -T - 0.2]]), -0.2);
      });
      part.bodies.push(piece("Edge guard", join([along(c, p.long), ...ribs]), DOWN));
      win(part, "t", "Edge thickness", T - rib, T, t);
      part.test = undefined;
    },
  },
};
/** z becomes y: for parts modelled standing */
const Y_UP: Mat4 = [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1];
const M2 = (c: CrossSection[]) => S().union(c);

/** Every option with a value: what was chosen, or what suits the measurement. */
export function kitParams(kind: KitKind, i: KitInput, p: Record<string, number>): Record<string, number> {
  return Object.fromEntries(KITS[kind].params.map((q) => {
    const v = p[q.k] ?? q.def(i);
    return [q.k, q.pick ? clampTo(Math.round(v), 0, q.pick.length - 1) : clampTo(v, q.min!, q.max!)];
  }));
}

export function buildKit(kind: KitKind, i: KitInput, p: Record<string, number>): Part {
  return arena(() => {
    const part: Part = { bodies: [], windows: [], hardware: [], notes: [], arm: 0, section: 1 };
    KITS[kind].build(i, kitParams(kind, i, p), part);
    return part;
  });
}
