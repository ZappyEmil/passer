#!/usr/bin/env node
/** Command line and MCP server around the same code the web app runs. */
import { measurePhotos } from "./measure";
import { readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { briefMarkdown, briefSCAD, type Brief } from "../cad/brief";
import { checkPart } from "../cad/check";
import { parseSTL, plate, to3MF, toSTL } from "../cad/export";
import { loadKernel } from "../cad/kernel";
import { mul4, type M4 } from "../cad/mat4";
import { buildPart } from "../cad/parts";
import { CARRIES, DEFAULT_SPEC, GRIPS, type CarryKind, type GripInput, type GripKind, type Spec } from "../cad/spec";
import type { Vec3 } from "../core/linalg";

const HELP = `passer: measure from photos, and work with the site brief

  passer measure <job.json> -o brief.json        photos and rough strokes in, brief out (see docs/AGENTS.md)
  passer brief <brief.json> [--md | --scad]      read the measurements
  passer check <part.stl> <brief.json>           does the part clear its surroundings? exit 1 if not
  passer make <brief.json> --grip clamp --carry hook [--on id,id] [--set key=value ...] -o part.3mf
                                                 build a stock part; .stl or .3mf. --site writes it in the site frame
  passer mcp                                     Model Context Protocol server on stdio

Grips:    ${Object.keys(GRIPS).join(", ")}
Carriers: ${Object.keys(CARRIES).join(", ")}
Settings: along, up, turn, reach, load, wall, screw, hook.depth, hook.lip, hook.width, ring.diameter, ring.open, tray.w, tray.d, tray.h`;

const readBrief = (f: string): Brief => {
  const b = JSON.parse(readFileSync(f, "utf8")) as Brief;
  if (b.format !== "passer-brief") throw new Error(`${f} is not a Passer brief.`);
  return b;
};

function inputFor(b: Brief, grip: GripKind, on: string[]): GripInput {
  const fs = on.map((id) => b.features.find((f) => f.id === id)).filter((f) => !!f);
  if (grip === "clamp" || grip === "saddle") {
    const f = fs.find((x) => x.kind === "pole");
    if (!f?.diameter) throw new Error("This grip needs a pole. Pass --on <id>.");
    return { d: f.diameter.value, u: f.diameter.plusMinus };
  }
  const dist = (x: string, y: string) => b.distances.find((d) => d.between.includes(x) && d.between.includes(y));
  if (grip === "plate") {
    const P = fs.filter((x) => x.kind === "hole").map((x) => x.geometry.centre as Vec3);
    if (!P.length) throw new Error("A screw plate needs holes. Pass --on <id>,<id>.");
    const c = [0, 1].map((i) => P.reduce((s, p) => s + p[i], 0) / P.length);
    const d = fs.length > 1 ? dist(fs[0].id, fs[1].id) : undefined;
    return { holes: P.map((p) => [p[0] - c[0], p[1] - c[1]]), u: d?.plusMinus ?? Math.hypot(...fs[0].positionPlusMinus) };
  }
  if (grip === "clip") {
    const d = fs.length > 1 ? dist(fs[0].id, fs[1].id) : undefined;
    if (!d) throw new Error("An edge clamp needs two edges with a measured distance between them.");
    return { t: d.value, u: d.plusMinus };
  }
  return { u: 0.5 };
}

function make(b: Brief, o: { grip: GripKind; carry: CarryKind; on?: string[]; set?: Record<string, number>; site?: boolean }) {
  if (!GRIPS[o.grip] || !CARRIES[o.carry]) throw new Error("Unknown grip or carrier.");
  const at = b.attach.find((a) => a.grip === o.grip && (!o.on?.length || o.on.every((i) => a.on.includes(i))));
  const on = o.on?.length ? o.on : at?.on ?? [];
  const spec: Spec = { ...structuredClone(DEFAULT_SPEC), grip: o.grip, carry: o.carry, on };
  for (const [k, v] of Object.entries(o.set ?? {})) {
    const [g, c] = k.split(".");
    const host = (c ? spec[g as "hook"] : spec) as unknown as Record<string, number>;
    if (!host || typeof host[c ?? g] !== "number" || !Number.isFinite(v)) throw new Error(`Unknown setting ${k}.`);
    host[c ?? g] = v;
  }
  const part = buildPart(spec, inputFor(b, o.grip, on));
  if (!o.site) return { part, bodies: plate(part.bodies) };
  if (!at) throw new Error("The brief has no mounting frame for this grip.");
  const f = at.frame, t = (spec.turn * Math.PI) / 180, C = Math.cos(t), S = Math.sin(t);
  const z = f.z.map((v, i) => v * C + f.x[i] * S), x = f.x.map((v, i) => v * C - f.z[i] * S);
  const shiftBy = (i: number) => (o.grip === "clip" ? f.x[i] : o.grip === "pad" ? f.x[i] : f.y[i]) * spec.along + (o.grip === "pad" ? f.y[i] * spec.up : 0);
  const M: M4 = [...x, 0, ...f.y, 0, ...z, 0, ...f.origin.map((v, i) => v + shiftBy(i)), 1];
  return {
    part, bodies: part.bodies.map((q) => {
      const m = mul4(M, q.toMount), pos = Float32Array.from(q.pos);
      for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) pos[i + k] = m[k] * q.pos[i] + m[4 + k] * q.pos[i + 1] + m[8 + k] * q.pos[i + 2] + m[12 + k];
      return { ...q, pos };
    }),
  };
}

const write = (file: string, bodies: Parameters<typeof toSTL>[0], title: string) =>
  writeFileSync(file, /\.3mf$/i.test(file) ? to3MF(bodies, title, "Made with Passer") : toSTL(bodies));

const TOOLS = [
  { name: "measure_photos", description: "Measure things in JPEG photos that show the printed Passer sheet. Takes a job file with photo paths, features and rough strokes in pixels (they snap to the nearest edge, about 20 px of slack), writes a site brief. Reports what could not be measured and why.", inputSchema: { type: "object", properties: { job: { type: "string", description: "Path to job.json" }, out: { type: "string", description: "Where to write brief.json" } }, required: ["job", "out"] } },
  { name: "read_site", description: "Read a Passer site brief: measured features with 95 % intervals, solid surroundings and suggested attachment frames. Start here.", inputSchema: { type: "object", properties: { brief: { type: "string", description: "Path to brief.json" } }, required: ["brief"] } },
  { name: "check_part", description: "Check an STL modelled in the site frame (mm) against the brief. Reports collisions at the smallest, nominal and largest size the measurements allow. Repeat until ok is true.", inputSchema: { type: "object", properties: { brief: { type: "string" }, stl: { type: "string", description: "Path to the STL" } }, required: ["brief", "stl"] } },
  {
    name: "make_part", description: "Build a stock part (grip + carrier) sized from the brief and write it to a file.",
    inputSchema: {
      type: "object", required: ["brief", "grip", "carry", "out"],
      properties: {
        brief: { type: "string" }, grip: { enum: Object.keys(GRIPS) }, carry: { enum: Object.keys(CARRIES) }, on: { type: "array", items: { type: "string" } },
        set: { type: "object", additionalProperties: { type: "number" }, description: "For example {\"reach\": 20, \"hook.depth\": 60}" },
        site: { type: "boolean", description: "Write it in the site frame instead of laid out for printing" }, out: { type: "string", description: "Output path, .stl or .3mf" },
      },
    },
  },
];

async function call(name: string, a: Record<string, never>): Promise<string> {
  if (name === "read_site") return briefMarkdown(readBrief(a.brief)) + "\n```json\n" + JSON.stringify(readBrief(a.brief)) + "\n```";
  if (name === "measure_photos") {
    const r = measurePhotos(a.job);
    writeFileSync(a.out, JSON.stringify(r.brief, null, 2));
    return JSON.stringify({ wrote: a.out, problems: r.problems }) + "\n" + briefMarkdown(r.brief);
  }
  await loadKernel();
  if (name === "check_part") return JSON.stringify(checkPart(readBrief(a.brief), parseSTL(readFileSync(a.stl))), null, 1);
  if (name === "make_part") {
    const r = make(readBrief(a.brief), a as never);
    write(a.out, r.bodies, `${a.grip} + ${a.carry}`);
    return JSON.stringify({ wrote: a.out, accepts: r.part.windows, hardware: r.part.hardware, notes: r.part.notes });
  }
  throw new Error(`Unknown tool ${name}`);
}

function mcp() {
  const send = (o: object) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...o }) + "\n");
  createInterface({ input: process.stdin }).on("line", async (line) => {
    let m: { id?: number | string; method?: string; params?: Record<string, never> };
    try {
      m = JSON.parse(line);
    } catch {
      return send({ id: null, error: { code: -32700, message: "Parse error" } });
    }
    if (m.id === undefined) return;
    if (m.method === "initialize")
      return send({ id: m.id, result: { protocolVersion: (m.params as unknown as { protocolVersion?: string })?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "passer", version: "0.1.0" } } });
    if (m.method === "ping") return send({ id: m.id, result: {} });
    if (m.method === "tools/list") return send({ id: m.id, result: { tools: TOOLS } });
    if (m.method === "tools/call") {
      try {
        const text = await call(m.params!.name, m.params!.arguments ?? ({} as never));
        return send({ id: m.id, result: { content: [{ type: "text", text }] } });
      } catch (e) {
        return send({ id: m.id, result: { isError: true, content: [{ type: "text", text: (e as Error).message }] } });
      }
    }
    send({ id: m.id, error: { code: -32601, message: "Method not found" } });
  });
}

async function main(argv: string[]) {
  const [cmd, ...rest] = argv;
  const flag = (n: string) => {
    const i = rest.indexOf(n);
    return i < 0 ? undefined : rest[i + 1];
  };
  if (cmd === "mcp") return mcp();
  if (cmd === "brief" && rest[0]) {
    const b = readBrief(rest[0]);
    return console.log(rest.includes("--scad") ? briefSCAD(b) : rest.includes("--md") ? briefMarkdown(b) : JSON.stringify(b, null, 2));
  }
  if (cmd === "check" && rest[1]) {
    await loadKernel();
    const r = checkPart(readBrief(rest[1]), parseSTL(readFileSync(rest[0])));
    console.log(JSON.stringify(r, null, 2));
    process.exitCode = r.ok ? 0 : 1;
    return;
  }
  const out = flag("-o");
  if (cmd === "measure" && rest[0]) {
    const r = measurePhotos(rest[0]);
    for (const p of r.problems) console.error(p);
    if (!out) return console.log(JSON.stringify(r.brief, null, 2));
    writeFileSync(out, JSON.stringify(r.brief, null, 2));
    for (const f of r.brief.features) if (f.diameter) console.log(`${f.name}: ${f.diameter.value} ± ${f.diameter.plusMinus} mm`);
    for (const d of r.brief.distances) console.log(`${d.name}: ${d.value} ± ${d.plusMinus} mm`);
    return console.log(`Wrote ${out}`);
  }
  if (cmd === "make" && rest[0] && out) {
    await loadKernel();
    const set = Object.fromEntries(rest.flatMap((x, i) => (x === "--set" ? [rest[i + 1].split("=") as [string, string]] : [])).map(([k, v]) => [k, Number(v)]));
    const r = make(readBrief(rest[0]), { grip: flag("--grip") as GripKind, carry: flag("--carry") as CarryKind, on: flag("--on")?.split(","), set, site: rest.includes("--site") });
    write(out, r.bodies, `${flag("--grip")} + ${flag("--carry")}`);
    for (const w of r.part.windows) console.log(`${w.label}: accepts ${w.lo.toFixed(1)} to ${w.hi.toFixed(1)} mm`);
    return console.log([...r.part.hardware, ...r.part.notes, `Wrote ${out}`].join("\n"));
  }
  console.log(HELP);
  process.exitCode = cmd && cmd !== "help" && cmd !== "--help" ? 2 : 0;
}

main(process.argv.slice(2)).catch((e: Error) => {
  console.error(e.message);
  process.exitCode = 2;
});
