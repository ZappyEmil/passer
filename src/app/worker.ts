/// <reference lib="webworker" />
/** All heavy work: reading photos, solving, building parts. Keeps the page responsive. */
import wasmUrl from "manifold-3d/manifold.wasm?url";
import { BufferAttribute, BufferGeometry } from "three";
import type { Face } from "../core/face";
import { toCreasedNormals } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { makeBrief } from "../cad/brief";
import { checkPart } from "../cad/check";
import { parseSTL, plate, to3MF, toSTL } from "../cad/export";
import { assemble, partName, testSlice } from "../cad/assemble";
import type { Check, strength } from "../cad/fit";
import { buildGauge } from "../cad/gauge";
import { loadKernel, type MeshData } from "../cad/kernel";
import type { Body, Part } from "../cad/parts";
import type { Spec } from "../cad/spec";
import { advise } from "../core/advise";
import { detectMarkers } from "../core/detect";
import { halve, toGray, type Gray } from "../core/image";
import type { Vec2 } from "../core/linalg";
import { mark, type MarkInput } from "../core/marking";
import { solveAndSpread } from "../core/mark";
import type { Feature, Photo, Project } from "../core/model";
import { distanceBetween, geometryAt, intrinsicsOf, poseOf, restSigma, sizeFn, sizeOf, type SizeKey, type Solution } from "../core/solve";
import { replay, type Stroke } from "../core/strokes";
import { focal35 } from "./exif";

const images = new Map<string, Gray>();
const kernel = loadKernel(() => wasmUrl);
const MAX = 4200, SHOW = 2048;

export interface Shape {
  pos: Float32Array;
  nor: Float32Array;
  toMount: number[];
  name: string;
}

const shade = (m: MeshData): { pos: Float32Array; nor: Float32Array } => {
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(m.pos, 3));
  g.setIndex(new BufferAttribute(m.tri, 1));
  const c = toCreasedNormals(g, 0.55);
  return { pos: c.attributes.position.array as Float32Array, nor: c.attributes.normal.array as Float32Array };
};

export interface Design {
  shapes: Shape[];
  part: Omit<Part, "bodies"> & { bodies: Omit<Body, "pos" | "tri" | "toMount">[] };
  checks: Check[];
  strength: ReturnType<typeof strength> | null;
  /** grams, at a typical 40 % infill */
  grams: number;
}

const api = {
  async addPhoto(id: string, file: Blob, name: string): Promise<{ photo: Photo; show: ImageBitmap }> {
    const f35 = focal35(await file.slice(0, 262144).arrayBuffer());
    let bmp: ImageBitmap;
    try {
      bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch {
      throw new Error(`${name} could not be opened. Use JPEG, PNG or WebP. On iPhone, choose "Most Compatible" under Camera > Formats.`);
    }
    const k = Math.min(1, MAX / Math.max(bmp.width, bmp.height));
    const w = Math.round(bmp.width * k), h = Math.round(bmp.height * k);
    const c = new OffscreenCanvas(w, h), g = c.getContext("2d", { willReadFrequently: true })!;
    g.drawImage(bmp, 0, 0, w, h);
    const gray = toGray(g.getImageData(0, 0, w, h).data, w, h);
    images.set(id, gray);
    const q = Math.min(1, SHOW / Math.max(w, h));
    const show = await createImageBitmap(bmp, { resizeWidth: Math.round(w * q), resizeHeight: Math.round(h * q), resizeQuality: "high" });
    bmp.close();
    return { photo: { id, name, w, h, ...(f35 ? { f35 } : {}), markers: detectMarkers(gray) }, show };
  },
  dropPhoto(id: string) {
    images.delete(id);
  },
  /** rough focus measure, to warn about shaky shots */
  sharpness(id: string): number {
    let g = images.get(id)!;
    while (Math.max(g.w, g.h) > 1400) g = halve(g);
    let s = 0, n = 0;
    for (let y = 2; y < g.h - 2; y += 2)
      for (let x = 2; x < g.w - 2; x += 2) {
        const i = y * g.w + x, d = g.data;
        s += (4 * d[i] - d[i - 1] - d[i + 1] - d[i - g.w] - d[i + g.w]) ** 2;
        n++;
      }
    return s / n;
  },
  solve: (pr: Project) => solveAndSpread(pr, images),
  replay: (pr: Project, strokes: Stroke[]) => replay(pr, strokes, images),
  mark(kind: Feature["kind"], photo: string, s: Solution | null, m: MarkInput, reach: number, host: Face | null) {
    const img = images.get(photo)!;
    return mark(kind, img, s ? intrinsicsOf(s.params) : null, s ? poseOf(s, photo) : null, m, reach, host);
  },
  advise(pr: Project, s: Solution, a: string, b: string | null, key: SizeKey) {
    const f = pr.features.find((q) => q.id === a)!, ka = s.slots.get(a)!;
    if (!b) {
      const m = sizeOf(s, f, key, pr)!;
      // what no photo can settle: how the thing and the sheet lie on the table
      const floor = key === "z" ? restSigma(f) : 0;
      return advise(pr, s, f, sizeFn(s, pr, f, key)!, key === "d" || (key === "z" && m.value < 60), ["d", "w", "h", "z"].includes(key), floor);
    }
    const g = pr.features.find((q) => q.id === b)!, kb = s.slots.get(b)!;
    return advise(pr, s, f, (p) => distanceBetween(geometryAt(p, f, ka), geometryAt(p, g, kb)), f.kind === "edge" && g.kind === "edge");
  },
  async design(pr: Project, s: Solution, spec: Spec): Promise<Design | { error: string }> {
    await kernel;
    const r = assemble(pr, s, spec);
    if ("error" in r) return r;
    const { bodies, ...rest } = r.part;
    return {
      shapes: bodies.map((b) => ({ ...shade(b), toMount: b.toMount, name: b.name })),
      part: { ...rest, bodies: bodies.map(({ name, volume, size }) => ({ name, volume, size })) },
      checks: r.checks, strength: r.strength,
      grams: bodies.reduce((t, b) => t + b.volume, 0) * 1.25e-3 * 0.62,
    };
  },
  async partFile(pr: Project, s: Solution, spec: Spec, kind: "stl" | "3mf", test = false): Promise<Uint8Array> {
    await kernel;
    const r = assemble(pr, s, spec);
    if ("error" in r) throw new Error(r.error);
    const b = plate(test ? testSlice(r.part) : r.part.bodies);
    return kind === "stl" ? toSTL(b) : to3MF(b, `${pr.name}: ${partName(spec)}${test ? " (test slice)" : ""}`, r.part.windows.map((w) => `${w.label} ${w.lo.toFixed(1)}-${w.hi.toFixed(1)} mm`).join("; "));
  },
  async gauge(kind: "outside" | "hole", size: number, u: number) {
    await kernel;
    const g = buildGauge(kind, size, u);
    const { pos, tri, ...info } = g;
    return { ...info, file: to3MF([{ ...g, name: "Taper gauge" }], "Passer taper gauge", `${info.from}-${info.to} mm`), ...shade({ pos, tri }) };
  },
  brief: (pr: Project, s: Solution) => makeBrief(pr, s),
  async checkFile(pr: Project, s: Solution, file: Uint8Array, around?: string) {
    await kernel;
    const mesh = parseSTL(file);
    const brief = makeBrief(pr, s), f = brief.things.find((t) => t.id === around)?.frame;
    return { report: checkPart(brief, mesh, around), ...shade(mesh), at: f ? [...f.x, 0, ...f.y, 0, ...f.z, 0, ...f.origin, 1] : null };
  },
};
export type Api = typeof api;
export type { Vec2 };

self.onmessage = async (e: MessageEvent<{ id: number; fn: keyof Api; args: unknown[] }>) => {
  const { id, fn, args } = e.data;
  try {
    const r = await (api[fn] as (...a: unknown[]) => unknown)(...args);
    const moved = r && typeof r === "object" && "show" in r ? [(r as { show: ImageBitmap }).show] : [];
    self.postMessage({ id, ok: r }, moved);
  } catch (x) {
    self.postMessage({ id, err: (x as Error).message });
  }
};
