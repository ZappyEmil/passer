/** Detector against photographs from OpenCV's own tutorials: real cameras, real prints. */
import { describe, expect, it } from "vitest";
import { detectMarkers } from "../src/core/detect";
import { BOARD, boardSides } from "./board";
import { readGray } from "./images";

describe("marker detection on real photographs", () => {
  it("reads every code on a printed board", () => {
    expect(detectMarkers(readGray(BOARD)).map((x) => x.id).sort((a, b) => a - b)).toEqual(Array.from({ length: 17 }, (_, i) => i));
  });
  it("reads loose markers and nothing else", () => {
    expect(detectMarkers(readGray("tests/fixtures/real/singlemarkersoriginal.jpg")).map((x) => x.id)).toEqual([23, 40]);
  });
  it("gets the 20 mm marker sides right on average, from a 640 px photo", () => {
    const s = boardSides();
    expect(s).toHaveLength(68);
    expect(Math.abs(s.reduce((a, b) => a + b, 0) / s.length - 20)).toBeLessThan(0.3);
  });
});
