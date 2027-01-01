import { useState } from "preact/hooks";
import { kitState, partName } from "../../cad/assemble";
import { fitProbability, type Check } from "../../cad/fit";
import { KITS, type KitKind, type Param } from "../../cad/kits";
import { CARRIES, GRIPS, type CarryKind } from "../../cad/spec";
import { work } from "../rpc";
import { choices, design, designError, mount, offers, project, say, setSpec, solution, spec, tab } from "../state";
import { Btn, saveFile, Section, Slider, slug, Tape } from "./bits";
import { Icon } from "./icons";

export const verdict = (c: Check[]) => {
  const p = fitProbability(c);
  // never claim certainty: the model itself can be wrong
  const pct = p < 0.01 ? "under 1 %" : `${Math.min(99, Math.round(p * 100))} %`;
  return { p, pct, word: p > 0.9 ? "Should fit" : p > 0.6 ? "Might fit" : "Will probably not fit", tone: p > 0.9 ? "ok" : p > 0.6 ? "mid" : "bad" };
};

/** Ready-made parts that take their sizes from what has been measured. */
export function Parts() {
  const s = spec.value, o = choices.value, groups = offers.value, d = design.value;
  if (!solution.value || (!o.length && !groups.length))
    return <div class="sec intro"><h1>Nothing to make a part for yet</h1><p>Measure a thing, a hole, a pole or two edges. The parts that suit it show up here, already the right size.</p><Btn on={() => (tab.value = "measure")} icon="arrow">Go to Measure</Btn></div>;
  const kit = s.kind === "mount" ? null : KITS[s.kind];
  // an adhesive pad alone is always possible, and never the point when something else has been measured
  const grips = groups.length ? o.filter((q) => q.grip !== "pad") : o;
  const why = o.find((q) => q.grip === s.grip && q.on.join() === s.on.join())?.why;
  return (
    <>
      {groups.map((g) => (
        <Section key={g.needs + g.on} title={`For ${g.title}`}>
          <div class="choices">
            {g.kits.map((k) => (
              <button type="button" key={k} class="choice" aria-pressed={s.kind === k && s.on.join() === g.on.join()} onClick={() => setSpec({ kind: k, on: g.on, p: {}, along: 0, turn: 0 })}>
                <Icon n={k} s={28} />{KITS[k].label}
              </button>
            ))}
          </div>
        </Section>
      ))}
      {grips.length > 0 && (
        <Section title="Hang or hold something">
          <div class="choices">
            {grips.map((q) => (
              <button type="button" key={q.grip + q.on} class="choice" aria-pressed={!kit && q.grip === s.grip && q.on.join() === s.on.join()}
                onClick={() => setSpec({ kind: "mount", p: {}, grip: q.grip, on: q.on, along: 0, up: q.grip === "pad" ? -190 : 0, turn: 0, ...(q.grip === "clip" && !["hook", "mount"].includes(s.carry) ? { carry: "hook" as const } : {}) })}>
                <Icon n={q.grip} s={28} />{GRIPS[q.grip].label}
              </button>
            ))}
          </div>
        </Section>
      )}
      <Section title={kit ? kit.label : `${GRIPS[s.grip].label} and ${CARRIES[s.carry].label.toLowerCase()}`}>
        <p class="say">{kit ? kit.blurb : `${GRIPS[s.grip].blurb} ${why ?? ""}`}</p>
        {kit ? <KitOptions /> : <MountOptions />}
      </Section>
      {designError.value && <p class="note bad"><Icon n="alert" />{designError.value}</p>}
      {d && <Fit c={d.checks} />}
      {d && <Facts />}
      {d && <Save />}
    </>
  );
}

function KitOptions() {
  const s = spec.value, m = mount.value, k = kitState(project.value, solution.value!, s);
  if (!k) return null;
  const set = (p: Param, v: number) => setSpec({ p: { ...s.p, [p.k]: v } });
  return (
    <>
      {k.params.filter((p) => !p.when || p.when(k.values)).map((p) => (p.pick
        ? <Pick key={p.k} label={p.label} options={p.pick} value={k.values[p.k]} on={(v) => set(p, v)} />
        : <Slider key={p.k} label={p.label} value={k.values[p.k]} min={p.min!} max={p.max!} step={p.step} unit={p.unit} on={(v) => set(p, v)} />))}
      {m && m.span[1] - m.span[0] > 1 && <Slider label={KITS[s.kind as KitKind].needs === "pole" ? "Up and down" : "Sideways"} value={s.along} min={Math.round(m.span[0])} max={Math.round(m.span[1])} on={(v) => setSpec({ along: v })} note="You can also drag the part in the picture." />}
      {Object.keys(s.p).length > 0 && <Btn kind="quiet" on={() => setSpec({ p: {} })}>Back to the suggested sizes</Btn>}
    </>
  );
}

const Pick = ({ label, options, value, on }: { label: string; options: string[]; value: number; on: (v: number) => void }) => (
  <fieldset class="pickone">
    <legend>{label}</legend>
    <div>{options.map((o, i) => <label key={o}><input type="radio" name={`p-${label}`} checked={value === i} onChange={() => on(i)} /><span>{o}</span></label>)}</div>
  </fieldset>
);

function MountOptions() {
  const s = spec.value, d = design.value, m = mount.value, st = d?.strength;
  const set = <K extends "hook" | "ring" | "tray">(k: K, p: Partial<typeof s[K]>) => setSpec({ [k]: { ...s[k], ...p } });
  const pole = s.grip === "clamp" || s.grip === "saddle";
  const carries = (Object.keys(CARRIES) as CarryKind[]).filter((k) => s.grip !== "clip" || k === "hook" || k === "mount");
  return (
    <>
      <h3>It carries a</h3>
      <div class="choices">
        {carries.map((k) => (
          <button type="button" key={k} class="choice" aria-pressed={s.carry === k} onClick={() => setSpec({ carry: k })}><Icon n={k === "tray" ? "basket" : k} s={28} />{CARRIES[k].label}</button>
        ))}
      </div>
      {s.carry === "hook" && <>
        <Slider label="Depth" value={s.hook.depth} min={15} max={110} on={(v) => set("hook", { depth: v })} />
        <Slider label="Width" value={s.hook.width} min={10} max={50} on={(v) => set("hook", { width: v })} />
        <Slider label="Lip" value={s.hook.lip} min={6} max={40} on={(v) => set("hook", { lip: v })} />
      </>}
      {s.carry === "ring" && <>
        <Slider label="Object diameter" value={s.ring.diameter} min={12} max={110} step={0.5} on={(v) => set("ring", { diameter: v })} />
        <Slider label="Opening in front" value={s.ring.open} min={0} max={120} step={5} unit="°" on={(v) => set("ring", { open: v })} />
      </>}
      {s.carry === "tray" && <>
        <Slider label="Inside width" value={s.tray.w} min={25} max={180} on={(v) => set("tray", { w: v })} />
        <Slider label="Inside depth" value={s.tray.d} min={12} max={110} on={(v) => set("tray", { d: v })} />
        <Slider label="Height" value={s.tray.h} min={10} max={110} on={(v) => set("tray", { h: v })} />
      </>}
      <h3>Where it sits</h3>
      {m && s.grip !== "plate" && <Slider label={pole ? "Up and down" : "Sideways"} value={s.along} min={Math.round(m.span[0])} max={Math.round(m.span[1])} on={(v) => setSpec({ along: v })} note="You can also drag the part in the picture." />}
      {s.grip === "pad" && <Slider label="Up and down" value={s.up} min={-400} max={400} on={(v) => setSpec({ up: v })} />}
      {pole && <Slider label="Turn around the pole" value={s.turn} min={-180} max={180} step={5} unit="°" on={(v) => setSpec({ turn: v })} />}
      {pole && <Slider label="Distance from the grip" value={s.reach} min={0} max={60} on={(v) => setSpec({ reach: v })} />}
      <h3>Load</h3>
      <Slider label="It has to hold" value={s.load} min={0.2} max={10} step={0.1} unit=" kg" on={(v) => setSpec({ load: v })} />
      <Slider label="Wall thickness" value={s.wall} min={3} max={10} step={0.5} on={(v) => setSpec({ wall: v })} />
      {st && <p class={`note ${st.factor > 1.5 ? "ok" : "bad"}`}><Icon n={st.factor > 1.5 ? "check" : "alert"} />
        {st.factor > 1.5 ? `The arm is about ${st.factor > 20 ? "20 times or more" : `${st.factor.toFixed(1)} times`} as strong as it needs to be for a still load.` : `Too weak for ${s.load} kg. Thicker walls or a shorter arm will help.`} A rough estimate for PLA or PETG, not a promise.</p>}
    </>
  );
}

function Fit({ c }: { c: Check[] }) {
  // the tape shows the joint that is most likely to go wrong
  const w = [...c].filter((q) => q.window && q.key !== "object" && !q.key.startsWith("open-")).sort((a, b) => a.p - b.p)[0]?.window;
  return (
    <section class="sec" id="fit">
      <div class="row head"><h2>Will it fit?</h2></div>
      {w && <Tape v={w.m} u={1.96 * w.measured} window={w} />}
      <ul class="checks">
        {c.map((q) => (
          <li key={q.key} class={q.p > 0.9 ? "ok" : q.p > 0.6 ? "mid" : "bad"}>
            <Icon n={q.p > 0.9 ? "check" : "alert"} />
            <span><b>{q.label}</b><small>{q.detail}</small></span>
            <span class="val">{q.p < 0.01 ? "no" : `${Math.min(99, Math.round(q.p * 100))} %`}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Facts() {
  const d = design.value!, big = [...d.part.bodies].sort((a, b) => b.volume - a.volume)[0];
  return (
    <Section title="Printing it">
      <dl class="facts">
        <div><dt>Pieces</dt><dd>{d.part.bodies.length}</dd></div>
        <div><dt>Plastic</dt><dd>about {Math.max(1, Math.round(d.grams))} g</dd></div>
        <div><dt>Largest piece</dt><dd>{big.size.map((q) => q.toFixed(0)).join(" × ")} mm</dd></div>
      </dl>
      <ul class="plain">
        <li>Lies the right way in the file already. No supports.</li>
        {d.part.hardware.map((h) => <li key={h}>You also need: {h}</li>)}
        {d.part.notes.map((h) => <li key={h}>{h}</li>)}
      </ul>
    </Section>
  );
}

function Save() {
  const d = design.value!, pr = project.value, s = solution.value!, v = verdict(d.checks);
  const [busy, setBusy] = useState<string | null>(null);
  const get = async (k: "stl" | "3mf", test = false) => {
    setBusy(test ? "test" : k);
    try {
      saveFile(await work.partFile(pr, s, spec.value, k, test), `${slug(`${pr.name}-${partName(spec.value)}`)}${test ? "-test" : ""}.${k}`, k === "stl" ? "model/stl" : "model/3mf");
    } catch (e) {
      say((e as Error).message, "bad");
    }
    setBusy(null);
  };
  return (
    <div class="savebar">
      {v.tone !== "ok" && <p><Icon n="alert" />{v.word}. {d.part.test?.length ? "Print the test slice first." : "See which size is in doubt above."}</p>}
      <div>
        <button type="button" class="btn main" disabled={!!busy} onClick={() => get("3mf")}><Icon n="download" />{busy === "3mf" ? "Saving" : "Save 3MF"}</button>
        <button type="button" class="btn line" disabled={!!busy} onClick={() => get("stl")}>STL</button>
        {d.part.test?.length ? <button type="button" class="btn line" disabled={!!busy} onClick={() => get("3mf", true)} title="Only the thin slices that have to fit. Minutes to print."><Icon n="test" />Test slice</button> : null}
      </div>
    </div>
  );
}
