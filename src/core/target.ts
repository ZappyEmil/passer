/** Reference objects that give a photograph its scale. */
import { bitAt, GRID } from "./dictionary";
import type { Vec2 } from "./linalg";

export type TargetKind = "sheet" | "a4" | "letter" | "card";

/**
 * World frame: origin at the centre of the reference, x right, y up, z out of
 * the surface it lies on, towards the camera. Millimetres.
 */
export const SHEET = {
  w: 180, h: 240, marker: 30, cols: 5, rows: 7, px: 37.5, py: 35,
  /** the two lines a person checks with a ruler */
  checkX: 100, checkY: 150,
} as const;

/** Centres of the 20 markers forming the ring, id = index. */
export const SHEET_MARKERS: Vec2[] = (() => {
  const out: Vec2[] = [];
  for (let r = 0; r < SHEET.rows; r++)
    for (let c = 0; c < SHEET.cols; c++) {
      if (r > 0 && r < SHEET.rows - 1 && c > 0 && c < SHEET.cols - 1) continue;
      out.push([(c - 2) * SHEET.px, (3 - r) * SHEET.py]);
    }
  return out;
})();

/** Corners of marker `id`, clockwise from its top-left as printed. */
export function markerCorners(id: number): Vec2[] | null {
  const c = SHEET_MARKERS[id];
  if (!c) return null;
  const h = SHEET.marker / 2;
  return [[c[0] - h, c[1] + h], [c[0] + h, c[1] + h], [c[0] + h, c[1] - h], [c[0] - h, c[1] - h]];
}

/** Plain rectangles a person taps by hand, clockwise from top-left. */
export const RECTS: Record<Exclude<TargetKind, "sheet">, { w: number; h: number; sigma: number; label: string }> = {
  // ISO 216 allows +-1.5 mm up to 150 mm and +-2 mm up to 600 mm; office paper is normally well inside that.
  a4: { w: 210, h: 297, sigma: 0.004, label: "A4 paper" },
  letter: { w: 215.9, h: 279.4, sigma: 0.004, label: "US Letter paper" },
  // ISO/IEC 7810 ID-1
  card: { w: 85.6, h: 53.98, sigma: 0.0015, label: "Bank-size card" },
};

export const rectCorners = (k: Exclude<TargetKind, "sheet">): Vec2[] => {
  const { w, h } = RECTS[k];
  return [[-w / 2, h / 2], [w / 2, h / 2], [w / 2, -h / 2], [-w / 2, -h / 2]];
};

/** What someone read off a ruler when checking the printed sheet. */
export interface ScaleCheck {
  x?: number;
  y?: number;
}

/** One ruler reading is good to about a quarter of a millimetre (1 sigma). */
export const RULER_SIGMA = 0.25;
/** An unchecked print: mostly fine, sometimes "fit to page" was left on. */
export const UNCHECKED_SIGMA = 0.012;

/** Printers feed paper a little off: how much the two axes may differ, 1 sigma. */
export const ANISO_SIGMA = 0.003;

/**
 * Prior on print scale. An axis without its own reading is tied to the other
 * one, because "fit to page" shrinks both alike.
 */
export function scalePrior(kind: TargetKind, check?: ScaleCheck): { m: Vec2; s: [number | null, number | null]; tie: number | null; checked: boolean } {
  if (kind !== "sheet") {
    const s = RECTS[kind].sigma;
    return { m: [1, 1], s: [s, s], tie: null, checked: true };
  }
  const ax = check?.x ? check.x / SHEET.checkX : null;
  const ay = check?.y ? check.y / SHEET.checkY : null;
  const sx = RULER_SIGMA / SHEET.checkX, sy = RULER_SIGMA / SHEET.checkY;
  if (ax && ay) return { m: [ax, ay], s: [sx, sy], tie: null, checked: true };
  if (ax) return { m: [ax, ax], s: [sx, null], tie: ANISO_SIGMA, checked: true };
  if (ay) return { m: [ay, ay], s: [null, sy], tie: ANISO_SIGMA, checked: true };
  return { m: [1, 1], s: [UNCHECKED_SIGMA, null], tie: ANISO_SIGMA, checked: false };
}

export type Prim =
  | { t: "rect"; x: number; y: number; w: number; h: number; white?: boolean }
  | { t: "text"; x: number; y: number; size: number; s: string; bold?: boolean };

/** Sheet artwork as filled rectangles and text, in world millimetres (y up, x/y = lower-left). */
export function sheetArtwork(): Prim[] {
  const out: Prim[] = [];
  const m = SHEET.marker, cell = m / (GRID + 2);
  SHEET_MARKERS.forEach(([cx, cy], id) => {
    out.push({ t: "rect", x: cx - m / 2, y: cy - m / 2, w: m, h: m });
    for (let r = 0; r < GRID; r++) {
      // merge horizontal runs so that no hairline shows between white cells
      for (let c = 0; c < GRID; c++) {
        if (!bitAt(id, r, c)) continue;
        let e = c;
        while (e + 1 < GRID && bitAt(id, r, e + 1)) e++;
        const up = r > 0 && Array.from({ length: e - c + 1 }, (_, i) => bitAt(id, r - 1, c + i)).some(Boolean);
        out.push({
          t: "rect", white: true,
          x: cx - m / 2 + (c + 1) * cell, y: cy + m / 2 - (r + 2) * cell,
          w: (e - c + 1) * cell, h: cell + (up ? 0.02 : 0),
        });
        c = e;
      }
    }
  });
  const lw = 0.35;
  const X = SHEET.checkX, Y = SHEET.checkY;
  const hx = -50, hy = -62, vx = 40, vy = -75;
  out.push({ t: "rect", x: hx, y: hy - lw / 2, w: X, h: lw });
  for (const x of [hx, hx + X]) out.push({ t: "rect", x: x - lw / 2, y: hy - 4, w: lw, h: 8 });
  out.push({ t: "rect", x: vx - lw / 2, y: vy, w: lw, h: Y });
  for (const y of [vy, vy + Y]) out.push({ t: "rect", x: vx - 4, y: y - lw / 2, w: 8, h: lw });
  const text = (x: number, y: number, size: number, s: string, bold = false) =>
    out.push({ t: "text", x, y, size, s, bold });
  text(-50, 52, 11, "Passer", true);
  text(-50, 43, 3.9, "Reference sheet. Print at 100 %, not fit to page.");
  text(-50, 30, 3.5, "1  Check both thin lines with a ruler and");
  text(-50, 25, 3.5, "    type what you read into the app.");
  text(-50, 18, 3.5, "2  Tape the sheet flat on, or right beside,");
  text(-50, 13, 3.5, "    the thing you want to measure.");
  text(-50, 6, 3.5, "3  Take 3 to 5 photos from different sides.");
  text(-50, 1, 3.5, "    Keep the whole sheet in every photo.");
  text(-48, -58.5, 3.3, "This line should be 100.0 mm");
  text(-4, 66, 3.3, "And this one 150.0 mm");
  return out;
}

export function sheetSVG(page: { w: number; h: number }): string {
  const W = page.w, H = page.h;
  const body = sheetArtwork().map((p) =>
    p.t === "rect"
      ? `<rect x="${(W / 2 + p.x).toFixed(3)}" y="${(H / 2 - p.y - p.h).toFixed(3)}" width="${p.w.toFixed(3)}" height="${p.h.toFixed(3)}"${p.white ? ' fill="#fff"' : ""}/>`
      : `<text x="${W / 2 + p.x}" y="${H / 2 - p.y}" font-size="${p.size}"${p.bold ? ' font-weight="700"' : ""} xml:space="preserve">${p.s}</text>`,
  ).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}mm" height="${H}mm" viewBox="0 0 ${W} ${H}" font-family="Helvetica,Arial,sans-serif"><rect width="${W}" height="${H}" fill="#fff"/>${body}</svg>`;
}

/** Hand-written single-page PDF. Asks the viewer not to scale it. */
export function sheetPDF(page: { w: number; h: number }): Uint8Array {
  const k = 72 / 25.4;
  const n = (v: number) => v.toFixed(3);
  const X = (x: number) => n((page.w / 2 + x) * k), Y = (y: number) => n((page.h / 2 + y) * k);
  let s = "";
  for (const p of sheetArtwork())
    s += p.t === "rect"
      ? `${p.white ? 1 : 0} g ${X(p.x)} ${Y(p.y)} ${n(p.w * k)} ${n(p.h * k)} re f\n`
      : `0 g BT /${p.bold ? "F2" : "F1"} ${n(p.size * k)} Tf ${X(p.x)} ${Y(p.y)} Td (${p.s.replace(/[()\\]/g, "\\$&")}) Tj ET\n`;
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /PrintScaling /None >> >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(page.w * k)} ${n(page.h * k)}] /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> >>`,
    `<< /Length ${s.length} >>\nstream\n${s}endstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>",
  ];
  let out = "%PDF-1.4\n";
  const at: number[] = [];
  objs.forEach((o, i) => {
    at.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((a) => String(a).padStart(10, "0") + " 00000 n \n").join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}
