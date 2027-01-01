/** A measured thing as a drawing, and its numbers in the forms other programs read. Everything works from the brief alone. */
import { outline } from "../core/face";
import type { Brief, BriefDetail, BriefThing, Quantity } from "./brief";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const show = (q: Quantity) => q.value.toFixed(q.plusMinus < 0.095 ? 2 : q.plusMinus < 2 ? 1 : 0);
const give = (q: Quantity) => `±${q.plusMinus.toFixed(q.plusMinus < 0.095 ? 2 : q.plusMinus < 9.5 ? 1 : 0)}`;
const n = (v: number) => (Math.round(v * 1000) / 1000 + 0).toString();

const shapeOf = (d: Pick<BriefDetail, "width" | "height" | "diameter" | "cornerRadius">) => ({ w: d.width?.value ?? d.diameter!.value, h: d.height?.value ?? d.diameter!.value, r: d.cornerRadius?.value ?? 0 });

interface DrawOptions {
  /** rectified photo of the front, as a URL */
  photo?: string;
  /** detail to dimension instead of the thing itself */
  detail?: string | null;
  /** size to point out, as in SizeKey */
  key?: string | null;
  /** draw the doubt this many times too large */
  magnify?: number;
  /** a file of its own, true to scale: carries its own style */
  file?: boolean;
}

const STYLE = `text{font-family:"Schibsted Grotesk",Arial,sans-serif;font-weight:600;fill:#10201d;text-anchor:middle}.pm{fill:#b80860}.halo{stroke:#fff;stroke-width:.28em;stroke-linejoin:round;paint-order:stroke}
path,circle{fill:none;stroke-linejoin:round;stroke-linecap:round}.body{stroke:#10201d}.det{stroke:#16564d}.ext{stroke:#768a84}.dl{stroke:#10201d}.doubt{stroke:#e5137d}`;

/** Front, and the side when there is one. In millimetres; `px` is how many of them one screen pixel stands for. */
export function drawingSVG(t: BriefThing, o: DrawOptions = {}): string {
  const W = t.width.value, H = t.height.value, T = t.thickness?.value ?? 0;
  const side = T > 0, mx = side ? 112 : 66, px = Math.max((W + T) / (400 - mx), H / 330);
  const L = 48 * px, top = 12 * px, gap = side ? 34 * px : 0, R = 18 * px, B = 40 * px;
  const vw = L + W + gap + T + (side ? 14 * px : 0) + R, vh = top + H + B;
  const fs = 13 * px, cx = L + W / 2, cy = top + H / 2, out: string[] = [];
  const pick = t.details.find((d) => d.id === o.detail), mag = o.magnify ?? 1;
  const P = (x: number, y: number) => `${n(cx + x)} ${n(cy - y)}`;
  const path = (g: { w: number; h: number; r: number }, x = 0, y = 0, grow = 0) => `M${outline(g, 8, grow).map((p) => P(x + p[0], y + p[1])).join("L")}Z`;
  const line = (cls: string, d: string, w = 1.25, dash = "") => out.push(`<path class="${cls}" d="${d}" stroke-width="${n(w * px)}"${dash && ` stroke-dasharray="${dash.split(" ").map((q) => n(+q * px)).join(" ")}"`}/>`);
  const text = (id: string, key: string, q: Quantity, x: number, y: number, turn: boolean, halo: boolean) => {
    const on = o.key === key && (o.detail ?? t.id) === id, s = `${show(q)} ${give(q)}`, w = (s.length * 7 + 10) * px;
    out.push(`<g data-id="${id}" data-key="${key}" class="num${on ? " on" : ""}" transform="translate(${n(x)} ${n(y)})${turn ? " rotate(-90)" : ""}"><rect x="${n(-w / 2)}" y="${n(-10 * px)}" width="${n(w)}" height="${n(20 * px)}" rx="${n(3 * px)}" fill="${on ? "#ffc91f" : "transparent"}"/><text${halo && !on ? ' class="halo"' : ""} y="${n(fs * 0.36)}" font-size="${n(fs)}">${show(q)}<tspan class="pm" dx="${n(3 * px)}">${give(q)}</tspan></text></g>`);
  };
  const tick = 4 * px;
  /** dimension line between two drawing points, along x or y */
  const dimX = (id: string, key: string, q: Quantity, a: number, b: number, y: number, halo = false) => {
    line(halo ? "dl over" : "dl", `M${n(a)} ${n(y)}H${n(b)}M${n(a)} ${n(y - tick)}v${n(2 * tick)}M${n(b)} ${n(y - tick)}v${n(2 * tick)}`);
    // no room between the ticks: beside them, towards the middle of the thing
    const tight = halo && b - a < 76 * px, x = !tight ? (a + b) / 2 : a < cx ? b + 46 * px : a - 46 * px;
    text(id, key, q, x, y + (halo && !tight ? -11 : tight ? 0 : 13) * px, false, halo);
  };
  const dimY = (id: string, key: string, q: Quantity, a: number, b: number, x: number, halo = false) => {
    line(halo ? "dl over" : "dl", `M${n(x)} ${n(a)}V${n(b)}M${n(x - tick)} ${n(a)}h${n(2 * tick)}M${n(x - tick)} ${n(b)}h${n(2 * tick)}`);
    text(id, key, q, x + (halo ? 11 : -13) * px, (a + b) / 2, true, halo);
  };
  const g = shapeOf(t);
  if (o.photo) out.push(`<clipPath id="front-${esc(t.id)}"><path d="${path(g)}"/></clipPath><image href="${o.photo}" x="${n(L)}" y="${n(top)}" width="${n(W)}" height="${n(H)}" preserveAspectRatio="none" clip-path="url(#front-${esc(t.id)})" opacity=".55"/>`);
  for (const d of t.details) {
    const s = shapeOf(d), round = d.shape === "circle", [x, y] = d.centre, on = d === pick;
    const u = ((d.width ?? d.diameter)!.plusMinus / 2) * mag;
    const draw = (grow: number) => (round ? `M${P(x - s.w / 2 - grow, y)}a${n(s.w / 2 + grow)} ${n(s.w / 2 + grow)} 0 1 0 ${n(s.w + 2 * grow)} 0a${n(s.w / 2 + grow)} ${n(s.w / 2 + grow)} 0 1 0 ${n(-s.w - 2 * grow)} 0Z` : path(s, x, y, grow));
    line("det", draw(0), on ? 2.25 : 1.5);
    if (on) for (const k of [-u, u]) if (s.w / 2 + k > 0 && s.h / 2 + k > 0) line("doubt", draw(k), 1.5, "4 3.5");
    if (pick) continue;
    out.push(`<g data-id="${d.id}" class="num" transform="translate(${n(cx + x)} ${n(cy - y)})"><rect x="${n((-s.w / 2))}" y="${n(-s.h / 2)}" width="${n(s.w)}" height="${n(s.h)}" fill="transparent"/><text class="halo" font-size="${n(fs)}" y="${n(round && s.w < 40 * px ? s.w / 2 + 14 * px : fs * 0.36)}">${round ? `⌀${show(d.diameter!)}` : s.w > 74 * px ? `${show(d.width!)} × ${show(d.height!)}` : ""}</text></g>`);
  }
  line("body", path(g), 2);
  if (!pick) for (const k of [-1, 1]) line("doubt", path(g, 0, 0, k * (t.width.plusMinus / 2) * mag), 1.5, "4 3.5");
  // the thing's own sizes, outside the picture
  line("ext", `M${n(L)} ${n(top + H - g.r)}V${n(top + H + 22 * px)}M${n(L + W)} ${n(top + H - g.r)}V${n(top + H + 22 * px)}M${n(L + g.r)} ${n(top)}H${n(L - 22 * px)}M${n(L + g.r)} ${n(top + H)}H${n(L - 22 * px)}`, 0.75);
  dimX(t.id, "w", t.width, L, L + W, top + H + 16 * px);
  dimY(t.id, "h", t.height, top, top + H, L - 16 * px);
  if (side) {
    const x0 = L + W + gap, c = Math.min(T * 0.18, 1.5);
    line("body", `M${n(x0)} ${n(top)}H${n(x0 + T - c)}L${n(x0 + T)} ${n(top + c)}V${n(top + H - c)}L${n(x0 + T - c)} ${n(top + H)}H${n(x0)}Z`, 2);
    const y = top + H + 16 * px, q = t.thickness!;
    line("ext", `M${n(x0)} ${n(top + H)}v${n(22 * px)}M${n(x0 + T)} ${n(top + H)}v${n(22 * px)}`, 0.75);
    line("dl", `M${n(x0)} ${n(y)}H${n(x0 + T)}M${n(x0)} ${n(y - tick)}v${n(2 * tick)}M${n(x0 + T)} ${n(y - tick)}v${n(2 * tick)}`);
    text(t.id, "z", q, Math.min(x0 + T / 2, vw - 36 * px), y + 13 * px, false, false);
  }
  if (pick) {
    const s = shapeOf(pick), [x, y] = pick.centre, x0 = cx + x - s.w / 2, x1 = x0 + s.w, y0 = cy - y - s.h / 2, y1 = y0 + s.h, round = pick.shape === "circle";
    const place = ["left", "right", "top", "bottom"].includes(o.key ?? "");
    const roomy = s.w > 92 * px && s.h > 60 * px;
    if (!place) {
      const out = Math.min(vw - 40 * px, Math.max(40 * px, cx + x));
      if (round) text(pick.id, "d", pick.diameter!, out, y0 - 13 * px, false, true);
      else if (roomy) {
        dimX(pick.id, "w", pick.width!, x0, x1, y0 + s.h * 0.72, true);
        dimY(pick.id, "h", pick.height!, y0, y1, x0 + s.w * 0.2, true);
      } else if (o.key === "h") text(pick.id, "h", pick.height!, out, y0 - 13 * px, false, true);
      else text(pick.id, "w", pick.width!, out, y0 - 13 * px, false, true);
    }
    const ex = round ? cx + x : x0, ey = round ? cy - y : y0, E = round ? cx + x : x1, F = round ? cy - y : y1;
    const far = { left: [L, ex], right: [E, L + W] }[o.key ?? ""], fall = { top: [top, ey], bottom: [F, top + H] }[o.key ?? ""];
    if (far) dimX(pick.id, o.key!, pick[o.key === "left" ? "fromLeft" : "fromRight"], far[0], far[1], cy - y, true);
    if (fall) dimY(pick.id, o.key!, pick[o.key === "top" ? "fromTop" : "fromBottom"], fall[0], fall[1], cx + x, true);
  }
  const head = o.file
    ? `<svg xmlns="http://www.w3.org/2000/svg" width="${n(vw)}mm" height="${n(vh + t.details.length * 18 * px)}mm" viewBox="0 0 ${n(vw)} ${n(vh + t.details.length * 18 * px)}"><title>${esc(t.name)}</title><style>${STYLE}</style>`
    : `<svg class="draft" viewBox="0 0 ${n(vw)} ${n(vh)}" style="max-width:${Math.round(vw / px)}px" role="img" aria-label="${esc(`${t.name} from the front${side ? " and from the side" : ""}. All sizes are in the list below.`)}">`;
  if (o.file) t.details.forEach((d, i) => out.push(`<text x="${n(L)}" y="${n(vh + (i * 18 + 8) * px)}" font-size="${n(fs)}" style="text-anchor:start">${esc(`${d.name}: ${d.shape === "circle" ? "centre " : ""}${show(d.fromLeft)} ${give(d.fromLeft)} from the left, ${show(d.fromTop)} ${give(d.fromTop)} from the top`)}</text>`));
  return `${head}${out.join("")}</svg>`;
}

/** Outlines and openings at 1:1 for laser cutters and CAD sketches. Free holes come along when there is no thing. */
export function briefDXF(b: Brief): string {
  const E: (string | number)[] = [], put = (...p: (string | number)[]) => E.push(...p);
  const line = (layer: string, a: number[], c: number[]) => put(0, "LINE", 8, layer, 10, n(a[0]), 20, n(a[1]), 11, n(c[0]), 21, n(c[1]));
  const circle = (layer: string, x: number, y: number, r: number) => put(0, "CIRCLE", 8, layer, 10, n(x), 20, n(y), 40, n(r));
  const rect = (layer: string, x: number, y: number, s: { w: number; h: number; r: number }) => {
    const a = s.w / 2, c = s.h / 2, r = Math.min(s.r, a, c);
    line(layer, [x - a + r, y + c], [x + a - r, y + c]);
    line(layer, [x + a, y + c - r], [x + a, y - c + r]);
    line(layer, [x + a - r, y - c], [x - a + r, y - c]);
    line(layer, [x - a, y - c + r], [x - a, y + c - r]);
    if (r > 0.01) for (const [sx, sy, t] of [[1, 1, 0], [-1, 1, 90], [-1, -1, 180], [1, -1, 270]]) put(0, "ARC", 8, layer, 10, n(x + sx * (a - r)), 20, n(y + sy * (c - r)), 40, n(r), 50, t, 51, t + 90);
  };
  let x = 0;
  for (const t of b.things) {
    x += t.width.value / 2;
    rect("OUTLINE", x, 0, shapeOf(t));
    for (const d of t.details) d.shape === "circle" ? circle("DETAILS", x + d.centre[0], d.centre[1], d.diameter!.value / 2) : rect("DETAILS", x + d.centre[0], d.centre[1], shapeOf(d));
    x += t.width.value / 2 + 20;
  }
  const on = new Set(b.things.flatMap((t) => t.details.map((d) => d.id)));
  if (!b.things.length) for (const f of b.features) if (f.kind === "hole" && !on.has(f.id)) circle("HOLES", (f.geometry.centre as number[])[0], (f.geometry.centre as number[])[1], f.diameter!.value / 2);
  return [0, "SECTION", 2, "HEADER", 9, "$ACADVER", 1, "AC1009", 9, "$INSUNITS", 70, 4, 0, "ENDSEC", 0, "SECTION", 2, "ENTITIES", ...E, 0, "ENDSEC", 0, "EOF", ""].join("\n");
}

export interface Row { name: string; label: string; q: Quantity }

/** Every number with a name that works as a variable. */
export function rows(b: Brief): Row[] {
  const used = new Set<string>(), out: Row[] = [];
  const id = (s: string) => {
    const v = s.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "x";
    return /^\d/.test(v) ? `m_${v}` : v;
  };
  const put = (who: string, what: string, q?: Quantity) => {
    if (!q) return;
    let v = id(`${who} ${what}`);
    for (let i = 2; used.has(v); i++) v = `${id(`${who} ${what}`)}_${i}`;
    used.add(v);
    out.push({ name: v, label: what ? `${who}, ${what}` : who, q });
  };
  const inThing = new Set<string>();
  for (const t of b.things) {
    inThing.add(t.id);
    put(t.name, "width", t.width);
    put(t.name, "height", t.height);
    put(t.name, "thickness", t.thickness);
    put(t.name, "corner radius", t.cornerRadius);
    for (const d of t.details) {
      inThing.add(d.id);
      put(d.name, "diameter", d.diameter);
      put(d.name, "width", d.width);
      put(d.name, "height", d.height);
      put(d.name, "corner radius", d.cornerRadius);
      const c = d.shape === "circle" ? "centre " : "";
      put(d.name, `${c}from left`, d.fromLeft);
      put(d.name, `${c}from top`, d.fromTop);
    }
  }
  for (const f of b.features) if (!inThing.has(f.id)) put(f.name, "diameter", f.diameter);
  for (const d of b.distances) put(d.name, "", d);
  return out;
}

const about = (b: Brief) => `${b.name}. Measured with Passer, in millimetres. _pm is half the 95 % interval.`;
export const numbersPython = (b: Brief) => `# ${about(b)}\n${rows(b).map((r) => `${r.name} = ${r.q.value}; ${r.name}_pm = ${r.q.plusMinus}  # ${r.q.source}`).join("\n")}\n`;
export const numbersJS = (b: Brief) => `// ${about(b)}\n${rows(b).map((r) => `export const ${r.name} = ${r.q.value}, ${r.name}_pm = ${r.q.plusMinus}; // ${r.q.source}`).join("\n")}\n`;
export const numbersCSV = (b: Brief) => `name,label,value_mm,plus_minus_mm,source\n${rows(b).map((r) => `${r.name},"${r.label.replace(/"/g, '""')}",${r.q.value},${r.q.plusMinus},${r.q.source}`).join("\n")}\n`;
export const numbersTable = (b: Brief) => `| | mm | ± (95 %) | from |\n| --- | ---: | ---: | --- |\n${rows(b).map((r) => `| ${r.label.replace(/\|/g, "/")} | ${r.q.value} | ${r.q.plusMinus} | ${r.q.source} |`).join("\n")}\n`;
