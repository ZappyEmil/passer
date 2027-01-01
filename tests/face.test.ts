/** Things and what sits on them: do the intervals hold, and do the numbers survive the trip out? */
import { describe, expect, it } from "vitest";
import { briefMarkdown, briefSCAD, makeBrief } from "../src/cad/brief";
import { briefDXF, drawingSVG, numbersCSV, numbersJS, numbersPython, rows } from "../src/cad/drawing";
import { localOf } from "../src/core/face";
import type { Project } from "../src/core/model";
import { sizeKeys, sizeOf, solve, type SizeKey, type Solution } from "../src/core/solve";
import { addThing, rng, simulate } from "./sim";

const solved = (pr: Project): Solution => {
  const s = solve(pr);
  if ("error" in s) throw new Error(s.error);
  return s;
};

describe("things", () => {
  it.each([["four photos", {}, {}], ["two photos", { photos: 2 }, {}], ["rounded edges, sheet not checked", { checked: false }, { soft: true }]] as const)("holds the real sizes inside the interval: %s", (_, o, t) => {
    const hit: Record<string, number[]> = {}, gap = rng(31);
    // The photos see the edge of the front against the paper. The thing itself is thicker than that by the
    // paper under the sheet's own plane (0.1 mm flat, more when it curls) and by how far the edge is rounded.
    const unseen = () => gap.r(0.1, "soft" in t ? 1.4 : 0.7);
    for (let i = 0; i < 60; i++) {
      const S = simulate(rng(900 + i * 7), o), T = addThing(S, rng(70000 + i * 13), t), s = solved(T.project);
      const under = unseen();
      for (const f of T.project.features) {
        const g = f.id === "thing" ? T.thing : f.id === "screen" ? T.screen : null, P = g ?? T.button, c = localOf(T.thing, P.p), e = g ? [g.w / 2, g.h / 2] : [0, 0];
        const real: Partial<Record<SizeKey, number>> = {
          d: 2 * T.button.r, w: g?.w, h: g?.h, r: g?.r, z: P.p[2] + under,
          left: T.thing.w / 2 + c[0] - e[0], right: T.thing.w / 2 - c[0] - e[0], top: T.thing.h / 2 - c[1] - e[1], bottom: T.thing.h / 2 + c[1] - e[1],
        };
        for (const k of sizeKeys(f)) {
          const m = sizeOf(s, f, k, T.project)!;
          (hit[`${f.id} ${k}`] ??= []).push(+(Math.abs(m.value - real[k]!) <= 1.96 * m.sigma));
        }
      }
    }
    const all = Object.values(hit).flat();
    expect(all.reduce((a, b) => a + b) / all.length).toBeGreaterThan(0.93);
    for (const [k, h] of Object.entries(hit)) expect(h.reduce((a, b) => a + b) / h.length, k).toBeGreaterThan(0.85);
  }, 120000);

  const S = simulate(rng(5), {}), T = addThing(S, rng(6));
  it("lets a caliper settle one side, and never widens the others", () => {
    const before = solved(T.project), f = T.project.features.find((q) => q.id === "thing")!;
    const g = { ...f, readings: { w: { value: T.thing.w, sigma: 0.05, by: "caliper" as const } } };
    const pr = { ...T.project, features: T.project.features.map((q) => (q.id === "thing" ? g : q)) }, after = solved(pr);
    expect(sizeOf(after, g, "w", pr)!.sigma).toBeLessThan(0.06);
    expect(sizeOf(after, g, "h", pr)!.sigma).toBeLessThanOrEqual(sizeOf(before, f, "h", T.project)!.sigma * 1.05);
  });

  it("writes the same numbers in every format", () => {
    const pr = { ...T.project, features: T.project.features.map((f) => (f.id === "screen" ? { ...f, name: "Æ <screen> & \"co\"" } : f)) };
    const b = makeBrief(pr, solved(pr)), R = rows(b);
    expect(new Set(R.map((r) => r.name)).size).toBe(R.length);
    for (const r of R) {
      expect(r.name).toMatch(/^[a-z][a-z0-9_]*$/);
      for (const out of [numbersPython(b), numbersJS(b), briefSCAD(b)]) expect(out).toContain(`${r.name} = ${r.q.value}`);
      expect(numbersCSV(b)).toContain(`${r.q.value},${r.q.plusMinus}`);
    }
    expect(briefMarkdown(b)).toContain("in the site frame");
    for (const o of [{}, { file: true }, { detail: "screen", key: "left" }, { detail: "button", key: "d" }]) {
      const svg = drawingSVG(b.things[0], o);
      expect(svg).not.toMatch(/NaN|undefined|<screen>/);
      expect(svg.match(/<g /g)?.length).toBe(svg.match(/<\/g>/g)?.length);
    }
    const dxf = briefDXF(b).split("\n");
    expect(dxf.length % 2).toBe(1);
    expect(dxf.filter((l) => l === "CIRCLE")).toHaveLength(1);
    expect(dxf.filter((l) => l === "LINE").length).toBe(8);
  });
});
