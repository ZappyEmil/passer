import "@fontsource-variable/schibsted-grotesk/wght.css";
import "../styles/app.css";
import { render } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { addPhotos, design, openMine, openSample, project, redesign, SAMPLES, source, startNew, tab } from "./state";
import { Icon, Logo } from "./ui/icons";
import { DesignTab } from "./ui/design";
import { MakeTab } from "./ui/make";
import { Measure, PhotoInput } from "./ui/measure";
import { StageView, theStage, Toast } from "./ui/stageview";

const REPO = import.meta.env.VITE_REPO_URL as string | undefined;

async function go(id: string) {
  tab.value = "measure";
  history.replaceState(null, "", `#${id}`);
  scrollTo({ top: 0 });
  if (id !== "mine") return openSample(id);
  if (!(await openMine())) await startNew();
}

function Header() {
  const all = [...SAMPLES.map((s) => ({ id: s.id, title: s.title })), { id: "mine", title: "Your photos" }];
  return (
    <header class="top">
      <a class="brand" href="./" aria-label="Passer, start page"><Logo />Passer</a>
      <nav class="pick" aria-label="Projects">
        {all.map((s) => <button type="button" key={s.id} aria-current={source.value === s.id ? "page" : undefined} onClick={() => void go(s.id)}>{s.title}</button>)}
      </nav>
      <select class="pick-small" aria-label="Project" value={source.value} onChange={(e) => void go(e.currentTarget.value)}>
        {all.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
      </select>
      <div class="links">
        <a href="./method.html">How it works</a>
        {REPO && <a href={REPO}>GitHub</a>}
      </div>
      <label class="btn main shoot"><Icon n="camera" /><span>Use your photos</span><PhotoInput /></label>
    </header>
  );
}

const TABS = [["measure", "Measure"], ["design", "Design"], ["make", "Make"]] as const;
function Tabs() {
  const bar = useRef<HTMLDivElement>(null);
  const key = (e: KeyboardEvent) => {
    const i = TABS.findIndex(([k]) => k === tab.value);
    const n = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: 2 }[e.key];
    if (n === undefined) return;
    e.preventDefault();
    tab.value = TABS[(n + 3) % 3][0];
    requestAnimationFrame(() => bar.current?.querySelector<HTMLElement>("[aria-selected=true]")?.focus());
  };
  return (
    <div class="tabs" role="tablist" aria-label="Steps" ref={bar} onKeyDown={key}>
      {TABS.map(([k, l]) => (
        <button type="button" role="tab" id={`tab-${k}`} key={k} aria-selected={tab.value === k} tabIndex={tab.value === k ? 0 : -1} onClick={() => (tab.value = k)}>{l}</button>
      ))}
    </div>
  );
}

function App() {
  const panel = useRef<HTMLDivElement>(null);
  const t = tab.value;
  useEffect(() => {
    const el = panel.current!;
    el.scrollTop = 0;
    if (t !== "measure" && !design.value) void redesign();
    // on a phone the panel flows with the page: bring its top back under the tabs
    const bar = el.previousElementSibling!.getBoundingClientRect(), gap = el.getBoundingClientRect().top - bar.bottom;
    if (gap < -4) scrollBy({ top: gap, behavior: "instant" });
  }, [t, source.value]);
  useEffect(() => {
    const over = (e: DragEvent) => e.preventDefault();
    const drop = (e: DragEvent) => {
      e.preventDefault();
      if (e.dataTransfer?.files.length) void addPhotos(e.dataTransfer.files);
    };
    addEventListener("dragover", over);
    addEventListener("drop", drop);
    return () => (removeEventListener("dragover", over), removeEventListener("drop", drop));
  }, []);
  return (
    <>
      <Header />
      <main class="work">
        <StageView />
        <div class="side">
          <Tabs />
          <div class="panel" role="tabpanel" aria-labelledby={`tab-${t}`} ref={panel} tabIndex={-1}>
            {t === "measure" ? <Measure /> : t === "design" ? <DesignTab /> : <MakeTab />}
          </div>
        </div>
      </main>
      <Toast />
    </>
  );
}

const root = document.getElementById("app")!;
root.textContent = "";
render(<App />, root);
const want = location.hash.slice(1);
void go(want === "mine" || SAMPLES.some((s) => s.id === want) ? want : "pole");
addEventListener("hashchange", () => {
  const h = location.hash.slice(1);
  if (h !== source.value && (h === "mine" || SAMPLES.some((s) => s.id === h))) void go(h);
});
if (import.meta.env.PROD && "serviceWorker" in navigator) void navigator.serviceWorker.register("./sw.js");
if (import.meta.env.DEV || location.search.includes("debug")) Object.assign(window, { passer: { project, tab, stage: theStage } });
