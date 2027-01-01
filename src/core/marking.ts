import type { Intrinsics, Pose } from "./camera";
import type { Gray } from "./image";
import type { Vec2 } from "./linalg";
import { markEdge, markHole, markPoint } from "./mark";
import type { FeatureKind, Obs } from "./model";

export interface MarkInput { a: Vec2; b?: Vec2; c?: Vec2; d?: Vec2 }

/** Snap reach at 2000 px image width; the app widens it when zoomed out. */
export const REACH = 11;

/** One finger gesture to one observation. Null when it does not make sense for this tool. */
export function mark(kind: FeatureKind, img: Gray, K: Intrinsics | null, q: Pose | null, m: MarkInput, reach = REACH): { obs: Obs; snapped: boolean } | null {
  const u = Math.max(img.w, img.h) / 2000, r = reach * u;
  switch (kind) {
    case "point": return markPoint(img, m.a);
    case "edge": {
      if (!m.b) return null;
      const e = markEdge(img, m.a, m.b, r);
      return { obs: e.obs, snapped: e.snapped };
    }
    case "pole": {
      if (!m.b || !m.c || !m.d) return null;
      const e = markEdge(img, m.a, m.b, r), f = markEdge(img, m.c, m.d, r);
      return { obs: { pts: e.obs.pts, pts2: f.obs.pts, sigma: Math.max(e.obs.sigma, f.obs.sigma) }, snapped: e.snapped && f.snapped };
    }
    case "hole": return m.b && K && q ? markHole(img, K, q, m.a, m.b) : null;
    case "block": {
      if (!m.b) return null;
      // diagonal corners, top-left and bottom-right as seen
      return { obs: { pts: [m.a, m.b], sigma: 3 * u }, snapped: false };
    }
  }
}
