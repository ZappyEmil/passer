/** Every ready-made part, over a spread of sizes and doubts: solid, printable, and made for the whole interval. */
import { beforeAll, describe, expect, it } from "vitest";
import { testSlice } from "../src/cad/assemble";
import { arena, fromMesh, loadKernel } from "../src/cad/kernel";
import { buildKit, KITS, type KitInput, type KitKind } from "../src/cad/kits";
import { rng } from "./sim";

beforeAll(async () => void (await loadKernel()));

export function input(kind: KitKind, seed: number): KitInput {
  const R = rng(seed), q = (a: number, b: number, u = R.r(0.15, 1.2)) => ({ v: R.r(a, b), u }), n = KITS[kind].needs;
  if (n === "pole") return { name: "Pole", d: q(8, 80) };
  if (n === "hole") return { name: "Hole", d: q(5, 60, R.r(0.1, 0.5)) };
  if (n === "edges") return { name: "Edge", t: q(3, 45) };
  const w = q(50, 180), h = q(35, 110);
  return {
    name: "Thing", w, h, t: q(6, 40), r: { v: R.r(0, 12), u: R.r(0.3, 4) },
    details: n === "thing" ? [
      { name: "Screen", round: false, x: -w.v * 0.05, y: 2, w: q(w.v * 0.5, w.v * 0.7), h: q(h.v * 0.5, h.v * 0.7), r: 1, at: 0.4 },
      { name: "Button", round: true, x: w.v * 0.42, y: -h.v * 0.3, w: { v: 5, u: 0.3 }, h: { v: 5, u: 0.3 }, r: 0, at: 0.4 },
    ] : [],
  };
}

describe.each(Object.keys(KITS) as KitKind[])("%s", (kind) => {
  it("is one watertight solid per piece, flat on the bed, and takes what was measured", () => {
    for (let seed = 1; seed <= 12; seed++) {
      const i = input(kind, seed * 31), part = buildKit(kind, i, {});
      expect(part.bodies.length).toBeGreaterThan(0);
      for (const b of part.bodies) {
        const why = `${kind} ${b.name} seed ${seed}`;
        expect(b.pos.every(Number.isFinite), why).toBe(true);
        const { vol, n, area } = arena(() => {
          const m = fromMesh(b);
          return { vol: m.volume(), n: m.decompose().length, area: m.slice(0.05).area() };
        });
        expect(vol, why).toBeGreaterThan(10);
        expect(n, why).toBe(1);
        expect(area, `${why}: what touches the bed`).toBeGreaterThan(4);
        expect(Math.max(...b.size), why).toBeLessThan(260);
      }
      expect(part.windows.length, kind).toBeGreaterThan(0);
      for (const w of part.windows) {
        expect(w.lo, `${kind} ${w.label}`).toBeLessThan(w.m!.value);
        expect(w.hi, `${kind} ${w.label}`).toBeGreaterThan(w.m!.value);
      }
    }
  });
  it("still builds with every option at either end", () => {
    const i = input(kind, 77);
    for (const q of KITS[kind].params)
      for (const v of q.pick ? q.pick.map((_, k) => k) : [q.min!, q.max!]) {
        const part = buildKit(kind, i, { [q.k]: v });
        for (const b of part.bodies) expect(arena(() => fromMesh(b).decompose().length), `${kind} ${q.label} ${v}: ${b.name}`).toBe(1);
      }
  });
  it("offers a test slice that is quick to print", () => {
    const part = buildKit(kind, input(kind, 5), {}), t = testSlice(part);
    for (const b of t) {
      expect(b.size[2]).toBeLessThan(9);
      expect(arena(() => fromMesh(b).volume())).toBeGreaterThan(5);
    }
  });
});
