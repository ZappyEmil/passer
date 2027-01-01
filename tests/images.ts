import { readFileSync } from "node:fs";
import jpeg from "jpeg-js";
import { detectMarkers } from "../src/core/detect";
import { toGray, type Gray } from "../src/core/image";
import type { Project } from "../src/core/model";
import type { Stroke } from "../src/core/strokes";

export const readGray = (path: string): Gray => {
  const j = jpeg.decode(readFileSync(path), { useTArray: true, maxMemoryUsageInMB: 1024 });
  return toGray(j.data, j.width, j.height);
};

export function loadSample(name: string) {
  const dir = `public/samples/${name}`;
  const p = JSON.parse(readFileSync(`${dir}/project.json`, "utf8"));
  const t = JSON.parse(readFileSync(`${dir}/truth.json`, "utf8"));
  const images = new Map<string, Gray>();
  const photos = t.shots.map((s: { file: string; f35: number }) => {
    const g = readGray(`${dir}/${s.file}`);
    images.set(s.file, g);
    return { id: s.file, name: s.file, w: g.w, h: g.h, f35: s.f35, markers: detectMarkers(g) };
  });
  const project: Project = { name: p.title, target: "sheet", check: p.check, photos, features: p.features.map((f: object) => ({ ...f, obs: {} })), dims: p.dims, wall: p.wall };
  return { project, strokes: p.strokes as Stroke[], images, truth: p.truth as Record<string, number>, spec: p.spec, t };
}
