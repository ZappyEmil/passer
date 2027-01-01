import { fitProbability, type Check } from "../../cad/fit";
import { CARRIES, GRIPS, type CarryKind } from "../../cad/spec";
import { choices, design, designError, mount, project, setSpec, solution, spec, tab } from "../state";
import { Btn, Section, Slider } from "./bits";
import { Icon } from "./icons";

export const verdict = (c: Check[]) => {
  const p = fitProbability(c);
  // never claim certainty: the model itself can be wrong
  const pct = p < 0.01 ? "under 1 %" : `${Math.min(99, Math.round(p * 100))} %`;
  return { p, pct, word: p > 0.9 ? "Should fit" : p > 0.6 ? "Might fit" : "Will probably not fit", tone: p > 0.9 ? "ok" : p > 0.6 ? "mid" : "bad" };
};

export function DesignTab() {
  const s = spec.value, o = choices.value, d = design.value, m = mount.value;
  if (!solution.value || !o.length)
    return <div class="sec intro"><h1>Nothing to hold on to yet</h1><p>Measure a pole, two edges or a hole first. Then the grips that suit it show up here.</p><Btn on={() => (tab.value = "measure")} icon="arrow">Go to Measure</Btn></div>;
  const set = <K extends "hook" | "ring" | "tray">(k: K, p: Partial<typeof s[K]>) => setSpec({ [k]: { ...s[k], ...p } });
  const why = o.find((q) => q.grip === s.grip && q.on.join() === s.on.join())?.why;
  const pole = s.grip === "clamp" || s.grip === "saddle";
  const carries = (Object.keys(CARRIES) as CarryKind[]).filter((k) => s.grip !== "clip" || k === "hook" || k === "mount");
  const st = d?.strength;
  return (
    <>
      <Section title="Hold on with">
        <div class="choices">
          {o.map((q) => (
            <button type="button" key={q.grip + q.on} class="choice" aria-pressed={q.grip === s.grip && q.on.join() === s.on.join()}
              onClick={() => setSpec({ grip: q.grip, on: q.on, along: 0, up: q.grip === "pad" ? -190 : 0, turn: 0, ...(q.grip === "clip" && !["hook", "mount"].includes(s.carry) ? { carry: "hook" as const } : {}) })}>
              <Icon n={q.grip} s={28} />{GRIPS[q.grip].label}
            </button>
          ))}
        </div>
        <p class="say">{GRIPS[s.grip].blurb} {why}</p>
      </Section>
      <Section title="Carry">
        <div class="choices">
          {carries.map((k) => (
            <button type="button" key={k} class="choice" aria-pressed={s.carry === k} onClick={() => setSpec({ carry: k })}><Icon n={k} s={28} />{CARRIES[k].label}</button>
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
      </Section>
      <Section title="Place it">
        {m && s.grip !== "plate" && <Slider label={pole ? "Up and down" : "Sideways"} value={s.along} min={Math.round(m.span[0])} max={Math.round(m.span[1])} on={(v) => setSpec({ along: v })} note="You can also drag the part in the picture." />}
        {s.grip === "pad" && <Slider label="Up and down" value={s.up} min={-400} max={400} on={(v) => setSpec({ up: v })} />}
        {pole && <Slider label="Turn around the pole" value={s.turn} min={-180} max={180} step={5} unit="°" on={(v) => setSpec({ turn: v })} />}
        {pole && <Slider label="Distance from the grip" value={s.reach} min={0} max={60} on={(v) => setSpec({ reach: v })} />}
      </Section>
      <Section title="Load">
        <Slider label="It has to hold" value={s.load} min={0.2} max={10} step={0.1} unit=" kg" on={(v) => setSpec({ load: v })} />
        <Slider label="Wall thickness" value={s.wall} min={3} max={10} step={0.5} on={(v) => setSpec({ wall: v })} />
        {st && <p class={`note ${st.factor > 1.5 ? "ok" : "bad"}`}><Icon n={st.factor > 1.5 ? "check" : "alert"} />
          {st.factor > 1.5 ? `The arm is about ${st.factor > 20 ? "20 times or more" : `${st.factor.toFixed(1)} times`} as strong as it needs to be for a still load.` : `Too weak for ${s.load} kg. Thicker walls or a shorter arm will help.`} A rough estimate for PLA or PETG, not a promise.</p>}
      </Section>
      {designError.value && <p class="note bad"><Icon n="alert" />{designError.value}</p>}
      {d && <FitList c={d.checks} />}
      <div class="sec"><button type="button" class="btn main wide" disabled={!d} onClick={() => (tab.value = "make")}>Make it<Icon n="arrow" /></button></div>
    </>
  );
}

export function FitList({ c }: { c: Check[] }) {
  return (
    <Section title={`Will “${project.value.name}” fit?`}>
      <ul class="checks">
        {c.map((q) => (
          <li key={q.key} class={q.p > 0.9 ? "ok" : q.p > 0.6 ? "mid" : "bad"}>
            <Icon n={q.p > 0.9 ? "check" : "alert"} />
            <span><b>{q.label}</b><small>{q.detail}</small></span>
            <span class="val">{q.p < 0.01 ? "no" : `${Math.min(99, Math.round(q.p * 100))} %`}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}
