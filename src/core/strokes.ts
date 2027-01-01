import { mark } from "./marking";
import { solveAndSpread } from "./mark";
import type { Gray } from "./image";
import type { Vec2 } from "./linalg";
import type { Feature, Project } from "./model";
import { intrinsicsOf, poseOf, solve } from "./solve";

/** What a finger did: one or two segments in one photo. */
export interface Stroke {
  feature: string;
  photo: string;
  a: Vec2;
  b?: Vec2;
  /** second side of a pole */
  c?: Vec2;
  d?: Vec2;
}

/** Replay recorded strokes through exactly the code a live finger goes through. */
export function replay(pr: Project, strokes: Stroke[], images: Map<string, Gray>) {
  const s = solve({ ...pr, features: [], dims: [] });
  if ("error" in s) return { project: pr, result: s };
  const features: Feature[] = pr.features.map((f) => ({ ...f, obs: {} }));
  for (const k of strokes) {
    const f = features.find((q) => q.id === k.feature), img = images.get(k.photo), q = poseOf(s, k.photo);
    if (!f || !img || !q) continue;
    const m = mark(f.kind, img, intrinsicsOf(s.params), q, k);
    if (m) f.obs[k.photo] = m.obs;
  }
  return solveAndSpread({ ...pr, features }, images);
}
