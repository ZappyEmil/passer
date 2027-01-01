import { effect } from "@preact/signals";
import { useEffect, useRef, useState } from "preact/hooks";
import { kitSite } from "../../cad/assemble";
import { mounting, Z95 } from "../../cad/site";
import { norm, sub, unit } from "../../core/linalg";
import { geometryAt, geometryOf, measure, sizeKeys, sizeOf } from "../../core/solve";
import { Stage } from "../stage";
import {
  apart, blurry, busy, commitStroke, design, foreign, fronts, ghost, isSample, keyFor, magnify, mount, pickForDistance, project, removePhoto, select, selected, setSpec,
  shots, sizeFor, sizeKey, solution, source, spec, tab, tapCorner, tapThing, thumbs, toast, tool, view,
} from "../state";
import { mm, pm } from "./bits";
import { verdict } from "./parts";
import { Icon } from "./icons";
import { PhotoInput } from "./measure";

let stage: Stage | null = null;
export const theStage = () => stage;

function rail(): Parameters<Stage["setFrame"]>[1] {
  const s = solution.value, sp = spec.value;
  const put = (along: number) => (sp.kind === "mount" ? mounting(project.value, s!, { ...sp, along }) : kitSite(project.value, s!, { ...sp, along }));
  if (!s || (sp.kind === "mount" && sp.grip === "plate")) return null;
  if (sp.kind === "mount" && sp.grip === "pad") return { kind: "plane" };
  const a = put(0), b = put(1);
  if ("error" in a || "error" in b) return null;
  const d = sub(b.frame.o, a.frame.o);
  return norm(d) > 0.5 ? { kind: "line", p: a.frame.o, d: unit(d), span: a.span, flip: 1 } : null;
}

const HINT: Record<string, [string, string]> = {
  pole: ["Draw along one side of the pole", "Now along the other side"],
  edge: ["Draw along the edge", ""],
  hole: ["Drag from the middle of the hole to its rim", ""],
  point: ["Tap the spot", ""],
  block: ["Drag a box over the front of the obstacle", ""],
  face: ["Drag a box over a screen, a button, a port or an opening", ""],
  distance: ["Tap the first thing", "Now the second thing"],
};

export function StageView() {
  const host = useRef<HTMLDivElement>(null), svg = useRef<SVGSVGElement>(null), loupe = useRef<HTMLCanvasElement>(null);
  const [dead, setDead] = useState(false);
  useEffect(() => {
    let st: Stage;
    try {
      st = stage = new Stage(host.current!, svg.current!, loupe.current!, {
        stroke: (ph, a, b, reach) => void commitStroke(ph, { a, b }, reach),
        tap: (ph, p, reach) => (tool.value?.kind === "rect" ? void tapCorner(ph, p) : tool.value?.kind === "face" ? tapThing(ph, p, reach) : void commitStroke(ph, { a: p }, reach)),
        pick: (id, key) => {
          if (tool.value?.kind === "distance") id && pickForDistance(id);
          else if (id) {
            select(id, key as typeof sizeKey.value);
            if (tab.value === "parts") tab.value = "measure";
          }
        },
        slide: ({ along, up }) => {
          const m = mount.value;
          if (!m) return;
          const a = Math.round(Math.max(m.span[0], Math.min(m.span[1], along)));
          if (spec.value.kind === "mount" && spec.value.grip === "pad") setSpec({ along: a, up: Math.round(Math.max(-400, Math.min(400, up))) });
          else if (a !== spec.value.along) setSpec({ along: a });
        },
        moved: () => undefined,
      });
    } catch {
      setDead(true);
      return;
    }
    let first = true, alone = false, grip = "", src = "";
    const off = [
      effect(() => {
        const p = project.value;
        st.setPhotos(p, solution.value, shots.value);
        if (view.value && view.value !== st.current && shots.value.has(view.value)) st.show(view.value, first), (first = false);
      }),
      effect(() => {
        const v = view.value;
        if (v !== st.current && !(v && !shots.peek().has(v))) st.show(v, first), (first = false);
      }),
      effect(() => {
        const d = design.value, m = mount.value;
        st.setFrame(m?.frame ?? null, rail());
        st.along = spec.value.along;
        st.upAt = spec.value.up;
        void d;
      }),
      effect(() => {
        const d = design.value;
        const sp = spec.peek();
        st.setPart(d?.shapes ?? null, sp.kind !== "mount", sp.kind !== "rail");
        const k = d ? sp.kind + sp.grip + sp.carry : "";
        // the room shrinks to the part when a ready-made one is on show, and opens up again after
        if (view.peek() === null && shots.peek().size && st.alone !== alone) st.show(null);
        alone = st.alone;
        if (d && (k !== grip || src !== source.peek())) st.arrive();
        if (d) (grip = k), (src = source.peek());
      }),
      effect(() => st.setAlien(foreign.value)),
      effect(() => st.setFronts(fronts.value)),
      effect(() => {
        st.setApart(apart.value && spec.value.kind !== "mount" && (design.value?.shapes.length ?? 0) > 1 ? 45 : 0);
        if (view.peek() === null && st.alone) st.show(null);
      }),
      effect(() => {
        if (source.value !== "mine" || project.value.photos.length) return;
        st.coach(true);
        st.show(null, true);
        first = true;
      }),
      effect(() => {
        const g = ghost.value;
        if (g?.pose || project.peek().photos.length) st.setGhost(g?.pose ?? null);
        if (g?.pose) st.show(null);
      }),
      effect(() => {
        const s = solution.value, pr = project.value;
        st.selected = selected.value;
        const chosen = pr.features.find((f) => f.id === selected.value);
        st.key = chosen ? keyFor(chosen) : null;
        void sizeKey.value;
        st.magnify = magnify.value;
        st.dims = pr.dims;
        st.labels = [];
        st.unsure = new Map();
        if (s)
          for (const q of [...pr.features, ...pr.dims]) {
            for (const key of "kind" in q ? sizeKeys(q) : ["d" as const]) {
            const m = sizeFor(q.id, key);
            if (m) st.labels.push({ id: q.id, key, text: mm(m.value, Z95 * m.sigma), pm: pm(Z95 * m.sigma) });
            }
          }
        if (s)
          for (const f of pr.features) {
            const k = s.slots.get(f.id), m = sizeOf(s, f, undefined, pr);
            if (m) st.unsure.set(f.id, (Z95 * m.sigma) / 2);
            else if (k && f.kind !== "block") {
              const g = geometryOf(s, f);
              const v = [0, 1, 2].map((i) => measure(s, (p) => {
                const h = geometryAt(p, f, k);
                return h.kind === "block" ? 0 : h.p[i];
              }, s.tension.get(f.id) ?? 1).sigma);
              if (g) st.unsure.set(f.id, Z95 * Math.max(...v));
            }
          }
        st.touch();
      }),
      effect(() => {
        const t = tool.value;
        st.drawing = !!t && t.kind !== "distance";
        st.shape = t?.kind === "hole" ? "ring" : t?.kind === "block" || (t?.kind === "face" && !t.pts) ? "box" : t?.kind === "point" || t?.kind === "rect" || t?.kind === "face" ? "tap" : "line";
        st.pending = t?.kind === "rect" || (t?.kind === "face" && t.pts) ? t.pts! : t && "first" in t && t.first ? t.first : null;
        st.touch();
      }),
    ];
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") tool.value = null;
    };
    addEventListener("keydown", esc);
    return () => {
      off.forEach((f) => f());
      removeEventListener("keydown", esc);
    };
  }, []);

  const t = tool.value, d = design.value, v = d && !foreign.value ? verdict(d.checks) : null;
  const hint = !t ? null
    : t.kind === "rect" ? t.pts.length ? `Corner ${t.pts.length + 1} of 4` : "Tap the four corners. Start at the same one in every photo."
    : t.kind === "face" && t.pts ? t.pts.length ? `Corner ${t.pts.length + 1} of 4` : t.feature ? "Tap the same four corners here" : "Tap the four corners of its front"
    : HINT[t.kind][(t.kind === "distance" ? t.a : t.first) ? 1 : 0];
  const empty = !project.value.photos.length, kit = !!d && spec.value.kind !== "mount";
  return (
    <div class={`stage${t ? " drawing" : ""}`}>
      <div class="canvas" ref={host} role="img" aria-label="Photo with everything that has been measured drawn into it">
        <svg ref={svg} class="ink" aria-hidden="true" />
      </div>
      <canvas ref={loupe} class="loupe" width="264" height="264" hidden />
      {dead && <p class="dead">This browser has WebGL turned off, so the picture cannot be drawn. Measuring and files still work.</p>}
      {busy.value && <p class="busy" role="status"><i />{busy.value}</p>}
      {hint && !busy.value && (
        <div class="hint" role="status"><span>{hint}</span><button type="button" onClick={() => (tool.value = null)}>Cancel</button></div>
      )}
      <div class="view-tools">
        {/* a ready-made part has the picture to itself, with no doubt drawn that could be magnified */}
        {!kit && <button type="button" aria-pressed={magnify.value === 10} onClick={() => (magnify.value = magnify.value === 10 ? 1 : 10)} title="Draw the doubt ten times larger than it is"><Icon n="doubt" /><span>Doubt ×10</span></button>}
        {kit && view.value === null && (d?.shapes.length ?? 0) > 1 && <button type="button" class="yes" aria-pressed={apart.value} onClick={() => (apart.value = !apart.value)}><Icon n="apart" /><span>Take apart</span></button>}
        <button type="button" class="sq" onClick={() => stage?.nudgeZoom(1.35)} aria-label="Zoom in"><Icon n="plus" /></button>
        <button type="button" class="sq" onClick={() => stage?.nudgeZoom(1 / 1.35)} aria-label="Zoom out"><Icon n="minus" /></button>
      </div>
      {v && !t && !busy.value && (
        <button type="button" class={`fit ${v.tone}`} onClick={() => document.getElementById("fit")?.scrollIntoView({ block: "start", behavior: "smooth" })}>
          <Icon n={v.tone === "ok" ? "check" : "alert"} />{v.word} <b>{v.pct}</b>
        </button>
      )}
      {!empty && <Film />}
    </div>
  );
}

function Film() {
  const pr = project.value, s = solution.value, lost = new Map(s?.lost.map((l) => [l.id, l.why]));
  const bar = useRef<HTMLDivElement>(null);
  const v = view.value;
  useEffect(() => bar.current?.querySelector("[aria-pressed=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" }), [v]);
  return (
    <div class="film" ref={bar}>
      <button type="button" class="three" aria-pressed={v === null} disabled={!s} onClick={() => (view.value = null)}><Icon n="orbit" s={22} />3D</button>
      {pr.photos.map((p, i) => {
        const why = lost.get(p.id) ?? (blurry.value.has(p.id) ? "Looks blurry. A sharper photo would measure better." : undefined);
        return (
          <span class="frame" key={p.id}>
            <button type="button" aria-pressed={v === p.id} onClick={() => (view.value = p.id)} title={why} aria-label={`Photo ${i + 1}${why ? `. ${why}` : ""}`}>
              {thumbs.value.get(p.id) && <img src={thumbs.value.get(p.id)} alt="" />}
              {why && <span class="warn"><Icon n="alert" s={16} /></span>}
            </button>
            {!isSample.value && v === p.id && <button type="button" class="drop" onClick={() => removePhoto(p.id)} aria-label={`Remove photo ${i + 1}`}><Icon n="close" s={14} /></button>}
          </span>
        );
      })}
      {!isSample.value && <label class="add" title="Add photos"><Icon n="plus" /><span class="vh">Add photos</span><PhotoInput /></label>}
    </div>
  );
}

export function Toast() {
  const t = toast.value;
  useEffect(() => {
    if (!t) return;
    const id = setTimeout(() => (toast.value = null), t.kind === "bad" ? 8000 : 4500);
    return () => clearTimeout(id);
  }, [t]);
  return <div class="toasts" role="status" aria-live="polite">{t && <p key={t.n} class={t.kind}><span>{t.text}</span><button type="button" onClick={() => (toast.value = null)} aria-label="Dismiss"><Icon n="close" s={16} /></button></p>}</div>;
}
