import { useEffect, useRef, useState } from "preact/hooks";
import { briefMarkdown, briefSCAD, makeBrief, type Brief, type BriefThing } from "../../cad/brief";
import type { Report } from "../../cad/check";
import { briefDXF, drawingSVG, numbersCSV, numbersJS, numbersPython, numbersTable } from "../../cad/drawing";
import { Z95 } from "../../cad/site";
import { SIZE_NAMES, sizeKeys, type SizeKey } from "../../core/solve";
import { work } from "../rpc";
import { foreign, fronts, keyFor, magnify, project, say, select, selected, sizeFor, solution, tab } from "../state";
import { Btn, mm, pm, saveFile, Section, slug } from "./bits";
import { Icon } from "./icons";

/** Everything measured, as a drawing and a table, and ready to take somewhere else. */
export function Numbers() {
  const pr = project.value, s = solution.value;
  if (!s || !pr.features.some((f) => s.slots.has(f.id)))
    return <div class="sec intro"><h1>No numbers yet</h1><p>Measure something first. Its drawing and its sizes show up here.</p><Btn on={() => (tab.value = "measure")} icon="arrow">Go to Measure</Btn></div>;
  const b = makeBrief(pr, s), inside = new Set(b.things.flatMap((t) => [t.id, ...t.details.map((d) => d.id)]));
  const loose = pr.features.filter((f) => !inside.has(f.id) && sizeKeys(f).includes("d") && s.slots.has(f.id));
  return (
    <>
      {b.things.map((t) => <Thing key={t.id} t={t} />)}
      {(loose.length > 0 || b.distances.length > 0) && (
        <Section title={b.things.length ? "Also measured" : pr.name}>
          <Table>
            {pr.dims.map((d) => <Row key={d.id} id={d.id} k={null} label={d.name} />)}
            {loose.map((f) => <Row key={f.id} id={f.id} k="d" label={`${f.name}, diameter`} />)}
          </Table>
        </Section>
      )}
      <Take b={b} />
      <OwnPart things={b.things.filter((t) => t.role === "thing")} />
    </>
  );
}

function Thing({ t }: { t: BriefThing }) {
  const pr = project.value, sel = pr.features.find((f) => f.id === selected.value), key = sel ? keyFor(sel) : null;
  const mine = sel && (sel.id === t.id || sel.on === t.id), photo = fronts.value.get(t.id);
  const [url, setUrl] = useState<string>();
  useEffect(() => setUrl(photo?.toDataURL("image/jpeg", 0.85)), [photo]);
  const svg = drawingSVG(t, { photo: url, detail: mine && sel.on ? sel.id : null, key: mine ? key : null, magnify: magnify.value });
  const all = [t, ...t.details].map((q) => pr.features.find((f) => f.id === q.id)!);
  return (
    <section class="sec">
      <h1>{t.name}</h1>
      <div class="sheet-of" onClick={(e) => {
        const g = (e.target as Element).closest<SVGElement>("[data-id]");
        select(g?.dataset.id ?? t.id, (g?.dataset.key as SizeKey) ?? null);
      }} dangerouslySetInnerHTML={{ __html: svg }} />
      {all.map((f) => (
        <div key={f.id}>
          {f.on && <h3>{f.name}</h3>}
          <Table>{sizeKeys(f).map((k) => <Row key={k} id={f.id} k={k} label={SIZE_NAMES[k]} />)}</Table>
        </div>
      ))}
    </section>
  );
}

const Table = ({ children }: { children: preact.ComponentChildren }) => <ul class="numbers">{children}</ul>;
function Row({ id, k, label }: { id: string; k: SizeKey | null; label: string }) {
  const m = sizeFor(id, k ?? undefined), f = project.value.features.find((q) => q.id === id), d = project.value.dims.find((q) => q.id === id);
  if (!m) return null;
  const u = Z95 * m.sigma, by = f ? (k === "d" ? f.reading : f.readings?.[k as "w"]) : d?.reading;
  const on = selected.value === id && (!f || keyFor(f) === k);
  return (
    <li>
      <button type="button" aria-pressed={on} onClick={() => select(id, k)}>
        <span>{label}{by && <small> with {by.by}</small>}</span>
        <b>{k === "r" && u >= 3 ? "not seen" : <>{mm(m.value, u)} <em>{pm(u)}</em></>}</b>
      </button>
    </li>
  );
}

const FILES: { k: string; label: string; ext: string; type: string; make: (b: Brief) => string; what: string }[] = [
  { k: "dxf", label: "DXF", ext: "dxf", type: "image/vnd.dxf", make: briefDXF, what: "Outlines at 1:1, for sketches in CAD and for laser cutters." },
  { k: "svg", label: "Drawing", ext: "svg", type: "image/svg+xml", make: (b) => drawingSVG(b.things[0], { file: true }), what: "The drawing above as an SVG, true to scale." },
  { k: "scad", label: "OpenSCAD", ext: "scad", type: "text/plain", make: briefSCAD, what: "Variables, the thing as a solid and its openings as a cutter." },
  { k: "py", label: "Python", ext: "py", type: "text/x-python", make: numbersPython, what: "Variables for build123d, CadQuery or Blender." },
  { k: "js", label: "JavaScript", ext: "mjs", type: "text/javascript", make: numbersJS, what: "Exported constants for three.js, JSCAD or manifold." },
  { k: "csv", label: "Spreadsheet", ext: "csv", type: "text/csv", make: numbersCSV, what: "One row per size, with the interval and the source." },
  { k: "json", label: "Brief", ext: "json", type: "application/json", make: (b) => JSON.stringify(b, null, 2), what: "Everything, for the command line tool and for AI agents." },
];

function Take({ b }: { b: Brief }) {
  const [said, setSaid] = useState<{ k: string; n: number } | null>(null), clock = useRef(0);
  const offer = FILES.filter((f) => (f.k !== "svg" || b.things.length) && (f.k !== "dxf" || b.things.length || b.features.some((q) => q.kind === "hole")));
  const copy = async (k: string, text: string, name: string) => {
    clearTimeout(clock.current);
    try {
      await navigator.clipboard.writeText(text);
      setSaid((q) => ({ k, n: (q?.n ?? 0) + 1 }));
      clock.current = window.setTimeout(() => setSaid((q) => q && { ...q, k: "" }), 2000);
    } catch {
      saveFile(text, name, "text/markdown");
    }
  };
  const face = (k: string, label: string) => <><Icon n={said?.k === k ? "check" : "copy"} />{said?.k === k ? "Copied" : label}</>;
  return (
    <Section title="Take the numbers with you">
      <div class="pair">
        <button type="button" class="btn main" onClick={() => void copy("table", numbersTable(b), "numbers.md")}>{face("table", "Copy the table")}</button>
        <button type="button" class="btn line" onClick={() => void copy("brief", briefMarkdown(b), "brief.md")}>{face("brief", "Copy for an AI")}</button>
      </div>
      {/* a screen reader skips a message that is word for word the last one */}
      <p class="vh" role="status">{said?.k ? `Copied${"\u00A0".repeat(said.n % 2)}` : ""}</p>
      <ul class="files">
        {offer.map((f) => (
          <li key={f.k}><button type="button" onClick={() => saveFile(f.make(b), `${slug(b.name)}.${f.ext}`, f.type)}><Icon n="download" /><span><b>{f.label}</b><small>{f.what}</small></span></button></li>
        ))}
      </ul>
    </Section>
  );
}

const SAY = { clear: "clear", maybe: "touches if the real size is at the edge of the interval", collides: "collides" };
function OwnPart({ things }: { things: BriefThing[] }) {
  const [r, set] = useState<Report | null>(null), [around, setAround] = useState(things[0]?.id ?? "");
  const open = async (f?: File) => {
    if (!f) return;
    try {
      const q = await work.checkFile(project.value, solution.value!, new Uint8Array(await f.arrayBuffer()), around || undefined);
      set(q.report);
      foreign.value = { name: f.name, pos: q.pos, nor: q.nor, at: q.at };
    } catch (e) {
      say(`${f.name} could not be read. ${(e as Error).message}`, "bad");
    }
  };
  return (
    <Section title="Test your own design">
      <p class="say">Drawn something around these numbers? Open the STL. It is placed in the photo and tried against the smallest and the largest size the measurement allows.</p>
      {things.length > 0 && (
        <label class="name">Where is its zero point?
          <select value={around} onChange={(e) => setAround(e.currentTarget.value)}>
            {things.map((t) => <option key={t.id} value={t.id}>Middle of the front of {t.name}</option>)}
            <option value="">Centre of the printed sheet</option>
          </select>
        </label>
      )}
      <label class="btn line wide"><Icon n="file" />Open an STL<input type="file" accept=".stl" class="vh" onChange={(e) => (void open(e.currentTarget.files?.[0]), (e.currentTarget.value = ""))} /></label>
      {r && foreign.value && (
        <div class="report">
          <p class={`note ${r.ok ? "ok" : "bad"}`}><Icon n={r.ok ? "check" : "alert"} />{foreign.value.name}: {r.ok ? "no collisions." : "needs work."}</p>
          <ul class="plain">{r.findings.map((f) => <li key={f.feature}><b>{f.feature}</b>: {SAY[f.verdict]}</li>)}{r.advice.map((a) => <li key={a}>{a}</li>)}</ul>
          <Btn kind="quiet" icon="close" on={() => (set(null), (foreign.value = null))}>Take it away again</Btn>
        </div>
      )}
    </Section>
  );
}
