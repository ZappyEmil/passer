import { mark } from "./marking";
import { solveAndSpread } from "./mark";
import type { Face } from "./face";
import type { Gray } from "./image";
import type { Vec2 } from "./linalg";
import type { Feature, Project } from "./model";
import { geometryOf, intrinsicsOf, poseOf, solve } from "./solve";

/** What a finger did: one or two segments, or four corners, in one photo. */
export interface Stroke {
  feature: string;
  photo: string;
  a: Vec2;
  b?: Vec2;
  /** second side of a pole, or the other two corners of a thing */
  c?: Vec2;
  d?: Vec2;
}

/** Replay recorded strokes through exactly the code a live finger goes through. */
export function replay(pr: Project, strokes: Stroke[], images: Map<string, Gray>) {
  const s = solve({ ...pr, features: [], dims: [] });
  if ("error" in s) return { project: pr, result: s };
  const features: Feature[] = pr.features.map((f) => ({ ...f, obs: {} }));
  const put = (own: (f: Feature) => boolean, host: (f: Feature) => Face | null) => {
    for (const k of strokes) {
      const f = features.find((q) => q.id === k.feature), img = images.get(k.photo), q = poseOf(s, k.photo);
      if (!f || !own(f) || !img || !q) continue;
      const m = mark(f.kind, img, intrinsicsOf(s.params), q, k, undefined, host(f));
      if (m) f.obs[k.photo] = m.obs;
    }
  };
  put((f) => !f.on, () => null);
  if (features.some((f) => f.on)) {
    // details can only be read once it is known how high the thing they sit on stands
    const r = solveAndSpread({ ...pr, features: features.filter((f) => !f.on), dims: [] }, images).result;
    if (!("error" in r)) put((f) => !!f.on, (f) => {
      const h = features.find((q) => q.id === f.on), g = h && geometryOf(r, h);
      return g?.kind === "face" ? g : null;
    });
  }
  return solveAndSpread({ ...pr, features }, images);
}
