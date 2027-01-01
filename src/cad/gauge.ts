/**
 * Taper gauge: a fork (or a plug, for holes) whose width changes steadily
 * along its length. Push it on until it stops and read the number. A few
 * grams of plastic turn a doubtful photo measurement into a tight one.
 */
import { arena, K, toMesh, type CrossSection, type Manifold, type MeshData } from "./kernel";

/** One reading off the gauge, including the printer's own error, 1 sigma, mm. */
export const GAUGE_SIGMA = 0.15;

const SEG: Record<string, string> = {
  "0": "abcdef", "1": "bc", "2": "abged", "3": "abgcd", "4": "fgbc", "5": "afgcd", "6": "afgedc", "7": "abc", "8": "abcdefg", "9": "abcdfg",
};
/** Seven-segment digits from plain rectangles, lower-left at the origin. */
function label(text: string, h: number): CrossSection {
  const { CrossSection: C } = K();
  const w = h * 0.55, t = h * 0.17, out: CrossSection[] = [];
  let x = 0;
  const r = (a: number, b: number, c: number, d: number) => out.push(C.square([c - a, d - b]).translate(x + a, b));
  for (const ch of text) {
    if (ch === ".") {
      r(0, 0, t, t);
      x += t * 2;
      continue;
    }
    const on = SEG[ch] ?? "";
    if (on.includes("a")) r(0, h - t, w, h);
    if (on.includes("d")) r(0, 0, w, t);
    if (on.includes("g")) r(0, h / 2 - t / 2, w, h / 2 + t / 2);
    if (on.includes("f")) r(0, h / 2, t, h);
    if (on.includes("e")) r(0, 0, t, h / 2);
    if (on.includes("b")) r(w - t, h / 2, w, h);
    if (on.includes("c")) r(w - t, 0, w, h / 2);
    x += w + t * 1.4;
  }
  return C.union(out);
}

export interface Gauge extends MeshData {
  from: number;
  to: number;
  step: number;
  volume: number;
  size: [number, number, number];
}

export function buildGauge(kind: "outside" | "hole", size: number, u: number): Gauge {
  return arena(() => {
    const { CrossSection: C, Manifold: M } = K();
    const half = Math.max(0.8, Math.min(u * 1.6, size * 0.25));
    const raw = (2 * half) / 6, step = [0.2, 0.25, 0.5, 1, 2].find((s) => s >= raw * 0.95) ?? 2;
    const from = Math.floor((size - half) / step) * step, n = Math.ceil((size + half - from) / step), to = from + n * step;
    const pitch = 9, L = n * pitch, T = 3;
    let solid: Manifold;
    if (kind === "outside") {
      // wide at the mouth, narrow inside; ticks sit where the object's widest part touches
      const jaw = 13, deep = to / 2 + 4, W = to / 2 + jaw;
      const out = C.square([2 * W, L + deep + 10]).translate(-W, 0).offset(-3, "Round").offset(3, "Round");
      const gapAt = (y: number) => to - (y / L) * (to - from);
      const yEnd = L + deep;
      const slot = C.evenOdd([[
        [-gapAt(-5) / 2, -5], [gapAt(-5) / 2, -5], [gapAt(L) / 2, L], [gapAt(L) / 2, yEnd], [-gapAt(L) / 2, yEnd], [-gapAt(L) / 2, L],
      ]]);
      solid = out.subtract(slot).extrude(T);
      for (let i = 0; i <= n; i++) {
        const y = i * pitch + (i === 0 ? 0.6 : 0), g = gapAt(i * pitch) / 2;
        const tick = C.square([i % 2 ? 2.2 : 3.4, 0.8]).translate(g + 0.4, y - 0.4);
        solid = solid.add(tick.extrude(0.6).translate(0, 0, T));
        if (i % 2 === 0 || n <= 6) solid = solid.add(label((to - i * step).toFixed(step < 0.5 ? 2 : 1), 3.6).translate(g + 4.4, i === 0 ? 0.8 : y - 1.8).extrude(0.6).translate(0, 0, T));
      }
    } else {
      // stepped round plug on a handle
      const parts: Manifold[] = [M.cylinder(4, Math.max(8, to / 2 + 4), undefined, 64)];
      for (let i = 0; i <= n; i++) parts.push(M.cylinder(3, (to - i * step) / 2, undefined, 64).translate(0, 0, 4 + i * 3));
      solid = M.union(parts);
    }
    const b = solid.boundingBox();
    solid = solid.translate(-(b.min[0] + b.max[0]) / 2, -(b.min[1] + b.max[1]) / 2, -b.min[2]);
    return { ...toMesh(solid), from, to, step, volume: solid.volume(), size: [0, 1, 2].map((i) => b.max[i] - b.min[i]) as Gauge["size"] };
  });
}
