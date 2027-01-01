import { hitZ, project, type Intrinsics, type Pose } from "./camera";
import { worldOf, type Face } from "./face";
import type { Gray } from "./image";
import type { Vec2 } from "./linalg";
import { markEdge, markFace, markHole, markPoint } from "./mark";
import type { FeatureKind, Obs } from "./model";

export interface MarkInput { a: Vec2; b?: Vec2; c?: Vec2; d?: Vec2 }

/** Snap reach at 2000 px image width; the app widens it when zoomed out. */
export const REACH = 11;

/** Clockwise as seen, whatever order the taps came in, starting with the first. */
export function clockwise(pts: Vec2[]): Vec2[] {
  const c = [0, 1].map((i) => pts.reduce((s, q) => s + q[i], 0) / pts.length);
  const s = [...pts].sort((a, b) => Math.atan2(a[1] - c[1], a[0] - c[0]) - Math.atan2(b[1] - c[1], b[0] - c[0]));
  while (s[0] !== pts[0]) s.push(s.shift()!);
  return s;
}

/**
 * One finger gesture to one observation. Null when it does not make sense for
 * this tool. `host` is the face the mark sits on, if it sits on one.
 */
export function mark(kind: FeatureKind, img: Gray, K: Intrinsics | null, q: Pose | null, m: MarkInput, reach = REACH, host: Face | null = null): { obs: Obs; snapped: boolean } | null {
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
    case "hole": return m.b && K && q ? markHole(img, K, q, m.a, m.b, host?.p[2] ?? 0) : null;
    case "face": {
      let c: Vec2[];
      if (m.b && m.c && m.d) c = clockwise([m.a, m.b, m.c, m.d]);
      else {
        // a box dragged across something that is square to the face it sits on
        if (!m.b || !K || !q) return null;
        const z = host?.p[2] ?? 0, A = hitZ(K, q, m.a, z), B = hitZ(K, q, m.b, z);
        if (!A || !B) return null;
        const f: Face = { kind: "face", p: [0, 0, z], w: 0, h: 0, a: host?.a ?? 0, r: 0 }, C = Math.cos(f.a), S = Math.sin(f.a);
        const l = [A, B].map((p): Vec2 => [p[0] * C + p[1] * S, p[1] * C - p[0] * S]);
        c = clockwise(([[l[0][0], l[0][1]], [l[1][0], l[0][1]], [l[1][0], l[1][1]], [l[0][0], l[1][1]]] as Vec2[]).map((v) => project(K, q, worldOf(f, v))));
      }
      const e = markFace(img, c, r);
      return e && { obs: e.obs, snapped: e.snapped >= 3 };
    }
    case "block": {
      if (!m.b) return null;
      // diagonal corners, top-left and bottom-right as seen
      return { obs: { pts: [m.a, m.b], sigma: 3 * u }, snapped: false };
    }
  }
}
