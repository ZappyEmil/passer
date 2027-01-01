/** OpenCV's tutorial photo of a printed ChArUco board: 5 x 7 squares of 40 mm, markers of 20 mm. */
import { applyH, homography, type Vec2 } from "../src/core/linalg";
import { detectMarkers } from "../src/core/detect";
import { readGray } from "./images";

export const BOARD = "tests/fixtures/real/choriginal.jpg";

/** Each marker's four sides in mm, using only the other markers as the ruler. */
export function boardSides(): number[] {
  const found = detectMarkers(readGray(BOARD));
  const at: Vec2[] = [];
  for (let r = 0; r < 7; r++) for (let c = 0; c < 5; c++) if ((r + c) % 2) at.push([c * 40 + 10, r * 40 + 10]);
  const corners = (id: number): Vec2[] => {
    const [x, y] = at[id];
    return [[x, y], [x + 20, y], [x + 20, y + 20], [x, y + 20]];
  };
  return found.flatMap((m) => {
    const rest = found.filter((q) => q !== m);
    const H = homography(rest.flatMap((q) => q.corners), rest.flatMap((q) => corners(q.id)));
    if (!H) return [];
    const w = m.corners.map((p) => applyH(H, p));
    return w.map((p, i) => Math.hypot(p[0] - w[(i + 1) % 4][0], p[1] - w[(i + 1) % 4][1]));
  });
}
