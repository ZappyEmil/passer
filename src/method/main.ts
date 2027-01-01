import "@fontsource-variable/schibsted-grotesk/wght.css";
import "../styles/base.css";
import "../styles/method.css";
import data from "./bench.json";

const NS = "http://www.w3.org/2000/svg";
type Attrs = Record<string, string | number>;
const el = (tag: string, a: Attrs = {}, text?: string) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(a)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e;
};
const html = (s: string) => {
  const t = document.createElement("template");
  t.innerHTML = s;
  return t.content;
};
const pct = (v: number) => `${(v * 100).toFixed(1)} %`;

const tip = document.createElement("div");
tip.className = "tip-box";
tip.hidden = true;
document.body.append(tip);
function hover(t: Element, text: string) {
  const show = (x: number, y: number) => {
    tip.textContent = text;
    tip.hidden = false;
    const w = tip.offsetWidth;
    tip.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, x - w / 2))}px`;
    tip.style.top = `${y - tip.offsetHeight - 14}px`;
  };
  t.addEventListener("pointermove", (e) => show((e as PointerEvent).clientX, (e as PointerEvent).clientY));
  t.addEventListener("pointerleave", () => (tip.hidden = true));
  t.setAttribute("tabindex", "0");
  t.setAttribute("aria-label", text);
  t.addEventListener("focus", () => {
    const r = t.getBoundingClientRect();
    show(r.left + r.width / 2, r.top);
  });
  t.addEventListener("blur", () => (tip.hidden = true));
}
const table = (head: string[], rows: (string | number)[][]) =>
  html(`<details><summary>The numbers</summary><div class="scroll"><table><thead><tr>${head.map((h) => `<th scope="col">${h}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => (i ? `<td>${c}</td>` : `<th scope="row">${c}</th>`)).join("")}</tr>`).join("")}</tbody></table></div></details>`);

/** Charts are drawn at the size they are shown, so text stays readable on a phone. */
function draw(f: HTMLElement, paint: (w: number) => SVGElement) {
  const box = document.createElement("div");
  f.append(box);
  let last = 0;
  new ResizeObserver(([e]) => {
    const w = Math.round(e.contentRect.width);
    if (!w || w === last) return;
    last = w;
    box.replaceChildren(paint(w));
  }).observe(box);
}
const fig = (k: string) => document.querySelector<HTMLElement>(`[data-chart=${k}]`)!;
const caption = (f: HTMLElement, t: string) => f.append(html(`<figcaption>${t}</figcaption>`));

{
  const f = fig("coverage"), C = data.coverage;
  draw(f, (w) => {
    const row = 54, top = 30, h = top + C.length * row + 30, x0 = 6, x1 = w - 52;
    const X = (v: number) => x0 + ((v - 0.9) / 0.1) * (x1 - x0);
    const s = el("svg", { viewBox: `0 0 ${w} ${h}`, height: h, role: "img", "aria-label": "Share of real sizes inside the interval, by setup. All are above 95 %." });
    s.append(el("path", { class: "ref", d: `M${X(0.95)} ${top - 8}V${h - 24}` }), el("text", { class: "axis strong", x: X(0.95), y: 14, "text-anchor": "middle" }, "95 % promised"));
    for (const v of [0.9, 0.925, 0.975, 1]) {
      s.append(el("path", { class: "grid", d: `M${X(v)} ${top}V${h - 24}` }), el("text", { class: "axis", x: X(v), y: h - 6, "text-anchor": v === 0.9 ? "start" : "middle" }, `${v * 100} %`));
    }
    C.forEach((c, i) => {
      const y = top + i * row + 20;
      s.append(el("text", { x: x0, y: y }, c.name), el("path", { class: "stem", d: `M${x0} ${y + 16}H${X(c.covered)}` }), el("circle", { class: "dot", cx: X(c.covered), cy: y + 16, r: 6 }), el("text", { class: "val", x: X(c.covered) + 12, y: y + 21 }, pct(c.covered)));
      const hit = el("rect", { class: "hit", x: 0, y: y - 16, width: w, height: row });
      hover(hit, `${c.name}: ${pct(c.covered)} of ${c.n} sizes inside. ${c.refused ? `${c.refused} refused as not measurable.` : "None refused."}`);
      s.append(hit);
    });
    return s;
  });
  caption(f, `Simulated, ${data.runs} scenes per row, four sizes in each. The axis starts at 90 %.`);
  f.append(table(["Setup", "Inside", "Pole", "Hole", "Hole spacing", "Thickness", "Refused"], C.map((c) => [c.name, pct(c.covered), pct(c.kinds.pole), pct(c.kinds.hole), pct(c.kinds.spacing), pct(c.kinds.thickness), c.refused])));
}
{
  const G = data.gadgets, rows = [["Width and height", "size"], ["Thickness", "thickness"], ["Corner radius", "radius"], ["Size of a detail", "detail"], ["Place of a detail", "place"]] as const;
  fig("gadgets").append(html(`<div class="scroll"><table class="grid-table"><thead><tr><th scope="col">Size</th>${G.map((g) => `<th scope="col">${g.name}</th>`).join("")}</tr></thead><tbody>${rows.map(([name, k]) => `<tr><th scope="row">${name}</th>${G.map((g) => `<td>${pct(g.kinds[k].covered)}<br><small>±${g.kinds[k].pm.toFixed(2)}</small></td>`).join("")}</tr>`).join("")}<tr><th scope="row">All of them</th>${G.map((g) => `<td><b>${pct(g.covered)}</b></td>`).join("")}</tr></tbody></table></div>`));
  caption(fig("gadgets"), `How many were inside, and the typical interval in mm. Simulated things of 60 to 170 mm with a screen and a button, ${G[0].n.toLocaleString("en")} sizes per setup. Each had a hidden gap of its own, 0.1 to 0.7 mm, or up to 1.4 mm with rounded edges.`);
}
{
  const f = fig("photos"), P = data.photos;
  draw(f, (w) => {
    const h = 300, L = 44, R = w - 12, T = 24, B = h - 46, max = 1.25;
    const X = (n: number) => L + 14 + ((n - 2) / 6) * (R - L - 28), Y = (v: number) => B - (v / max) * (B - T);
    const s = el("svg", { viewBox: `0 0 ${w} ${h}`, height: h, role: "img", "aria-label": "Width of the interval for a pole by number of photos, with and without a ruler check." });
    for (const v of [0, 0.25, 0.5, 0.75, 1, 1.25]) s.append(el("path", { class: "grid", d: `M${L} ${Y(v)}H${R}` }), el("text", { class: "axis", x: L - 8, y: Y(v) + 5, "text-anchor": "end" }, v ? `±${v}` : "0"));
    s.append(el("text", { class: "axis", x: L, y: 12 }, "mm"), el("text", { class: "axis", x: (L + R) / 2, y: h - 4, "text-anchor": "middle" }, "photos"));
    for (const [k, name] of [["unchecked", "Sheet not checked"], ["checked", "Sheet checked with a ruler"]] as const) {
      s.append(el("path", { class: `line ${k}`, d: P.map((p, i) => `${i ? "L" : "M"}${X(p.n)} ${Y(p[k])}`).join("") }));
      for (const p of P) s.append(el("circle", { class: `pt ${k}`, cx: X(p.n), cy: Y(p[k]), r: 4.5 }));
      const last = P[P.length - 1];
      s.append(el("text", { class: "val", x: X(8) + 6, y: Y(last[k]) - 14, "text-anchor": "end" }, name));
    }
    P.forEach((p) => {
      s.append(el("text", { class: "axis", x: X(p.n), y: B + 20, "text-anchor": "middle" }, String(p.n)));
      const hit = el("rect", { class: "hit", x: X(p.n) - (R - L) / 14, y: T, width: (R - L) / 7, height: B - T });
      hover(hit, `${p.n} photos: ±${p.checked} mm with a ruler check, ±${p.unchecked} mm without`);
      s.append(hit);
    });
    return s;
  });
  caption(f, "Simulated. Typical interval on the diameter of a 20 to 60 mm pole, photographed from about 70 cm.");
  f.append(table(["Photos", "Checked", "Not checked"], P.map((p) => [p.n, `±${p.checked} mm`, `±${p.unchecked} mm`])));
}
{
  const f = fig("samples"), S = data.samples;
  draw(f, (w) => {
    const row = 56, top = 30, h = top + S.length * row + 30, m = w / 2;
    const max = Math.ceil(2 * Math.max(...S.map((c) => Math.abs(c.value - c.truth) + c.pm))) / 2, ticks = Array.from({ length: Math.floor(max) }, (_, i) => i + 1).flatMap((v) => [-v, v]);
    const X = (v: number) => m + (v / max) * (m - 24);
    const s = el("svg", { viewBox: `0 0 ${w} ${h}`, height: h, role: "img", "aria-label": "Error of each measured sample size with its interval. Every interval includes zero." });
    for (const v of ticks) s.append(el("path", { class: "grid", d: `M${X(v)} ${top}V${h - 24}` }), el("text", { class: "axis", x: X(v), y: h - 6, "text-anchor": "middle" }, `${v > 0 ? "+" : "−"}${Math.abs(v)}`));
    s.append(el("path", { class: "ref", d: `M${X(0)} ${top - 8}V${h - 24}` }), el("text", { class: "axis strong", x: X(0), y: 14, "text-anchor": "middle" }, "real size"), el("text", { class: "axis", x: X(0), y: h - 6, "text-anchor": "middle" }, "mm"));
    S.forEach((c, i) => {
      const e = c.value - c.truth, y = top + i * row + 38;
      s.append(el("text", { x: 6, y: y - 16 }, `${c.name}, ${c.truth} mm`), el("rect", { class: "range", x: X(e - c.pm), y: y - 8, width: X(e + c.pm) - X(e - c.pm), height: 16 }), el("circle", { class: "dot", cx: X(e), cy: y, r: 6 }));
      const hit = el("rect", { class: "hit", x: 0, y: y - 34, width: w, height: row });
      hover(hit, `${c.name}: measured ${c.value} ± ${c.pm} mm, real ${c.truth} mm`);
      s.append(hit);
    });
    return s;
  });
  caption(f, "Dot: how far the measured size is from the real one. Dashed band: the interval Passer gave.");
  f.append(table(["What", "Measured", "Real", "Off by"], S.map((c) => [`${c.scene}: ${c.name}`, `${c.value} ± ${c.pm} mm`, `${c.truth} mm`, `${Math.abs(c.value - c.truth).toFixed(2)} mm`])));
  const r = data.real;
  document.getElementById("real")!.textContent = `One real photograph is in the tests too: a printed calibration board from the OpenCV documentation, 640 pixels wide. All ${r.markers} codes are read correctly. With the other codes as the ruler, their 20 mm sides come out at ${r.mean.toFixed(1)} mm on average, with single sides off by up to ${r.worst.toFixed(1)} mm. That is one small photo without lens correction, so it shows that the codes are read, not how good a full measurement is.`;
}
