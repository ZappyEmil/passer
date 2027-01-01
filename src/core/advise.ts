/** What to do next, ranked by how much it would really shrink the interval. */
import { centre, lookAt, type Pose } from "./camera";
import { add, norm, scale, sub, type Vec3 } from "./linalg";
import type { Feature, Project } from "./model";
import { geometryOf, measure, poseOf, sigmaWithExtraView, type Solution } from "./solve";
import { RULER_SIGMA, SHEET } from "./target";

export interface Advice {
  kind: "ruler" | "photo" | "caliper" | "gauge";
  title: string;
  why: string;
  /** predicted 1-sigma after doing it */
  sigma: number;
  pose?: Pose;
}

export function advise(pr: Project, s: Solution, ft: Feature, fn: (p: Float64Array) => number, canGauge: boolean, canCaliper = true, floor = 0): Advice[] {
  const raw = measure(s, fn), out: Advice[] = [];
  const now = { ...raw, sigma: Math.hypot(raw.sigma, floor) }, real = (v: number) => Math.hypot(v, floor);
  if (pr.target === "sheet" && !(pr.check?.x && pr.check?.y)) {
    const noSheet = raw.sigma ** 2 * (1 - raw.from.sheet);
    const left = now.value * (RULER_SIGMA / Math.min(SHEET.checkX, SHEET.checkY));
    out.push({
      kind: "ruler", title: "Check the sheet with a ruler",
      why: "Printers often scale a page by a percent or so. Ten seconds with a ruler settles it.",
      sigma: Math.min(now.sigma, real(Math.sqrt(noSheet + left * left))),
    });
  }
  const g = geometryOf(s, ft);
  if (g) {
    const mid: Vec3 = g.kind === "block" ? scale(add(g.min, g.max), 0.5) : g.p;
    const at = scale(mid, 0.45);
    const eyes = s.cams.map((c) => centre(poseOf(s, c.id)!));
    const dist = eyes.reduce((t, e) => t + norm(sub(e, at)), 0) / eyes.length;
    const upright: Vec3 = eyes.every((e) => e[1] < at[1] - 80) ? [0, 0.4, 1] : [0, 1, 0];
    let best: { s: number; pose: Pose } | null = null;
    for (const az of [-52, -36, -20, 0, 20, 36, 52])
      for (const el of [-38, -20, 0, 20, 38]) {
        const a = (az * Math.PI) / 180, e = (el * Math.PI) / 180;
        const eye = add(at, scale([Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)], dist));
        // on a table nobody can hold the phone on the far side
        if (upright[2] && eye[1] > at[1]) continue;
        const pose = lookAt(eye, at, upright);
        const v = sigmaWithExtraView(s, pr, ft, pose, fn);
        if (v !== null && (!best || v < best.s)) best = { s: v, pose };
      }
    if (best && real(best.s) < now.sigma * 0.93)
      out.push({ kind: "photo", title: "Take one more photo", why: "The ghost camera in the 3D view marks the spot that helps most.", sigma: real(best.s), pose: best.pose });
  }
  if (canGauge) out.push({ kind: "gauge", title: "Print the taper gauge", why: "A few grams. Push it on and read the number where it stops.", sigma: 1 / Math.hypot(1 / now.sigma, 1 / 0.15) });
  if (canCaliper) out.push({ kind: "caliper", title: "Use a caliper", why: "One direct reading beats any photo. It also tightens everything else in the scene.", sigma: 1 / Math.hypot(1 / now.sigma, 1 / 0.05) });
  return out.filter((a) => a.sigma < now.sigma * 0.95);
}
