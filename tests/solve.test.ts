/** The promise that matters: 95 % intervals hold the real size 95 % of the time. */
import { describe, expect, it } from "vitest";
import { distanceBetween, geometryAt, measure, sizeOf, solve } from "../src/core/solve";
import { norm, sub } from "../src/core/linalg";
import { project } from "../src/core/camera";
import { RECTS } from "../src/core/target";
import { rng, simulate, type SimOpts } from "./sim";

function coverage(o: SimOpts, n = 60) {
  let hit = 0, all = 0;
  for (let i = 0; i < n; i++) {
    const S = simulate(rng(5000 + i * 11), o), s = solve(S.project);
    if ("error" in s) continue;
    const F = (id: string) => S.project.features.find((f) => f.id === id)!;
    const G = (p: Float64Array, id: string) => geometryAt(p, F(id), s.slots.get(id)!);
    const ok = (m: { value: number; sigma: number } | null, t: number) => {
      if (!m) return;
      all++;
      if (Math.abs(m.value - t) <= 1.96 * m.sigma) hit++;
    };
    ok(sizeOf(s, F("pole")), 2 * S.truth.pole.r);
    ok(sizeOf(s, F("hole")), 2 * S.truth.hole.r);
    ok(measure(s, (p) => distanceBetween(G(p, "hole"), G(p, "hole2"))), norm(sub(S.truth.hole.p, S.truth.hole2.p)));
  }
  return hit / all;
}

/** Swap the printed sheet for a blank page or card that someone tapped the corners of. */
function onRect(i: number, kind: "a4" | "card", turned: boolean) {
  const R = rng(700 + i * 17), S = simulate(rng(9000 + i * 11), {}), { w, h, sigma } = RECTS[kind];
  const [a, b] = (turned ? [h, w] : [w, h]).map((v) => (v / 2) * (1 + R.n() * sigma)), start = Math.floor(R.u() * 4);
  const photos = S.project.photos.map((ph, k) => {
    const c = [[-a, b], [a, b], [a, -b], [-a, -b]].map(([x, y]) => project(S.K, S.poses[k], [x, y, 0]).map((v) => v + R.n() * 1.5) as [number, number]);
    return { ...ph, markers: [], rect: [...c.slice(start), ...c.slice(0, start)] };
  });
  return { S, s: solve({ ...S.project, target: kind, check: undefined, photos }) };
}

describe("solver", () => {
  it.each<["a4" | "card", boolean]>([["a4", false], ["a4", true], ["card", false], ["card", true]])("measures from a %s, lying sideways: %s", (kind, turned) => {
    let hit = 0;
    const n = 30;
    for (let i = 0; i < n; i++) {
      const { S, s } = onRect(i, kind, turned);
      if ("error" in s) throw new Error(s.error);
      const m = sizeOf(s, S.project.features[0])!;
      if (Math.abs(m.value - 2 * S.truth.pole.r) <= 1.96 * m.sigma) hit++;
    }
    expect(hit / n).toBeGreaterThan(0.89);
  });
  it.each<[string, SimOpts]>([
    ["four photos", {}], ["two photos", { photos: 2 }], ["no lens data", { photos: 3, exif: false }], ["unchecked print", { checked: false }],
  ])("keeps its 95 % promise with %s", (_, o) => {
    expect(coverage(o)).toBeGreaterThan(0.92);
  });
  it("is less sure when the sheet has not been checked", () => {
    const a = simulate(rng(3)), b = solve(a.project), c = solve({ ...a.project, check: undefined });
    if ("error" in b || "error" in c) throw new Error("unsolved");
    const f = a.project.features[0];
    expect(sizeOf(c, f)!.sigma).toBeGreaterThan(sizeOf(b, f)!.sigma * 1.5);
    expect(sizeOf(c, f)!.from.sheet).toBeGreaterThan(0.5);
  });
  it("says what is missing instead of inventing a size from one photo", () => {
    const a = simulate(rng(4)), one = { ...a.project, photos: a.project.photos.slice(0, 1) };
    const s = solve(one);
    if ("error" in s) throw new Error(s.error);
    expect(s.failed.get("pole")).toMatch(/one more photo/);
    expect(sizeOf(s, one.features[0])).toBeNull();
  });
  it("lets a caliper reading win, and tightens the interval", () => {
    const a = simulate(rng(5)), f = { ...a.project.features[0], reading: { value: 2 * a.truth.pole.r, sigma: 0.05, by: "caliper" as const } };
    const s = solve({ ...a.project, features: [f, ...a.project.features.slice(1)] });
    if ("error" in s) throw new Error(s.error);
    const m = sizeOf(s, f)!;
    expect(m.sigma).toBeLessThan(0.055);
    expect(m.value).toBeCloseTo(2 * a.truth.pole.r, 1);
  });
  it("widens the interval when photos contradict each other", () => {
    const a = simulate(rng(6)), f = structuredClone(a.project.features[0]);
    const before = solve(a.project);
    f.obs.p1.pts = f.obs.p1.pts.map(([x, y]) => [x + 9, y]);
    const after = solve({ ...a.project, features: [f] });
    if ("error" in before || "error" in after) throw new Error("unsolved");
    expect(sizeOf(after, f)!.sigma).toBeGreaterThan(2 * sizeOf(before, f)!.sigma);
  });
});
