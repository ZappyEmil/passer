import { batch, computed, signal } from "@preact/signals";
import { kitOffers, kitSite } from "../cad/assemble";
import { mounting, options } from "../cad/site";
import { DEFAULT_SPEC, type Frame, type Spec } from "../cad/spec";
import type { Advice } from "../core/advise";
import type { Vec2 } from "../core/linalg";
import type { MarkInput } from "../core/marking";
import type { Feature, FeatureKind, Project, Reading } from "../core/model";
import { dimensionOf, geometryOf, intrinsicsOf, poseOf, sizeKeys, sizeOf, type Measured, type SizeKey, type Solution } from "../core/solve";
import { centre, hitZ } from "../core/camera";
import { localOf, type Face } from "../core/face";
import type { Stroke } from "../core/strokes";
import { rectify } from "./rectify";
import { work } from "./rpc";
import * as store from "./store";
import type { Design } from "./worker";

export interface SampleInfo { id: string; title: string; story: string }
export const SAMPLES: SampleInfo[] = [
  { id: "display", title: "Small display", story: "A gadget on a table, next to the sheet. Four taps gave the outline, one box each the screen and the button." },
  { id: "pole", title: "Handrail post", story: "Hang a helmet on a steel post without drilling." },
  { id: "wall", title: "Two old screw holes", story: "Reuse the holes, stay clear of the light switch." },
  { id: "desk", title: "Table edge", story: "A headphone hook that clamps on. No screws in the oak." },
];

const blank = (): Project => ({ name: "My project", target: "sheet", photos: [], features: [], dims: [], wall: true });

export const project = signal<Project>(blank());
export const source = signal<string>("display");
export const solution = signal<Solution | null>(null);
export const problem = signal<string | null>(null);
export const spec = signal<Spec>(structuredClone(DEFAULT_SPEC));
export const design = signal<Design | null>(null);
export const designError = signal<string | null>(null);
export const busy = signal<string | null>(null);
export const truth = signal<Record<string, number> | null>(null);
export const shots = signal<Map<string, ImageBitmap>>(new Map());
export const thumbs = signal<Map<string, string>>(new Map());
export const blurry = signal<Set<string>>(new Set());
/** photo id being looked at, or null for the 3D view */
export const view = signal<string | null>(null);
export const selected = signal<string | null>(null);
/** which of its sizes is in focus */
export const sizeKey = signal<SizeKey | null>(null);
export const tab = signal<"measure" | "numbers" | "parts">("measure");
/** how many times larger than life the uncertainty is drawn */
export const magnify = signal<1 | 10>(1);
export const toast = signal<{ text: string; kind: "info" | "bad"; n: number } | null>(null);
export const advice = signal<Advice[]>([]);
export const ghost = signal<Advice | null>(null);
export const foreign = signal<{ name: string; pos: Float32Array; nor: Float32Array; at: number[] | null } | null>(null);
/** pieces pulled apart in the 3D view */
export const apart = signal(false);

export type Tool =
  | { kind: FeatureKind; feature: string | null; first: [Vec2, Vec2] | null; /** four corners, or a box dragged on something already placed */ pts?: Vec2[] }
  | { kind: "rect"; pts: Vec2[] }
  | { kind: "distance"; a: string | null };
export const tool = signal<Tool | null>(null);

const files = new Map<string, Blob>();
let run = 0;
let toastN = 0;
export const say = (text: string, kind: "info" | "bad" = "info") => (toast.value = { text, kind, n: ++toastN });

/** Where the part sits, and how far it can slide. */
export const mount = computed<{ frame: Frame; span: [number, number] } | null>(() => {
  const s = solution.value, sp = spec.value;
  if (!s) return null;
  const m = sp.kind === "mount" ? mounting(project.value, s, sp) : kitSite(project.value, s, sp);
  return "error" in m ? null : m;
});
export const choices = computed(() => (solution.value ? options(project.value, solution.value) : []));
export const offers = computed(() => (solution.value ? kitOffers(project.value, solution.value) : []));
/** Each measured thing seen from straight ahead, for the drawing and the 3D view. */
export const fronts = computed(() => {
  const s = solution.value, pr = project.value, out = new Map<string, HTMLCanvasElement>();
  if (!s || shots.value.size < pr.photos.length) return out;
  for (const f of pr.features) {
    const g = f.kind === "face" && !f.on ? geometryOf(s, f) : null, c = g?.kind === "face" ? rectify(pr, s, shots.value, g) : null;
    if (c) out.set(f.id, c);
  }
  return out;
});
export const isSample = computed(() => source.value !== "mine");

export const newId = (k: string) => `${k}-${Math.random().toString(36).slice(2, 7)}`;

/** The size to lead with: the one asked for if this feature has it, else its first. */
export const keyFor = (f: Feature, want: SizeKey | null = sizeKey.value): SizeKey | null => {
  const k = sizeKeys(f);
  return want && k.includes(want) ? want : k[0] ?? null;
};

/** Size of a feature or distance, whichever the id belongs to. */
export function sizeFor(id: string, key?: SizeKey): Measured | null {
  const s = solution.value, pr = project.value;
  if (!s) return null;
  const f = pr.features.find((q) => q.id === id);
  if (f) {
    const k = key ?? keyFor(f);
    return k ? sizeOf(s, f, k, pr) : null;
  }
  const d = pr.dims.find((q) => q.id === id);
  return d ? dimensionOf(s, pr, d) : null;
}

const keep = () => {
  if (source.value !== "mine") return;
  void store.save({ key: "mine", project: project.value, spec: spec.value, auto: autoGrip, files: Object.fromEntries(files) });
};

/** Re-solve after any change to the evidence, then rebuild the part. */
export async function refresh(next: Project, note = "Working out the geometry") {
  const me = ++run;
  batch(() => {
    project.value = next;
    busy.value = note;
  });
  const { project: p, result } = await work.solve(next);
  if (me !== run) return;
  batch(() => {
    project.value = p;
    accept(result);
    busy.value = null;
  });
  keep();
  await redesign();
  void refreshAdvice();
}

function accept(r: Solution | { error: string }) {
  if ("error" in r) {
    solution.value = null;
    problem.value = r.error;
    design.value = null;
    return;
  }
  solution.value = r;
  problem.value = null;
  settleSpec();
}

/** until someone picks a grip, the best one for what has been measured is used */
let autoGrip = true;

/** If the chosen part lost what it was made for, fall back to the best one that still works. */
function settleSpec() {
  const c = choices.value, s = spec.value, o = offers.value;
  if (!autoGrip && s.kind !== "mount" && o.some((q) => q.kits.includes(s.kind as never) && q.on.join() === s.on.join())) return;
  const thing = o.find((q) => q.needs === "thing") ?? o.find((q) => q.needs === "opening");
  if (thing && (autoGrip || s.kind !== "mount" || !c.length)) {
    const kind = thing.kits[0];
    if (s.kind !== kind || s.on.join() !== thing.on.join()) spec.value = { ...s, kind, on: thing.on, p: {} };
    return;
  }
  if (s.kind !== "mount") spec.value = { ...s, kind: "mount", on: [], p: {} };
  settleMount();
}
function settleMount() {
  const c = choices.value, s = spec.value;
  if (!c.length || (!autoGrip && c.some((o) => o.grip === s.grip && o.on.join() === s.on.join()))) return;
  const b = (!autoGrip && c.find((o) => o.grip === s.grip)) || c[0];
  if (b.grip === s.grip && b.on.join() === s.on.join()) return;
  spec.value = { ...s, grip: b.grip, on: b.on, along: 0, up: b.grip === "pad" ? -190 : 0, carry: b.grip === "clip" && !["hook", "mount"].includes(s.carry) ? "hook" : s.carry };
}

let designing = false, again = false;
export async function redesign() {
  if (!solution.value) return;
  // measuring comes first: no part is built, or drawn, before someone asks for one
  if (tab.value !== "parts") {
    design.value = null;
    return;
  }
  if (designing) {
    again = true;
    return;
  }
  designing = true;
  try {
    do {
      again = false;
      const s = solution.value;
      if (!s) break;
      const r = await work.design(project.value, s, spec.value);
      batch(() => {
        design.value = "error" in r ? null : r;
        designError.value = "error" in r ? r.error : null;
      });
    } while (again);
  } catch (e) {
    design.value = null;
    designError.value = `This combination cannot be built: ${(e as Error).message}`;
  } finally {
    designing = false;
  }
}

export function setSpec(p: Partial<Spec>) {
  if (p.grip || p.kind) autoGrip = false;
  spec.value = { ...spec.value, ...p };
  keep();
  void redesign();
}

let adviceFor = 0;
export async function refreshAdvice() {
  const me = ++adviceFor, s = solution.value, id = selected.value, pr = project.value;
  ghost.value = null;
  advice.value = [];
  if (!s || !id) return;
  const f = pr.features.find((q) => q.id === id), d = pr.dims.find((q) => q.id === id);
  const key = f ? keyFor(f) : null;
  if (d ? !dimensionOf(s, pr, d) : !f || !key || !sizeOf(s, f, key, pr)) return;
  const r = await work.advise(pr, s, d ? d.a : id, d ? d.b : null, key ?? "d");
  if (me === adviceFor) advice.value = r;
}
export function select(id: string | null, key: SizeKey | null = null) {
  if (selected.value === id && sizeKey.value === key) return;
  batch(() => {
    selected.value = id;
    sizeKey.value = key;
  });
  void refreshAdvice();
}

// ---- photos ----------------------------------------------------------------

async function ingest(id: string, blob: Blob, name: string) {
  const r = await work.addPhoto(id, blob, name);
  files.set(id, blob);
  const c = document.createElement("canvas");
  const k = 160 / Math.max(r.show.width, r.show.height);
  c.width = Math.round(r.show.width * k);
  c.height = Math.round(r.show.height * k);
  c.getContext("2d")!.drawImage(r.show, 0, 0, c.width, c.height);
  batch(() => {
    shots.value = new Map(shots.value).set(id, r.show);
    thumbs.value = new Map(thumbs.value).set(id, c.toDataURL("image/jpeg", 0.8));
  });
  return r.photo;
}

function reset(src: string) {
  run++;
  autoGrip = true;
  for (const id of files.keys()) void work.dropPhoto(id);
  files.clear();
  batch(() => {
    source.value = src;
    project.value = blank();
    solution.value = null;
    problem.value = null;
    design.value = null;
    designError.value = null;
    truth.value = null;
    shots.value = new Map();
    thumbs.value = new Map();
    blurry.value = new Set();
    view.value = null;
    selected.value = null;
    sizeKey.value = null;
    tool.value = null;
    advice.value = [];
    ghost.value = null;
    foreign.value = null;
    spec.value = structuredClone(DEFAULT_SPEC);
  });
}

export async function openSample(id: string) {
  reset(id);
  const me = run, base = `${import.meta.env.BASE_URL}samples/${id}/`;
  busy.value = "Opening the sample photos";
  try {
    const [p, t] = await Promise.all(["project.json", "truth.json"].map((f) => fetch(base + f).then((r) => {
      if (!r.ok) throw new Error("The sample could not be loaded. Check your connection and try again.");
      return r.json();
    })));
    const names = t.shots.map((s: { file: string }) => s.file) as string[];
    const blobs = await Promise.all(names.map((f) => fetch(base + f).then((r) => r.blob())));
    if (me !== run) return;
    busy.value = "Finding the reference sheet";
    const photos = [];
    for (let i = 0; i < names.length; i++) {
      const ph = await ingest(names[i], blobs[i], `Photo ${i + 1}`);
      if (me !== run) return;
      photos.push({ ...ph, f35: ph.f35 ?? t.shots[i].f35 });
    }
    busy.value = "Working out the geometry";
    const pr: Project = {
      name: p.title, target: "sheet", check: p.check, photos, wall: p.wall, dims: p.dims,
      features: p.features.map((f: object) => ({ ...f, obs: {} })),
    };
    const { project: solved, result } = await work.replay(pr, p.strokes as Stroke[]);
    if (me !== run) return;
    batch(() => {
      project.value = solved;
      autoGrip = false;
      truth.value = p.truth;
      spec.value = { ...structuredClone(DEFAULT_SPEC), ...p.spec };
      accept(result);
      view.value = names[p.view ?? 0];
      selected.value = p.dims[0]?.id ?? p.features[0].id;
      busy.value = null;
    });
    await redesign();
    void refreshAdvice();
  } catch (e) {
    if (me !== run) return;
    busy.value = null;
    say((e as Error).message, "bad");
  }
}

export async function openMine(): Promise<boolean> {
  const s = await store.load();
  if (!s?.project.photos.length) return false;
  reset("mine");
  const me = run;
  busy.value = "Opening your project";
  for (const ph of s.project.photos) {
    if (s.files[ph.id]) await ingest(ph.id, s.files[ph.id], ph.name);
    if (me !== run) return true;
  }
  spec.value = { ...structuredClone(DEFAULT_SPEC), ...s.spec };
  autoGrip = s.auto !== false;
  view.value = s.project.photos[0].id;
  await refresh(s.project);
  selected.value = project.value.dims[0]?.id ?? project.value.features[0]?.id ?? null;
  void refreshAdvice();
  return true;
}

export async function startNew() {
  await store.wipe();
  reset("mine");
}

export async function addPhotos(list: Iterable<File>) {
  const all = [...list].filter((f) => f.type.startsWith("image/") || /\.(jpe?g|png|webp|heic)$/i.test(f.name));
  if (!all.length) return;
  if (source.value !== "mine") reset("mine");
  const me = run;
  let pr = project.value;
  for (const [i, f] of all.entries()) {
    busy.value = all.length > 1 ? `Reading photo ${i + 1} of ${all.length}` : "Reading the photo";
    try {
      const id = newId("photo");
      const ph = await ingest(id, f, `Photo ${pr.photos.length + 1}`);
      if (me !== run) return;
      if ((await work.sharpness(id)) < 14) blurry.value = new Set(blurry.value).add(id);
      pr = { ...pr, photos: [...pr.photos, ph] };
      project.value = pr;
      view.value = id;
    } catch (e) {
      say((e as Error).message, "bad");
    }
  }
  await refresh(pr);
  const lost = solution.value?.lost ?? [];
  const mine = pr.photos.slice(-all.length).filter((p) => lost.some((l) => l.id === p.id) || !solution.value);
  if (mine.length && pr.target === "sheet") say(mine.length === all.length ? (lost[0]?.why ?? "No reference sheet found in these photos.") : `${mine.length} of ${all.length} photos could not be placed.`, "bad");
}

export function removePhoto(id: string) {
  const pr = project.value, i = pr.photos.findIndex((p) => p.id === id);
  const photos = pr.photos.filter((p) => p.id !== id);
  files.delete(id);
  void work.dropPhoto(id);
  if (view.value === id) view.value = photos[Math.min(i, photos.length - 1)]?.id ?? null;
  const features = pr.features.map((f) => {
    const { [id]: _, ...obs } = f.obs;
    return { ...f, obs };
  });
  void refresh({ ...pr, photos, features });
}

// ---- marking ---------------------------------------------------------------

const NAMES: Record<FeatureKind, string> = { pole: "Pole", edge: "Edge", hole: "Hole", point: "Point", block: "Obstacle", face: "Thing" };

export type ToolKind = FeatureKind | "distance" | "rect" | "detail";
export function startTool(kind: ToolKind, feature: string | null = null) {
  if (kind === "distance") tool.value = { kind, a: null };
  else if (kind === "detail") tool.value = { kind: "face", feature, first: null };
  else if (kind === "face") tool.value = { kind, feature, first: null, pts: [] };
  else if (kind === "rect") tool.value = { kind, pts: [] };
  else tool.value = { kind, feature, first: null };
  if (kind !== "distance" && !view.value) view.value = solution.value?.cams[0]?.id ?? project.value.photos[0]?.id ?? null;
}

/** The photo that sees things from the most different angle to the ones already used. */
export function nextPhotoFor(f: Feature): string | null {
  const s = solution.value;
  if (!s) return null;
  const at = (id: string) => centre(poseOf(s, id)!);
  const used = Object.keys(f.obs).filter((id) => s.cams.some((c) => c.id === id));
  let best: { id: string; d: number } | null = null;
  for (const c of s.cams) {
    if (used.includes(c.id)) continue;
    const e = at(c.id);
    const d = Math.min(...used.map((u) => Math.hypot(...at(u).map((v, i) => v - e[i]))), 1e9);
    if (!best || d > best.d) best = { id: c.id, d };
  }
  return best?.id ?? null;
}

/** The measured front that a mark falls on, if any. */
function hostAt(photo: string, p: Vec2): { f: Feature; g: Face } | null {
  const s = solution.value, q = s && poseOf(s, photo);
  if (!s || !q) return null;
  for (const f of project.value.features) {
    if (f.kind !== "face" || f.on || f.flush) continue;
    const g = geometryOf(s, f) as Face | null, h = g && hitZ(intrinsicsOf(s.params), q, p, g.p[2]);
    if (!g || !h) continue;
    const v = localOf(g, h);
    if (Math.abs(v[0]) < g.w / 2 + 1 && Math.abs(v[1]) < g.h / 2 + 1) return { f, g };
  }
  return null;
}

/** One corner of a thing. The fourth one measures it. */
export function tapThing(photo: string, p: Vec2, reach: number) {
  const t = tool.value;
  if (t?.kind !== "face" || !t.pts) return;
  const pts = [...t.pts, p];
  tool.value = { ...t, pts };
  if (pts.length === 4) void commitStroke(photo, { a: pts[0], b: pts[1], c: pts[2], d: pts[3] }, reach);
}

export async function commitStroke(photo: string, m: MarkInput, reach: number) {
  const t = tool.value;
  if (!t || t.kind === "rect" || t.kind === "distance") return;
  if (t.kind === "pole" && !t.first) {
    tool.value = { ...t, first: [m.a, m.b!] };
    return;
  }
  const input: MarkInput = t.kind === "pole" ? { a: t.first![0], b: t.first![1], c: m.a, d: m.b } : m;
  busy.value = "Finding the edge";
  const mid: Vec2 = t.kind === "face" && !t.pts && m.b ? [(m.a[0] + m.b[0]) / 2, (m.a[1] + m.b[1]) / 2] : m.a;
  const known = project.value.features.find((q) => q.id === t.feature);
  const host = (t.kind === "face" && t.pts) || t.kind === "pole" || t.kind === "edge" || t.kind === "block" || (known && !known.on) ? null : hostAt(photo, mid);
  const r = await work.mark(t.kind, photo, solution.value, input, reach, host?.g ?? null).finally(() => (busy.value = null));
  // someone quick may have picked another tool while the edge was looked up; leave that one alone
  const mine = tool.value === t;
  if (!r) {
    if (mine) tool.value = { ...t, first: null, ...(t.pts ? { pts: [] } : {}) };
    say(t.kind === "face" ? "No clear outline there. Zoom in and try the corners again." : t.kind === "hole" ? "No clear round edge there. Zoom in and drag from the middle to the rim." : "That mark could not be used. Try again a little slower.", "bad");
    return;
  }
  const pr = project.value;
  let f = pr.features.find((q) => q.id === t.feature);
  if (!f) {
    const base = t.kind !== "face" || t.pts ? NAMES[t.kind] : host ? "Detail" : "Opening";
    const n = pr.features.filter((q) => q.name.startsWith(base)).length;
    const used = new Set(pr.features.map((q) => q.hue));
    f = { id: newId(t.kind), kind: t.kind, name: n ? `${base} ${n + 1}` : base, hue: [0, 1, 2, 3, 4, 5].find((h) => !used.has(h)) ?? pr.features.length % 6, obs: {}, ...(t.kind === "block" ? { depth: 20 } : {}), ...(host ? { on: host.f.id } : t.kind === "face" && !t.pts ? { flush: true } : {}) };
  }
  const ft: Feature = { ...f, obs: { ...f.obs, [photo]: r.obs } };
  const has = pr.features.some((q) => q.id === ft.id);
  selected.value = ft.id;
  sizeKey.value = null;
  if (mine) tool.value = null;
  let next: Project = { ...pr, features: has ? pr.features.map((q) => (q.id === ft.id ? ft : q)) : [...pr.features, ft] };
  next = autoDims(next, ft);
  const before = Object.keys(ft.obs).length;
  await refresh(next, "Measuring");
  const now = project.value.features.find((q) => q.id === ft.id), why = solution.value?.failed.get(ft.id);
  if (why && now) {
    const go = nextPhotoFor(now);
    if (go) {
      view.value = go;
      tool.value = { kind: ft.kind, feature: ft.id, first: null, ...(t.pts ? { pts: [] } : {}) };
      say(ft.kind === "face" ? "Tap the same four corners here. Two views give the thickness." : ft.kind === "point" ? "Now mark the same spot here." : "Now trace the same thing here.");
    } else say(why, "bad");
  } else if (now) {
    const auto = Object.values(now.obs).filter((o) => o.auto).length;
    if (!r.snapped && t.kind !== "block") say("No clear edge nearby, so your stroke was used as it is. The interval is wider for it.");
    else if (auto && Object.keys(now.obs).length > before) say(`Also found in ${auto} more photo${auto > 1 ? "s" : ""}.`);
  }
}

/** Two edges or two holes nearly always mean someone wants the distance between them. */
function autoDims(pr: Project, f: Feature): Project {
  if ((f.kind !== "edge" && f.kind !== "hole") || f.on) return pr;
  const o = [...pr.features].reverse().find((q) => q.kind === f.kind && q.id !== f.id && !q.on);
  if (!o || pr.dims.some((d) => [d.a, d.b].includes(f.id))) return pr;
  const name = f.kind === "hole" ? "Hole spacing" : "Thickness";
  return { ...pr, dims: [...pr.dims, { id: newId("dim"), a: o.id, b: f.id, name }] };
}

export function pickForDistance(id: string) {
  const t = tool.value;
  if (t?.kind !== "distance") return;
  if (!t.a) {
    tool.value = { ...t, a: id };
    return;
  }
  if (t.a === id) return;
  const pr = project.value, A = pr.features.find((f) => f.id === t.a)!, B = pr.features.find((f) => f.id === id)!;
  const d = { id: newId("dim"), a: t.a, b: id, name: `${A.name} to ${B.name}` };
  tool.value = null;
  selected.value = d.id;
  void refresh({ ...pr, dims: [...pr.dims, d] });
}

export async function tapCorner(photo: string, p: Vec2) {
  const t = tool.value;
  if (t?.kind !== "rect") return;
  const pts = [...t.pts, p];
  if (pts.length < 4) {
    tool.value = { ...t, pts };
    return;
  }
  // clockwise from the first tap, whatever order the rest came in
  const c = [0, 1].map((i) => pts.reduce((s, q) => s + q[i], 0) / 4);
  const s = [...pts].sort((a, b) => Math.atan2(a[1] - c[1], a[0] - c[0]) - Math.atan2(b[1] - c[1], b[0] - c[0]));
  while (s[0] !== pts[0]) s.push(s.shift()!);
  const pr = project.value, photos = pr.photos.map((q) => (q.id === photo ? { ...q, rect: s } : q)), next = photos.find((q) => !q.rect);
  tool.value = next ? { ...t, pts: [] } : null;
  if (next) view.value = next.id;
  await refresh({ ...pr, photos });
}

export function edit(id: string, p: Partial<Feature> & { reading?: Reading }) {
  const pr = project.value;
  const next = {
    ...pr, features: pr.features.map((f) => (f.id === id ? { ...f, ...p } : f)),
    dims: pr.dims.map((d) => (d.id === id ? { ...d, ...(p.name !== undefined ? { name: p.name } : {}), ...("reading" in p ? { reading: p.reading } : {}) } : d)),
  };
  if (Object.keys(p).every((k) => k === "name")) {
    project.value = next;
    keep();
  } else void refresh(next);
}

export function remove(id: string) {
  const pr = project.value;
  // what sits on a thing is measured from it, and goes with it
  const gone = new Set([id, ...pr.features.filter((f) => f.on === id).map((f) => f.id)]);
  if (selected.value && gone.has(selected.value)) select(null);
  void refresh({
    ...pr, features: pr.features.filter((f) => !gone.has(f.id)), dims: pr.dims.filter((d) => !gone.has(d.id) && !gone.has(d.a) && !gone.has(d.b)),
  });
}
