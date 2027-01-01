/** Photos and rough strokes in, site brief out, without a browser. */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import jpeg from "jpeg-js";
import { focal35 } from "../app/exif";
import { makeBrief, type Brief } from "../cad/brief";
import { detectMarkers } from "../core/detect";
import { toGray, type Gray } from "../core/image";
import type { Dimension, Feature, Photo, Project } from "../core/model";
import { replay, type Stroke } from "../core/strokes";
import type { ScaleCheck } from "../core/target";

export interface Job {
  name?: string;
  /** JPEG paths, relative to the job file. Strokes refer to them by the same string. */
  photos: string[];
  /** what a ruler says about the 100 mm and 150 mm lines on the sheet */
  check?: ScaleCheck;
  /** the surface behind the sheet is solid (default true) */
  wall?: boolean;
  features: Pick<Feature, "id" | "kind" | "name" | "depth" | "flush" | "reading" | "on" | "soft" | "readings">[];
  distances?: Dimension[];
  strokes: Stroke[];
}

export function measurePhotos(file: string): { brief: Brief; problems: string[] } {
  const job = JSON.parse(readFileSync(file, "utf8")) as Job;
  if (!Array.isArray(job.photos) || !Array.isArray(job.features) || !Array.isArray(job.strokes)) throw new Error(`${file} needs photos, features and strokes.`);
  for (const f of job.features) {
    const host = f.on === undefined ? null : job.features.find((q) => q.id === f.on);
    if (host === undefined || (host && (host.kind !== "face" || host.on))) throw new Error(`${f.id} is "on" ${f.on}, which is not a thing in this job.`);
  }
  const images = new Map<string, Gray>();
  const photos = job.photos.map((p): Photo => {
    const buf = readFileSync(resolve(dirname(file), p));
    const j = jpeg.decode(buf, { useTArray: true, maxMemoryUsageInMB: 2048 }), g = toGray(j.data, j.width, j.height);
    images.set(p, g);
    const f35 = focal35(Uint8Array.from(buf.subarray(0, 262144)).buffer);
    return { id: p, name: p, w: g.w, h: g.h, ...(f35 ? { f35 } : {}), markers: detectMarkers(g) };
  });
  const pr: Project = {
    name: job.name ?? "Site", target: "sheet", wall: job.wall ?? true, photos, ...(job.check ? { check: job.check } : {}),
    features: job.features.map((f, i) => ({ ...f, hue: i % 6, obs: {} })), dims: job.distances ?? [],
  };
  const { project, result } = replay(pr, job.strokes, images);
  if ("error" in result) throw new Error(result.error);
  return {
    brief: makeBrief(project, result),
    problems: [
      ...result.lost.map((l) => `${l.id}: ${l.why}`),
      ...[...result.failed].map(([id, why]) => `${project.features.find((f) => f.id === id)!.name}: ${why}`),
    ],
  };
}
