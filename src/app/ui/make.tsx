import { useState } from "preact/hooks";
import { briefMarkdown, briefSCAD } from "../../cad/brief";
import type { Report } from "../../cad/check";
import { work } from "../rpc";
import { design, foreign, project, say, solution, spec, tab } from "../state";
import { Btn, saveFile, Section, slug } from "./bits";
import { FitList, verdict } from "./design";
import { Icon } from "./icons";

export function MakeTab() {
  const d = design.value, pr = project.value, s = solution.value;
  const [busy, setBusy] = useState<string | null>(null);
  if (!s) return <div class="sec intro"><h1>Nothing to make yet</h1><p>Measure something first. The files appear here as soon as there is a part.</p><Btn on={() => (tab.value = "measure")} icon="arrow">Go to Measure</Btn></div>;
  const name = slug(`${pr.name}-${spec.value.grip}-${spec.value.carry}`);
  const get = async (k: "stl" | "3mf") => {
    setBusy(k);
    try {
      saveFile(await work.partFile(pr, s, spec.value, k), `${name}.${k}`, k === "stl" ? "model/stl" : "model/3mf");
    } catch (e) {
      say((e as Error).message, "bad");
    }
    setBusy(null);
  };
  const v = d && verdict(d.checks);
  return (
    <>
      {d && v && (
        <section class="sec">
          <h1>{v.word}</h1>
          {v.tone !== "ok" && <p class="note bad"><Icon n="alert" />Look at the checks below before you spend plastic on it.</p>}
          <div class="pair">
            <button type="button" class="btn main" disabled={!!busy} onClick={() => get("3mf")}><Icon n="download" />{busy === "3mf" ? "Saving" : "Save 3MF"}</button>
            <button type="button" class="btn line" disabled={!!busy} onClick={() => get("stl")}><Icon n="download" />Save STL</button>
          </div>
          <dl class="facts">
            <div><dt>Pieces</dt><dd>{d.part.bodies.length}</dd></div>
            <div><dt>Plastic</dt><dd>about {Math.max(1, Math.round(d.grams))} g</dd></div>
            <div><dt>Largest piece</dt><dd>{[...d.part.bodies].sort((a, b) => b.volume - a.volume)[0].size.map((q) => q.toFixed(0)).join(" × ")} mm</dd></div>
          </dl>
        </section>
      )}
      {d && <FitList c={d.checks} />}
      {d && (d.part.hardware.length > 0 || d.part.notes.length > 0) && (
        <Section title="You also need">
          <ul class="plain">{d.part.hardware.map((h) => <li key={h}>{h}</li>)}</ul>
          <h3>Printing</h3>
          <ul class="plain">
            <li>Lies the right way in the file already. No supports.</li>
            {d.part.notes.map((h) => <li key={h}>{h}</li>)}
          </ul>
        </Section>
      )}
      <Brief />
      <OwnPart />
    </>
  );
}

function Brief() {
  const pr = project.value, s = solution.value!;
  const [done, setDone] = useState(false);
  const copy = async () => {
    const t = briefMarkdown(await work.brief(pr, s));
    try {
      await navigator.clipboard.writeText(t);
      setDone(true);
      setTimeout(() => setDone(false), 2000);
    } catch {
      saveFile(t, `${slug(pr.name)}-brief.md`, "text/markdown");
    }
  };
  return (
    <Section title="Design it yourself, or let an AI do it">
      <p class="say">The brief lists every measured thing with its interval, what is solid, and where to attach. Paste it into an AI chat, or load the numbers into your CAD program.</p>
      <Btn kind="main" icon={done ? "check" : "copy"} on={copy}>{done ? "Copied" : "Copy the brief"}</Btn>
      <div class="pair">
        <Btn icon="file" on={async () => saveFile(JSON.stringify(await work.brief(pr, s), null, 2), `${slug(pr.name)}-brief.json`, "application/json")}>JSON</Btn>
        <Btn icon="file" on={async () => saveFile(briefSCAD(await work.brief(pr, s)), `${slug(pr.name)}-site.scad`, "text/plain")}>OpenSCAD</Btn>
      </div>
    </Section>
  );
}

const SAY = { clear: "Clear", maybe: "Touches if the real size is at the edge of the interval", collides: "Collides" };
function OwnPart() {
  const [r, set] = useState<Report | null>(null);
  const open = async (f?: File) => {
    if (!f) return;
    try {
      const q = await work.checkFile(project.value, solution.value!, new Uint8Array(await f.arrayBuffer()));
      set(q.report);
      foreign.value = { name: f.name, pos: q.pos, nor: q.nor };
    } catch (e) {
      say(`${f.name} could not be read. ${(e as Error).message}`, "bad");
    }
  };
  return (
    <Section title="Check a part from somewhere else">
      <p class="say">Open an STL drawn in the brief’s coordinates. It is placed in the photo and tested against everything measured.</p>
      <label class="btn line"><Icon n="file" />Open an STL<input type="file" accept=".stl" class="vh" onChange={(e) => void open(e.currentTarget.files?.[0])} /></label>
      {r && foreign.value && (
        <div class="report">
          <p class={`note ${r.ok ? "ok" : "bad"}`}><Icon n={r.ok ? "check" : "alert"} />{foreign.value.name}: {r.ok ? "no collisions." : "needs work."}</p>
          <ul class="plain">{r.findings.map((f) => <li key={f.feature}><b>{f.feature}</b>: {SAY[f.verdict]}</li>)}{r.advice.map((a) => <li key={a}>{a}</li>)}</ul>
          <Btn kind="quiet" icon="close" on={() => (set(null), (foreign.value = null))}>Show my part again</Btn>
        </div>
      )}
    </Section>
  );
}
