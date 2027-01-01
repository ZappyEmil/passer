import { describe, expect, it } from "vitest";
import { detectMarkers } from "../src/core/detect";
import type { Gray } from "../src/core/image";
import { markerCorners, SHEET, sheetArtwork, sheetPDF, sheetSVG } from "../src/core/target";

describe("printed sheet", () => {
  it("is readable by the detector, corner for corner", () => {
    const S = 4, w = 210 * S, h = 297 * S, data = new Uint8ClampedArray(w * h).fill(250);
    for (const a of sheetArtwork()) {
      if (a.t !== "rect") continue;
      const x0 = Math.round((105 + a.x) * S), x1 = Math.round((105 + a.x + a.w) * S), y0 = Math.round((148.5 - a.y - a.h) * S), y1 = Math.round((148.5 - a.y) * S);
      for (let y = y0; y < y1; y++) data.fill(a.white ? 250 : 20, y * w + x0, y * w + x1);
    }
    const m = detectMarkers({ w, h, data } as unknown as Gray);
    expect(m.map((q) => q.id).sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i));
    for (const q of m)
      q.corners.forEach((p, i) => {
        const [x, y] = markerCorners(q.id)![i];
        expect(Math.hypot((p[0] + 0.5) / S - 105 - x, 148.5 - (p[1] + 0.5) / S - y)).toBeLessThan(0.08);
      });
  });
  it.each([["A4", 210, 297], ["Letter", 215.9, 279.4]])("fits on %s with room for the printer's margins", (_, w, h) => {
    expect((w as number) - SHEET.w).toBeGreaterThan(20);
    expect((h as number) - SHEET.h).toBeGreaterThan(20);
    const pdf = new TextDecoder("latin1").decode(sheetPDF({ w: w as number, h: h as number }));
    const box = /MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)/.exec(pdf)!;
    expect((+box[1] * 25.4) / 72).toBeCloseTo(w as number, 1);
    expect((+box[2] * 25.4) / 72).toBeCloseTo(h as number, 1);
    // the cross-reference table has to point at the objects, or strict readers refuse the file
    const at = +/startxref\s+(\d+)/.exec(pdf)![1];
    expect(pdf.slice(at, at + 4)).toBe("xref");
    for (const [, o] of pdf.slice(at).matchAll(/(\d{10}) 00000 n/g)) expect(pdf.slice(+o, +o + 12)).toMatch(/^\d+ 0 obj/);
    expect(sheetSVG({ w: w as number, h: h as number })).toContain("mm");
  });
});
