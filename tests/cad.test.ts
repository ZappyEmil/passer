import { beforeAll, describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { parseSTL, plate, to3MF, toSTL } from "../src/cad/export";
import { strength } from "../src/cad/fit";
import { buildGauge } from "../src/cad/gauge";
import { arena, fromMesh, loadKernel } from "../src/cad/kernel";
import { buildPart } from "../src/cad/parts";
import { within } from "../src/cad/site";
import { CARRIES, DEFAULT_SPEC, GRIPS, type CarryKind, type GripInput, type GripKind, type Spec } from "../src/cad/spec";

beforeAll(async () => void (await loadKernel()));
const SITE: Record<GripKind, GripInput> = {
  clamp: { d: 42.4, u: 0.4 }, saddle: { d: 42.4, u: 2 }, plate: { holes: [[1, 46], [-1, -46]], u: 0.4 }, pad: { u: 0.5 }, clip: { t: 27.4, u: 0.4 },
};
const combos = (Object.keys(GRIPS) as GripKind[]).flatMap((g) => (Object.keys(CARRIES) as CarryKind[]).filter((c) => g !== "clip" || ["hook", "mount"].includes(c)).map((c) => [g, c] as const));
const spec = (g: GripKind, c: CarryKind, more: Partial<Spec> = {}): Spec => ({ ...structuredClone(DEFAULT_SPEC), grip: g, carry: c, ...more });

describe("parts", () => {
  it.each(combos)("%s with %s is solid, in one piece per body, and stands on the bed", (g, c) => {
    const p = buildPart(spec(g, c), SITE[g]);
    for (const b of plate(p.bodies)) {
      arena(() => {
        const m = fromMesh(b);
        expect(m.status()).toBe("NoError");
        expect(m.decompose()).toHaveLength(1);
        expect(m.volume()).toBeGreaterThan(500);
      });
      let low = Infinity;
      for (let i = 2; i < b.pos.length; i += 3) low = Math.min(low, b.pos[i]);
      expect(low).toBeCloseTo(0, 3);
    }
  });
  it("accepts the whole interval, and more when the measurement is worse", () => {
    const tight = buildPart(spec("clamp", "hook"), { d: 42.4, u: 0.3 }).windows[0], loose = buildPart(spec("clamp", "hook"), { d: 42.4, u: 1.2 }).windows[0];
    expect(tight.lo).toBeLessThan(42.1);
    expect(tight.hi).toBeGreaterThan(42.7);
    expect(loose.hi - loose.lo).toBeGreaterThan(tight.hi - tight.lo);
  });
  it("gets stronger with thicker walls and weaker with more load", () => {
    const f = (s: Spec) => strength(s, buildPart(s, SITE.clamp)).factor;
    expect(f(spec("clamp", "hook", { wall: 8 }))).toBeGreaterThan(f(spec("clamp", "hook", { wall: 4 })));
    expect(f(spec("clamp", "hook", { load: 5 }))).toBeLessThan(f(spec("clamp", "hook", { load: 1 })));
  });
});

describe("files", () => {
  it("writes an STL that reads back with the same volume", () => {
    const b = plate(buildPart(spec("plate", "tray"), SITE.plate).bodies), back = parseSTL(toSTL(b));
    arena(() => expect(fromMesh(back).volume()).toBeCloseTo(b.reduce((t, q) => t + fromMesh(q).volume(), 0), -1));
  });
  it("writes a 3MF with one object per piece", () => {
    const b = plate(buildPart(spec("clamp", "hook"), SITE.clamp).bodies), z = unzipSync(to3MF(b, "Clamp & hook", "a < b"));
    const xml = strFromU8(z["3D/3dmodel.model"]);
    expect(Object.keys(z)).toContain("[Content_Types].xml");
    expect(xml.match(/<object /g)).toHaveLength(b.length);
    expect(xml).toContain("Clamp &amp; hook");
    expect(xml).toContain('unit="millimeter"');
  });
});

describe("taper gauge", () => {
  it.each([["outside", 42.5, 0.4], ["hole", 8, 0.3]] as const)("%s covers the interval and is solid", (k, d, u) => {
    const g = buildGauge(k, d, u);
    expect(g.from).toBeLessThanOrEqual(d - u);
    expect(g.to).toBeGreaterThanOrEqual(d + u);
    arena(() => expect(fromMesh(g).decompose()).toHaveLength(1));
  });
});

it("fit probability behaves at the edges", () => {
  expect(within(0, 10, 5, 0.1)).toBeCloseTo(1, 6);
  expect(within(0, 5, 5, 1)).toBeCloseTo(0.5, 3);
  expect(within(6, 9, 1, 0.1)).toBeCloseTo(0, 6);
});
