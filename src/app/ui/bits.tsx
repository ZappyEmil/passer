import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Icon } from "./icons";

const still = matchMedia("(prefers-reduced-motion: reduce)");

/** A number that glides to its new value. */
export function useGlide(v: number, ms = 450): number {
  const [x, set] = useState(v);
  const at = useRef(v);
  useEffect(() => {
    const from = at.current;
    if (still.matches || !Number.isFinite(from) || from === v) {
      at.current = v;
      set(v);
      return;
    }
    const t0 = performance.now();
    let id = 0;
    const go = (t: number) => {
      const k = Math.min(1, (t - t0) / ms), e = 1 - (1 - k) ** 4;
      at.current = from + (v - from) * e;
      set(at.current);
      if (k < 1) id = requestAnimationFrame(go);
    };
    id = requestAnimationFrame(go);
    return () => cancelAnimationFrame(id);
  }, [v, ms]);
  return x;
}

// through two decimals first, so that the panel and the exported files round the same way
const r2 = (v: number) => Math.round(v * 100) / 100;
export const mm = (v: number, u: number) => r2(v).toFixed(u < 0.095 ? 2 : u < 2 ? 1 : 0);
export const pm = (u: number) => `±${u < 0.095 ? u.toFixed(2) : u < 9.5 ? r2(u).toFixed(1) : u.toFixed(0)}`;

/** Labelled native slider. The filled part follows `--control-value`, which the page keeps in step. */
export function Slider(p: { label: string; value: number; min: number; max: number; step?: number; unit?: string; note?: string; on: (v: number) => void }) {
  const el = useRef<HTMLInputElement>(null);
  const min = Math.min(p.min, p.value), max = Math.max(p.max, p.value);
  useLayoutEffect(() => el.current!.style.setProperty("--control-value", `${((p.value - min) / (max - min || 1)) * 100}%`), [p.value, min, max]);
  const text = `${+p.value.toFixed(1)}${p.unit ?? " mm"}`;
  return (
    <label class="slider">
      <span class="row"><span>{p.label}</span><output>{text}</output></span>
      <input ref={el} type="range" min={min} max={max} step={p.step ?? 1} value={p.value} aria-valuetext={text}
        onInput={(e) => p.on(+e.currentTarget.value)} />
      {p.note && <small>{p.note}</small>}
    </label>
  );
}

/** Number typed from a real instrument. Accepts a comma as the decimal sign. */
export function Reading(p: { label: string; id?: string; value?: number; placeholder: string; cta: string; unit?: string; on: (v: number | undefined) => void; ok: (v: number) => boolean; bad: string }) {
  const [t, set] = useState(p.value?.toString() ?? "");
  const [err, setErr] = useState(false);
  useEffect(() => set(p.value?.toString() ?? ""), [p.value]);
  const send = (e: Event) => {
    e.preventDefault();
    const s = t.trim().replace(",", ".");
    if (!s) return setErr(false), p.on(undefined);
    const v = +s;
    if (!Number.isFinite(v) || !p.ok(v)) return setErr(true);
    setErr(false);
    p.on(v);
  };
  const id = p.id ?? `r-${p.label.replace(/\W+/g, "-")}`;
  const same = t.trim().replace(",", ".") === (p.value?.toString() ?? "");
  return (
    <form class="reading" onSubmit={send} noValidate>
      <label for={id}>{p.label}</label>
      <span class="field">
        <input id={id} inputMode="decimal" autocomplete="off" value={t} placeholder={p.placeholder} aria-invalid={err} aria-describedby={err ? `${id}-e` : undefined} onInput={(e) => set(e.currentTarget.value)} />
        <span class="unit">{p.unit ?? "mm"}</span>
      </span>
      <button class="btn quiet" disabled={same}>{!t.trim() && p.value ? "Clear" : p.cta}</button>
      {err && <p class="err" id={`${id}-e`} role="alert">{p.bad}</p>}
    </form>
  );
}

/**
 * The measured size on a steel-tape look-alike. The dashed pink band is the
 * doubt, the green bar below is what the part accepts.
 */
export function Tape({ v, u, window: w, truth }: { v: number; u: number; window?: { lo: number; hi: number; s: number } | null; truth?: number | null }) {
  const W = 360, H = w ? 116 : 78;
  const need = Math.max(u * 3.2, w ? Math.max(Math.abs(w.hi - v), Math.abs(v - w.lo)) * 1.25 : 0, 1.5);
  const cx = useGlide(v), half = useGlide(need), du = useGlide(u);
  const k = W / (2 * half), X = (q: number) => W / 2 + (q - cx) * k;
  const [minor, major] = [[0.1, 1], [0.2, 1], [0.5, 5], [1, 10], [2, 10], [5, 50], [10, 100]].find(([m]) => m * k > 5.2) ?? [20, 100];
  const every = [minor * 5, major, major * 2].find((q) => q * k > 34 && Math.abs(q / minor - Math.round(q / minor)) < 1e-6) ?? major * 5;
  const ticks = [];
  for (let i = Math.ceil((cx - half) / minor); i <= (cx + half) / minor; i++) {
    const q = i * minor, big = Math.abs(q / major - Math.round(q / major)) < 1e-6, mid = Math.abs(q / (minor * 5) - Math.round(q / (minor * 5))) < 1e-6;
    const lab = Math.abs(q / every - Math.round(q / every)) < 1e-6;
    ticks.push(
      <g key={i} transform={`translate(${X(q).toFixed(2)} 0)`}>
        <path d={`M0 62V${big ? 40 : mid ? 47 : 53}`} />
        {lab && <text y="33" class={big ? "big" : ""}>{+q.toFixed(1)}</text>}
      </g>,
    );
  }
  return (
    <svg class="tape" viewBox={`0 0 ${W} ${H}`} role="img"
      aria-label={`${v.toFixed(2)} millimetres, plus or minus ${u.toFixed(2)}${w ? `. The part accepts ${w.lo.toFixed(1)} to ${w.hi.toFixed(1)}` : ""}`}>
      <rect class="steel" x="0" y="16" width={W} height="46" />
      <g class="ticks">{ticks}</g>
      <rect class="band" x={X(cx - du)} y="10" width={Math.max(2, du * 2 * k)} height="58" />
      <path class="needle" d={`M${W / 2} 39V76`} />
      {truth != null && (
        <g class="truth" transform={`translate(${X(truth).toFixed(1)} 0)`}><path d="M0 2V76M-5 2H5L0 9Z" /></g>
      )}
      {w && (
        <g class="accept">
          <path d={`M${Math.max(2, X(w.lo))} 84v10H${Math.min(W - 2, X(w.hi))}V84`} />
          <text x={Math.max(92, Math.min(W - 92, (Math.max(2, X(w.lo)) + Math.min(W - 2, X(w.hi))) / 2))} y="110" text-anchor="middle">part accepts {w.lo.toFixed(1)} to {w.hi.toFixed(1)}</text>
        </g>
      )}
    </svg>
  );
}

export const Section = ({ title, children, aside }: { title: string; children: ComponentChildren; aside?: ComponentChildren }) => (
  <section class="sec">
    <div class="row head"><h2>{title}</h2>{aside}</div>
    {children}
  </section>
);

export const Btn = (p: { icon?: string; kind?: "main" | "quiet" | "line"; on: () => void; children: ComponentChildren; disabled?: boolean; title?: string }) => (
  <button type="button" class={`btn ${p.kind ?? "line"}`} onClick={p.on} disabled={p.disabled} title={p.title}>{p.icon && <Icon n={p.icon} />}{p.children}</button>
);

export function saveFile(data: Uint8Array | string, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "part";
