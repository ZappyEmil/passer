/**
 * Regenerates the numbers on the method page: npm run bench
 * 1. Monte Carlo: does the 95 % interval hold the true size 95 % of the time?
 * 2. The rendered sample photos, through the whole pipeline, against the modelled sizes.
 * 3. A real photograph of a printed board: marker sides measured with the other markers as the ruler.
 */
import { writeFileSync } from "node:fs";
import { dimensionOf, distanceBetween, geometryAt, measure, SIZE_NAMES, sizeKeys, sizeOf, solve, type Measured, type SizeKey, type Solution } from "../src/core/solve";
import { norm, sub } from "../src/core/linalg";
import { replay } from "../src/core/strokes";
import { loadSample } from "../tests/images";
import { localOf } from "../src/core/face";
import { boardSides } from "../tests/board";
import { addThing, rng, simulate, type SimOpts } from "../tests/sim";

const N = Number(process.argv[2] ?? 400);
const r2 = (v: number, k = 100) => Math.round(v * k) / k;
const median = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];

interface Hit { u: number; e: number }
function run(o: SimOpts, n = N) {
  const out: Record<string, Hit[]> = { pole: [], hole: [], spacing: [], thickness: [] };
  let refused = 0;
  for (let i = 0; i < n; i++) {
    const S = simulate(rng(90001 + i * 13), o), s = solve(S.project);
    if ("error" in s) {
      refused += 4;
      continue;
    }
    const F = (id: string) => S.project.features.find((f) => f.id === id)!;
    const G = (p: Float64Array, id: string) => geometryAt(p, F(id), (s as Solution).slots.get(id)!);
    const put = (k: string, ids: string[], m: () => Measured | null, t: number) => {
      if (ids.some((q) => !s.slots.has(q))) return void refused++;
      const v = m()!;
      out[k].push({ u: 1.96 * v.sigma, e: v.value - t });
    };
    put("pole", ["pole"], () => sizeOf(s, F("pole")), 2 * S.truth.pole.r);
    put("hole", ["hole"], () => sizeOf(s, F("hole")), 2 * S.truth.hole.r);
    put("spacing", ["hole", "hole2"], () => measure(s, (p) => distanceBetween(G(p, "hole"), G(p, "hole2"))), norm(sub(S.truth.hole.p, S.truth.hole2.p)));
    put("thickness", ["edge1", "edge2"], () => measure(s, (p) => distanceBetween(G(p, "edge1"), G(p, "edge2"))), S.truth.thick * Math.hypot(S.truth.edge1.d[0], S.truth.edge1.d[2]));
  }
  return { out, refused };
}

/** Things: a box-shaped gadget with a screen and a button on its front, tapped and traced. */
function things(o: SimOpts, t: Parameters<typeof addThing>[2], n = N) {
  const out: Record<string, Hit[]> = { size: [], thickness: [], radius: [], detail: [], place: [] }, gap = rng(77);
  let refused = 0;
  for (let i = 0; i < n; i++) {
    const S = simulate(rng(50001 + i * 13), o), T = addThing(S, rng(60001 + i * 17), t), s = solve(T.project);
    // the paper under the sheet's own plane and the rounding of the front edge: real, and invisible in a photo
    const under = gap.r(0.1, t?.soft ? 1.4 : 0.7);
    for (const f of T.project.features) {
      if ("error" in s || s.failed.has(f.id)) {
        refused += sizeKeys(f).length;
        continue;
      }
      const g = f.id === "thing" ? T.thing : f.id === "screen" ? T.screen : null, P = g ?? T.button, c = localOf(T.thing, P.p), e = g ? [g.w / 2, g.h / 2] : [0, 0];
      const real: Partial<Record<SizeKey, number>> = {
        d: 2 * T.button.r, w: g?.w, h: g?.h, r: g?.r, z: P.p[2] + under,
        left: T.thing.w / 2 + c[0] - e[0], right: T.thing.w / 2 - c[0] - e[0], top: T.thing.h / 2 - c[1] - e[1], bottom: T.thing.h / 2 + c[1] - e[1],
      };
      for (const k of sizeKeys(f)) {
        const m = sizeOf(s, f, k, T.project)!;
        out[k === "z" ? "thickness" : k === "r" ? "radius" : f.on ? (["w", "h", "d"].includes(k) ? "detail" : "place") : "size"].push({ u: 1.96 * m.sigma, e: m.value - real[k]! });
      }
    }
  }
  const all = Object.values(out).flat();
  return { covered: r2(cover(all), 1000), n: all.length, refused, kinds: Object.fromEntries(Object.entries(out).map(([k, h]) => [k, { covered: r2(cover(h), 1000), pm: r2(median(h.map((q) => q.u))) }])) };
}
const cover = (h: Hit[]) => h.filter((q) => Math.abs(q.e) <= q.u).length / h.length;

const setups: [string, SimOpts][] = [
  ["4 photos, sheet checked", {}],
  ["2 photos", { photos: 2 }],
  ["3 photos, no lens data in the file", { photos: 3, exif: false }],
  ["4 photos, sheet not checked", { checked: false }],
  ["5 photos, wide steps", { photos: 5, spread: 45 }],
];
const coverage = setups.map(([name, o]) => {
  const { out, refused } = run(o), all = Object.values(out).flat();
  return { name, covered: r2(cover(all), 1000), n: all.length, refused, pole: r2(median(out.pole.map((q) => q.u))), kinds: Object.fromEntries(Object.entries(out).map(([k, h]) => [k, r2(cover(h), 1000)])) };
});
const scatter = [run({}, 90), run({ checked: false }, 90)].flatMap((r) => r.out.pole).map((q) => [r2(q.u), r2(Math.abs(q.e))]);
const photos = [2, 3, 4, 5, 6, 8].map((n) => ({ n, checked: r2(median(run({ photos: n }, 120).out.pole.map((q) => q.u))), unchecked: r2(median(run({ photos: n, checked: false }, 120).out.pole.map((q) => q.u))) }));

const gadgets = ([["4 photos, sheet checked", {}, {}], ["2 photos", { photos: 2 }, {}], ["4 photos, rounded edges", {}, { soft: true }], ["4 photos, sheet not checked", { checked: false }, {}]] as [string, SimOpts, Parameters<typeof addThing>[2]][])
  .map(([name, o, t]) => ({ name, ...things(o, t, Math.min(N, 200)) }));

const samples = ["display", "pole", "wall", "desk"].flatMap((n) => {
  const S = loadSample(n), { project, result } = replay(S.project, S.strokes, S.images);
  if ("error" in result) throw new Error(result.error);
  return [...project.features.flatMap((f) => sizeKeys(f).map((k, i) => ({ id: i ? `${f.id}:${k}` : f.id, name: f.kind === "face" || f.on ? `${f.name}, ${SIZE_NAMES[k]}` : f.name, m: sizeOf(result, f, k, project) }))), ...project.dims.map((d) => ({ id: d.id, name: d.name, m: dimensionOf(result, project, d) }))]
    .filter((q) => q.m && S.truth[q.id] !== undefined)
    .map((q) => ({ scene: S.project.name, name: q.name, value: r2(q.m!.value), pm: r2(1.96 * q.m!.sigma), truth: r2(S.truth[q.id], 1000) }));
});
const sides = boardSides();
const real = { markers: sides.length / 4, sides: sides.length, mean: r2(sides.reduce((a, b) => a + b, 0) / sides.length, 1000), sd: r2(Math.sqrt(sides.reduce((a, b) => a + (b - 20) ** 2, 0) / sides.length), 1000), worst: r2(Math.max(...sides.map((v) => Math.abs(v - 20))), 1000) };

writeFileSync("src/method/bench.json", JSON.stringify({ runs: N, coverage, gadgets, scatter, photos, samples, real }, null, 1) + "\n");
console.table(coverage.map(({ kinds, ...c }) => ({ ...c, ...kinds })));
console.table(gadgets.map(({ kinds, ...c }) => ({ ...c, ...Object.fromEntries(Object.entries(kinds).map(([k, v]) => [k, `${v.covered} ±${v.pm}`])) })));
console.table(photos);
console.table(samples);
console.log(real);
