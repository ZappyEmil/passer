import { useEffect, useState } from "preact/hooks";
import { GAUGE_SIGMA } from "../../cad/gauge";
import { Z95 } from "../../cad/site";
import type { Feature, FeatureKind, Side } from "../../core/model";
import { restSigma, SIZE_NAMES, sizeKeys } from "../../core/solve";
import { RECTS, sheetPDF, type TargetKind } from "../../core/target";
import { work } from "../rpc";
import {
  advice, edit, ghost, isSample, keyFor, pickForDistance, problem, project, refresh, remove, say, SAMPLES, select, selected, sizeFor, sizeKey, solution, source,
  startTool, tool, truth, view, type ToolKind,
} from "../state";
import { HUES } from "../stage";
import { mm, pm, Reading, saveFile, Section, slug, Tape } from "./bits";
import { Icon } from "./icons";

export const printSheet = (p: "a4" | "letter") => {
  const size = p === "a4" ? { w: 210, h: 297 } : { w: 215.9, h: 279.4 };
  saveFile(sheetPDF(size), `passer-sheet-${p}.pdf`, "application/pdf");
};

export const SheetButtons = () => (
  <div class="pair">
    <button type="button" class="btn line" onClick={() => printSheet("a4")}><Icon n="sheet" />A4 sheet</button>
    <button type="button" class="btn line" onClick={() => printSheet("letter")}><Icon n="sheet" />Letter sheet</button>
  </div>
);

const ICON: Record<FeatureKind, string> = { pole: "pole", edge: "edge", hole: "hole", point: "point", block: "block", face: "face" };
const iconOf = (f: Feature) => (f.kind === "face" && (f.on || f.flush) ? "detail" : ICON[f.kind]);

export function Measure() {
  const pr = project.value, s = solution.value;
  const sample = SAMPLES.find((q) => q.id === source.value);
  if (!pr.photos.length && !isSample.value) return <Start />;
  return (
    <>
      <div class="sec intro">
        <h1>{sample?.title ?? pr.name}</h1>
        {sample ? <p>{sample.story}</p> : s && !pr.features.length && <p>{s.cams.length === 1 ? "One photo is placed. Add at least one more, from further to the side, to measure things that stick out." : `${s.cams.length} photos are placed. Now pick what you want to measure and draw it in the picture.`}</p>}
      </div>
      {problem.value && <p class="note bad"><Icon n="alert" />{problem.value}</p>}
      {s && <Focus key={`${selected.value} ${sizeKey.value}`} />}
      {s && <List />}
      {s && <Add />}
      <Scale />
      {sample && (
        <p class="fine">
          The sample photos are rendered from a 3D scene where every size is known, with lens distortion, noise and JPEG added. That is why you can check the answer. Your own photos go through the same code.
        </p>
      )}
    </>
  );
}

/** The one number in focus, and everything worth knowing about it. */
function Focus() {
  const id = selected.value, pr = project.value, s = solution.value!;
  const [shown, show] = useState(false);
  const f = pr.features.find((q) => q.id === id), d = pr.dims.find((q) => q.id === id);
  const it = f ?? d;
  if (!pr.features.length) return null;
  if (!id || !it) return <p class="note">Pick something in the picture or in the list to see how well it is known.</p>;
  const keys = f ? sizeKeys(f) : [], key = f ? keyFor(f) : null;
  const m = sizeFor(id), why = s.failed.get(id);
  const real = truth.value?.[!key || key === keys[0] ? id : `${id}:${key}`];
  const side = f?.kind === "face" && (key === "w" || key === "h" || (key === "z" && !f.on)) ? (key as Side) : null;
  const direct = !f || side || key === "d";
  void [0];
  if (!m) return f ? <NoSize id={id} why={why} /> : null;
  const u = Z95 * m.sigma;
  // a radius this uncertain was never seen
  const unseen = key === "r" && u >= 3;
  const reading = side ? f!.readings?.[side] : direct ? it.reading : undefined, t = f ? s.tension.get(f.id) ?? 1 : 1;
  // how flat the thing and the paper lie on the table is not something a photo shows
  const lies = f && key === "z" ? (restSigma(f) / m.sigma) ** 2 : 0, left = 1 - lies;
  const parts = [
    { k: "picking", label: "Finding the edges", v: m.from.picking * left }, { k: "camera", label: "Camera position", v: m.from.camera * left }, { k: "sheet", label: "Print scale", v: m.from.sheet * left },
    { k: "lies", label: "How flat it lies", v: lies },
  ].filter((q) => q.v > 0.015);
  return (
    <section class="sec focus">
      <div class="row head">
        <h2><i class="dot" style={{ background: f ? HUES[f.hue % 6] : "var(--ink)" }} />{it.name}{key ? `, ${SIZE_NAMES[key]}` : ""}</h2>
        {!isSample.value && <button type="button" class="icon-btn" onClick={() => remove(id)} aria-label={`Delete ${it.name}`}><Icon n="trash" /></button>}
      </div>
      {unseen ? <p class="say">The corners look sharp from here, or too little of them shows. Anything from 0 to {Math.round(u)} mm is possible.</p> : <>
      <p class="big"><span>{mm(m.value, u)}</span> <span class="pm">{pm(u)}</span> <span class="u">mm</span></p>
      <Tape v={m.value} u={u} truth={shown ? real : null} />
      <p class="say">Most likely between <b>{(m.value - u).toFixed(1)}</b> and <b>{(m.value + u).toFixed(1)}</b> mm. In 19 of 20 cases the real size is in there.</p></>}
      {keys.length > 1 && (
        <div class="sizes" role="group" aria-label={`Sizes of ${it.name}`}>
          {keys.map((k) => {
            const q = sizeFor(id, k)!, v = Z95 * q.sigma, blind = k === "r" && v >= 3;
            return <button type="button" key={k} aria-pressed={k === key} onClick={() => select(id, k)}><span>{SHORT[k] ?? SIZE_NAMES[k]}</span><b>{blind ? "not seen" : <>{mm(q.value, v)} <em>{pm(v)}</em></>}</b></button>;
          })}
        </div>
      )}
      {real !== undefined && !unseen && (shown
        ? <p class="reveal"><Icon n={Math.abs(real - m.value) <= u ? "check" : "alert"} />Modelled at {real.toFixed(2)} mm. {Math.abs(real - m.value) <= u ? "Inside" : "Outside"} the interval, off by {Math.abs(real - m.value).toFixed(2)} mm.</p>
        : <button type="button" class="btn line" onClick={() => show(true)}>Show the real size</button>)}
      {t > 2.5 && <p class="note bad"><Icon n="alert" />The photos disagree here, so the interval is {t.toFixed(1)} times wider. Delete it and trace it again if you can.</p>}
      <div class="from">
        <h3>Where the doubt comes from</h3>
        <div class="bar" aria-hidden="true">{parts.map((q) => <i key={q.k} class={q.k} style={{ flexGrow: q.v }} />)}</div>
        <ul>{parts.map((q) => <li key={q.k}><i class={`dot ${q.k}`} />{q.label} <b>{Math.round(q.v * 100)} %</b></li>)}</ul>
      </div>
      {advice.value.length > 0 && !reading && (
        <div class="helps">
          <h3>What would help most</h3>
          <ul>
            {advice.value.map((a) => (
              <li key={a.kind}>
                <button type="button" class="tip" aria-pressed={ghost.value === a} onClick={() => act(a.kind, id, m.value, u, !!f)}>
                  <Icon n={{ ruler: "ruler", photo: "camera", caliper: "caliper", gauge: "gauge" }[a.kind]} />
                  <span><b>{a.title}</b><small>{a.why}</small></span>
                  <span class="gain">{pm(Z95 * a.sigma)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {direct && <Reading id="reading" label="Read by caliper or gauge" value={reading?.value} placeholder={mm(m.value, u)} cta="Use it"
        ok={(v) => v > 0 && v < 5000} bad="Type a size in millimetres, for example 42.4."
        on={(v) => {
          if (v !== undefined && Math.abs(v - m.value) > 4 * m.sigma + 0.3) say(`That is ${Math.abs(v - m.value).toFixed(1)} mm from what the photos say. Check that both measure the same thing.`, "bad");
          const r = v === undefined ? undefined : { value: v, sigma: 0.05, by: "caliper" as const };
          edit(id, side ? { readings: { ...f!.readings, [side]: r } } : { reading: r });
        }} />}
      {f?.kind === "face" && !f.flush && !isSample.value && <label class="check"><input type="checkbox" checked={!!f.soft} onChange={(e) => edit(id, { soft: e.currentTarget.checked || undefined })} /><span>The edges are rounded over<small>The outline is then harder to see, and the interval grows.</small></span></label>}
      {f && !isSample.value && <Name f={f} />}
    </section>
  );
}

function act(kind: string, id: string, size: number, u: number, round: boolean) {
  const f = project.value.features.find((q) => q.id === id);
  if (kind === "ruler") document.getElementById("rule-x")?.focus();
  else if (kind === "caliper") document.getElementById("reading")?.focus();
  else if (kind === "photo") {
    const a = advice.value.find((q) => q.kind === "photo")!;
    ghost.value = ghost.value === a ? null : a;
    if (ghost.value) view.value = null;
  } else void work.gauge(round && f?.kind === "hole" ? "hole" : "outside", size, u).then((g) => {
    saveFile(g.file, `taper-gauge-${g.from}-${g.to}.3mf`, "model/3mf");
    say(`Gauge for ${g.from} to ${g.to} mm saved. Its reading is good to ±${(Z95 * GAUGE_SIGMA).toFixed(1)} mm.`);
  }, (e: Error) => say(e.message, "bad"));
}

function NoSize({ id, why }: { id: string; why?: string }) {
  const f = project.value.features.find((q) => q.id === id)!;
  return (
    <section class="sec focus">
      <div class="row head">
        <h2><i class="dot" style={{ background: HUES[f.hue % 6] }} />{f.name}</h2>
        {!isSample.value && <button type="button" class="icon-btn" onClick={() => remove(id)} aria-label={`Delete ${f.name}`}><Icon n="trash" /></button>}
      </div>
      {why ? (
        <>
          <p class="say">{why}</p>
          <button type="button" class="btn main" onClick={() => startTool(f.kind === "face" && (f.on || f.flush) ? "detail" : f.kind, id)}><Icon n={iconOf(f)} />Mark it in this photo</button>
        </>
      ) : f.kind === "block" ? (
        <>
          <p class="say">The part has to stay clear of this. The outline comes from the photo, the depth is typed by you.</p>
          <Reading label="Stands out from the surface" value={f.depth} placeholder="20" cta="Set" ok={(v) => v >= 0 && v < 2000} bad="Type a depth in millimetres, for example 12." on={(v) => edit(id, { depth: v ?? 20 })} />
        </>
      ) : <p class="say">{f.kind === "edge" ? "An edge has a place but no size of its own. Mark a second one, or measure the distance to something else." : "A point has a place but no size. Measure the distance to something else."}</p>}
      {!isSample.value && <Name f={f} />}
    </section>
  );
}

const SHORT: Partial<Record<string, string>> = { left: "from left", right: "from right", top: "from top", bottom: "from bottom" };
const USUAL = ["Screen", "USB-C port", "Button", "Camera", "Speaker", "Card slot", "Cable", "Vent", "Light", "Plug"];
const Name = ({ f: { id, name, on } }: { f: Feature }) => (
  <label class="name">Name<input value={name} list={on ? "usual" : undefined} onChange={(e) => edit(id, { name: e.currentTarget.value.trim() || name })} />
    {on && <datalist id="usual">{USUAL.map((u) => <option key={u} value={u} />)}</datalist>}
  </label>
);

function List() {
  const pr = project.value, s = solution.value!;
  if (!pr.features.length) return null;
  const row = (id: string, name: string, icon: string, hue: string | null, f?: Feature) => {
    const m = f?.kind === "face" ? sizeFor(id, "w") : f ? sizeFor(id, "d") : sizeFor(id), tall = f?.kind === "face" ? sizeFor(id, "h") : null, pairing = tool.value?.kind === "distance" && hue !== null;
    return (
      <li key={id} class={f?.on ? "under" : undefined}>
        <button type="button" class="item" aria-pressed={pairing ? tool.value?.kind === "distance" && tool.value.a === id : selected.value === id} onClick={() => (pairing ? pickForDistance(id) : select(id))}>
          <span class="ico" style={hue ? { color: hue } : undefined}><Icon n={icon} /></span>
          <span>{name}</span>
          <span class="val">{s.failed.has(id) ? "needs another photo" : m && tall ? `${mm(m.value, Z95 * m.sigma)} × ${mm(tall.value, Z95 * tall.sigma)}` : m ? <>{mm(m.value, Z95 * m.sigma)} <em>{pm(Z95 * m.sigma)}</em></> : ""}</span>
        </button>
      </li>
    );
  };
  return (
    <Section title="Measured">
      <ul class="items">
        {pr.dims.map((d) => row(d.id, d.name, "distance", null))}
        {pr.features.filter((f) => !f.on).flatMap((f) => [f, ...pr.features.filter((d) => d.on === f.id)]).map((f) => row(f.id, f.name, iconOf(f), HUES[f.hue % 6], f))}
      </ul>
    </Section>
  );
}

const TOOLS: { k: ToolKind; label: string }[] = [
  { k: "face", label: "Thing" }, { k: "detail", label: "Detail" }, { k: "hole", label: "Hole" }, { k: "distance", label: "Distance" },
  { k: "pole", label: "Pole" }, { k: "edge", label: "Edge" }, { k: "point", label: "Point" }, { k: "block", label: "Obstacle" },
];
function Add() {
  const t = tool.value, on = t?.kind === "face" && !t.pts ? "detail" : t?.kind, few = project.value.features.length < 2;
  return (
    <Section title={project.value.features.length ? "Measure something else" : "What do you want to measure?"}>
      {!project.value.features.length && <p class="say">For a gadget or a box, start with Thing and tap its four corners in two photos. Add screens, ports and buttons with Detail.</p>}
      <div class="tools">
        {TOOLS.map((t) => (
          <button type="button" key={t.k} class="tool" aria-pressed={on === t.k} disabled={t.k === "distance" && few} onClick={() => (on === t.k ? (tool.value = null) : startTool(t.k))}>
            <Icon n={t.k} s={24} />{t.label}
          </button>
        ))}
      </div>
    </Section>
  );
}

function Scale() {
  const pr = project.value, c = pr.check;
  const set = (k: "x" | "y", v?: number) => void refresh({ ...pr, check: { ...pr.check, [k]: v } });
  if (pr.target !== "sheet") {
    const r = RECTS[pr.target], need = pr.photos.filter((p) => !p.rect).length;
    return (
      <Section title="Reference">
        <p class="say">{r.label}, {r.w} × {r.h} mm. {need ? "Tap its four corners in each photo." : "All corners are set."} The printed sheet gives much tighter numbers.</p>
        <div class="pair">
          <button type="button" class="btn line" onClick={() => { const q = pr.photos.find((p) => !p.rect); if (q) view.value = q.id; startTool("rect"); }}>Tap the corners</button>
          <Target />
        </div>
      </Section>
    );
  }
  return (
    <Section title="Is the printed sheet the right size?">
      <p class="say">{c?.x && c?.y ? "Checked with a ruler. All sizes use these readings." : "Printers often shrink a page a little. Measure the two long lines on the sheet and type what the ruler says."}</p>
      <div class="rules">
        <Reading id="rule-x" label="The 100 mm line" value={c?.x} placeholder="100" cta="Set" ok={(v) => v > 80 && v < 120} bad="Type what the ruler shows, close to 100." on={(v) => set("x", v)} />
        <Reading label="The 150 mm line" value={c?.y} placeholder="150" cta="Set" ok={(v) => v > 120 && v < 180} bad="Type what the ruler shows, close to 150." on={(v) => set("y", v)} />
      </div>
      <SheetButtons />
      {!isSample.value && <Target />}
    </Section>
  );
}

const Target = () => (
  <label class="name">Reference in the photos
    <select value={project.value.target} onChange={(e) => void refresh({ ...project.value, target: e.currentTarget.value as TargetKind })}>
      <option value="sheet">Passer sheet</option>
      {Object.entries(RECTS).map(([k, r]) => <option key={k} value={k}>{r.label}</option>)}
    </select>
  </label>
);

/** First run with your own things. */
function Start() {
  useEffect(() => void (view.value = null), []);
  return (
    <>
      <div class="sec intro">
        <h1>Measure your own thing</h1>
        <p>You need a printer, some tape and the phone you already have. Photos stay in this browser.</p>
      </div>
      <ol class="steps">
        <li>
          <h2>Print the sheet</h2>
          <p>At 100 %, not “fit to page”. Any paper will do, as long as it lies flat.</p>
          <SheetButtons />
        </li>
        <li>
          <h2>Tape it next to the thing</h2>
          <p>On the same wall or table, within a hand’s width. Put the flat side of the paper tight against the surface.</p>
        </li>
        <li>
          <h2>Take three to five photos</h2>
          <p>Get the whole sheet and the thing in every photo. Step sideways between them, about half a metre away, at 1× zoom.</p>
          <label class="btn main"><Icon n="camera" />Choose photos<PhotoInput /></label>
        </li>
      </ol>
      <div class="sec"><Target /><p class="fine">No printer? Use a sheet of plain paper or a bank-size card and tap its corners. Expect wider intervals.</p></div>
    </>
  );
}

import { addPhotos } from "../state";
export const PhotoInput = () => (
  <input type="file" accept="image/*" multiple class="vh" onChange={(e) => {
    void addPhotos([...(e.currentTarget.files ?? [])]);
    e.currentTarget.value = "";
  }} />
);
export { slug };
