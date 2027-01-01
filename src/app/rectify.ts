/** The front of a thing as if the camera had looked straight at it, from the photo that saw it best. */
import { centre, hitZ, project } from "../core/camera";
import { worldOf, type Face } from "../core/face";
import { dot, sub, unit } from "../core/linalg";
import type { Project } from "../core/model";
import { intrinsicsOf, poseOf, type Solution } from "../core/solve";

const data = new WeakMap<ImageBitmap, ImageData>();
function pixels(b: ImageBitmap): ImageData {
  let d = data.get(b);
  if (!d) {
    const c = document.createElement("canvas");
    c.width = b.width;
    c.height = b.height;
    const g = c.getContext("2d", { willReadFrequently: true })!;
    g.drawImage(b, 0, 0);
    data.set(b, (d = g.getImageData(0, 0, b.width, b.height)));
  }
  return d;
}

/** `pad` mm of surroundings on every side. */
export function rectify(pr: Project, s: Solution, shots: Map<string, ImageBitmap>, g: Face, pad = 0, size = 720): HTMLCanvasElement | null {
  const K = intrinsicsOf(s.params);
  let best: { id: string; v: number } | null = null;
  for (const c of s.cams) {
    const q = poseOf(s, c.id)!, ph = pr.photos.find((p) => p.id === c.id)!;
    const inside = [[-1, -1], [1, -1], [1, 1], [-1, 1]].every(([a, b]) => {
      const p = project(K, q, worldOf(g, [(a * g.w) / 2, (b * g.h) / 2]));
      return p[0] > 2 && p[1] > 2 && p[0] < ph.w - 2 && p[1] < ph.h - 2;
    });
    const v = unit(sub(centre(q), g.p));
    const straight = Math.abs(dot(v, [0, 0, 1]));
    if (inside && shots.has(c.id) && hitZ(K, q, [ph.w / 2, ph.h / 2], g.p[2]) && (!best || straight > best.v)) best = { id: c.id, v: straight };
  }
  if (!best) return null;
  const q = poseOf(s, best.id)!, ph = pr.photos.find((p) => p.id === best!.id)!, src = pixels(shots.get(best.id)!), k = src.width / ph.w;
  const W = g.w + 2 * pad, H = g.h + 2 * pad, n = size / Math.max(W, H);
  const c = document.createElement("canvas");
  c.width = Math.round(W * n);
  c.height = Math.round(H * n);
  const ctx = c.getContext("2d")!, out = ctx.createImageData(c.width, c.height);
  for (let y = 0; y < c.height; y++)
    for (let x = 0; x < c.width; x++) {
      const p = project(K, q, worldOf(g, [(x + 0.5) / n - W / 2, H / 2 - (y + 0.5) / n]));
      const u = p[0] * k, v = p[1] * k, i = Math.floor(u), j = Math.floor(v), o = (y * c.width + x) * 4;
      if (i < 0 || j < 0 || i >= src.width - 1 || j >= src.height - 1) continue;
      const a = u - i, b = v - j, at = (j * src.width + i) * 4, d = src.data, r = src.width * 4;
      for (let h = 0; h < 3; h++) out.data[o + h] = (d[at + h] * (1 - a) + d[at + 4 + h] * a) * (1 - b) + (d[at + r + h] * (1 - a) + d[at + r + 4 + h] * a) * b;
      out.data[o + 3] = 255;
    }
  ctx.putImageData(out, 0, 0);
  return c;
}
