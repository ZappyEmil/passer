/**
 * Writes public/samples/<scene>/project.json: the strokes a person would draw on
 * the sample photos. Generated from the known geometry plus a few pixels of
 * clumsiness, then never touched again. The app snaps them like any live stroke.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { centre, project, type Intrinsics, type Pose } from "../../src/core/camera";
import { add, cross, dot, norm, scale, sub, unit, type Vec2, type Vec3 } from "../../src/core/linalg";
import type { Stroke } from "../../src/core/strokes";
import type { Spec } from "../../src/cad/spec";
import type { Feature, Dimension } from "../../src/core/model";
import { rng } from "../../tests/sim";

const R = rng(2027);
const shaky = (p: Vec2, px = 3): Vec2 => [Math.round(p[0] + R.n() * px), Math.round(p[1] + R.n() * px)];

interface Sample {
  title: string; story: string; features: Omit<Feature, "obs">[]; dims: Dimension[]; spec: Partial<Spec>;
  check: { x: number; y: number }; wall: boolean; strokes: Stroke[]; truth: Record<string, number>;
}
const load = (s: string) => JSON.parse(readFileSync(`public/samples/${s}/truth.json`, "utf8")) as { K: Intrinsics; shots: { file: string; pose: Pose }[] };
const save = (s: string, d: Sample) => writeFileSync(`public/samples/${s}/project.json`, JSON.stringify(d, null, 1));

{
  const { K, shots } = load("pole");
  const d = unit([Math.sin((0.5 * Math.PI) / 180), 1, 0] as Vec3), P: Vec3 = [148, 0, 61], r = 21.2;
  const strokes = [0, 2].map((i): Stroke => {
    const q = shots[i].pose, e = centre(q);
    const at = (t: number, k: number) => {
      const c = add(P, scale(d, t)), v = sub(e, c), a = Math.asin(r / norm(cross(v, d)));
      const to = unit(sub(v, scale(d, dot(v, d))));
      return shaky(project(K, q, add(c, add(scale(unit(cross(d, v)), k * r * Math.cos(a)), scale(to, r * Math.sin(a))))));
    };
    return { feature: "post", photo: shots[i].file, a: at(-140, -1), b: at(150, -1), c: at(-140, 1), d: at(150, 1) };
  });
  save("pole", {
    title: "Handrail post", story: "Hang a helmet on a steel post without drilling.",
    features: [{ id: "post", kind: "pole", name: "Post", hue: 0 }], dims: [], wall: true,
    check: { x: 100, y: 150 }, strokes,
    spec: { grip: "clamp", carry: "hook", on: ["post"], along: -38, turn: 0, reach: 6, load: 1.5 },
    truth: { post: 42.4 },
  });
}
{
  const { K, shots } = load("wall");
  const hole = (id: string, x: number, y: number, i: number): Stroke => ({
    feature: id, photo: shots[i].file, a: shaky(project(K, shots[i].pose, [x, y, 0]), 1.6), b: shaky(project(K, shots[i].pose, [x + 4.1, y, 0]), 1),
  });
  const q = shots[1].pose;
  save("wall", {
    title: "Two old screw holes", story: "Reuse the holes, stay clear of the light switch.",
    features: [
      { id: "upper", kind: "hole", name: "Upper hole", hue: 1 }, { id: "lower", kind: "hole", name: "Lower hole", hue: 2 },
      { id: "switch", kind: "block", name: "Light switch", hue: 3, depth: 12 },
    ],
    dims: [{ id: "pitch", a: "upper", b: "lower", name: "Hole spacing" }], wall: true,
    check: { x: 100, y: 150 },
    strokes: [
      hole("upper", 152, 41.6, 1), hole("lower", 149.2, -50.8, 1),
      { feature: "switch", photo: shots[1].file, a: shaky(project(K, q, [-236, 105, 11.5])), b: shaky(project(K, q, [-155, 24, 11.5])) },
    ],
    spec: { grip: "plate", carry: "tray", on: ["upper", "lower"], reach: 0, load: 1, tray: { w: 78, d: 22, h: 60 } },
    truth: { upper: 8.2, lower: 8.2, pitch: 92.442 },
  });
}
{
  const { K, shots } = load("desk");
  const line = (id: string, z: number, i: number): Stroke => ({
    feature: id, photo: shots[i].file,
    a: shaky(project(K, shots[i].pose, [-95, -176, z])), b: shaky(project(K, shots[i].pose, [115, -176, z])),
  });
  save("desk", {
    title: "Table edge", story: "Headphone hook that clamps on, no screws in the oak.",
    features: [{ id: "top", kind: "edge", name: "Top edge", hue: 4 }, { id: "under", kind: "edge", name: "Lower edge", hue: 5 }],
    dims: [{ id: "thick", a: "top", b: "under", name: "Thickness" }], wall: true,
    check: { x: 100, y: 150 }, strokes: [1, 3].flatMap((i) => [line("top", 0, i), line("under", -27.4, i)]),
    spec: { grip: "clip", carry: "hook", on: ["top", "under"], along: 30, reach: 6, load: 0.5, hook: { depth: 44, lip: 14, width: 26 } },
    truth: { thick: 27.4 },
  });
}
