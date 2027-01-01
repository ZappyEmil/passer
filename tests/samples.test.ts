/** The sample photos, from pixels to sizes, against what was modelled. */
import { beforeAll, describe, expect, it } from "vitest";
import { makeBrief, type Brief } from "../src/cad/brief";
import { checkPart } from "../src/cad/check";
import { fitProbability } from "../src/cad/fit";
import { loadKernel } from "../src/cad/kernel";
import { mul4 } from "../src/cad/mat4";
import { assemble, kitOffers } from "../src/cad/assemble";
import { frameM4, options } from "../src/cad/site";
import { DEFAULT_SPEC, type Spec } from "../src/cad/spec";
import { dimensionOf, sizeOf, type SizeKey, type Solution } from "../src/core/solve";
import type { Project } from "../src/core/model";
import { replay } from "../src/core/strokes";
import { loadSample } from "./images";

beforeAll(async () => void (await loadKernel()));

/** All bodies of a part as one mesh in the site frame. */
function placed(pr: Project, s: Solution, spec: Spec) {
  const m = assemble(pr, s, spec);
  if ("error" in m) throw new Error(m.error);
  const part = m.part, pos: number[] = [], tri: number[] = [];
  for (const b of part.bodies) {
    const M = mul4(frameM4(m.frame), b.toMount), o = pos.length / 3;
    for (let i = 0; i < b.pos.length; i += 3) for (let k = 0; k < 3; k++) pos.push(M[k] * b.pos[i] + M[4 + k] * b.pos[i + 1] + M[8 + k] * b.pos[i + 2] + M[12 + k]);
    for (const t of b.tri) tri.push(t + o);
  }
  return { m, part, mesh: { pos: Float32Array.from(pos), tri: Uint32Array.from(tri) } };
}

describe.each(["pole", "wall", "desk", "display"])("sample %s", (name) => {
  let pr: Project, s: Solution, truth: Record<string, number>, spec: Spec, brief: Brief;
  beforeAll(() => {
    const S = loadSample(name), r = replay(S.project, S.strokes, S.images);
    if ("error" in r.result) throw new Error(r.result.error);
    pr = r.project;
    s = r.result;
    truth = S.truth;
    spec = { ...structuredClone(DEFAULT_SPEC), ...S.spec };
    brief = makeBrief(pr, s);
  });
  it("holds every real size inside its interval, and the interval is useful", () => {
    let n = 0;
    for (const [key, t] of Object.entries(truth)) {
      const [id, k] = key.split(":"), f = pr.features.find((q) => q.id === id), d = pr.dims.find((q) => q.id === id);
      const m = f ? sizeOf(s, f, k as SizeKey, pr) : d ? dimensionOf(s, pr, d) : null;
      if (!m) continue;
      n++;
      expect(Math.abs(m.value - t), key).toBeLessThanOrEqual(1.96 * m.sigma);
      expect(1.96 * m.sigma, key).toBeLessThan(name === "display" ? 0.9 : 0.6);
    }
    expect(n).toBeGreaterThan(0);
  });
  it("finds the marked features in photos nobody touched", () => {
    for (const f of pr.features.filter((q) => q.kind !== "block")) expect(Object.keys(f.obs).length, f.name).toBeGreaterThanOrEqual(3);
  });
  it("offers a grip that suits what was measured", () => {
    if (name === "display") expect(kitOffers(pr, s)[0].kits).toContain("case");
    else expect(options(pr, s)[0].grip).toBe({ pole: "clamp", wall: "plate", desk: "clip" }[name]);
  });
  it("designs a part that should fit and passes the independent check", () => {
    const { m, mesh } = placed(pr, s, spec);
    expect(fitProbability(m.checks)).toBeGreaterThan(0.9);
    // the ribs in a case press on the thing on purpose
    if (name === "display") return;
    const r = checkPart(brief, mesh);
    expect(r.findings.filter((f) => f.verdict !== "clear")).toEqual([]);
    expect(r.watertight).toBe(true);
  });
  it("describes the site for other tools", () => {
    expect(brief.features).toHaveLength(pr.features.length);
    expect(JSON.parse(JSON.stringify(brief))).toEqual(brief);
    expect(brief.attach.length + brief.things.length).toBeGreaterThan(0);
  });
});

it("catches a part that runs into the pole", () => {
  const S = loadSample("pole"), r = replay(S.project, S.strokes, S.images);
  if ("error" in r.result) throw new Error(r.result.error);
  const spec: Spec = { ...structuredClone(DEFAULT_SPEC), grip: "pad", on: [], along: 148, up: 0, reach: 40 };
  const { mesh } = placed(r.project, r.result, spec);
  const rep = checkPart(makeBrief(r.project, r.result), mesh);
  expect(rep.ok).toBe(false);
  expect(rep.findings.find((f) => f.feature === "Post")!.verdict).toBe("collides");
});
