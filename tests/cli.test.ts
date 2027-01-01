import { execFileSync, execSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "passer-")), brief = join(dir, "brief.json"), CLI = "dist-cli/passer.mjs";
const run = (...a: string[]) => execFileSync(process.execPath, [CLI, ...a], { encoding: "utf8" });
beforeAll(() => {
  execSync("npm run cli", { stdio: "pipe" });
  run("measure", "examples/pole.job.json", "-o", brief);
}, 60000);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("command line", () => {
  it("goes from photos to a brief", () => {
    const d = JSON.parse(readFileSync(brief, "utf8")).features[0].diameter;
    expect(Math.abs(d.value - 42.4)).toBeLessThanOrEqual(d.plusMinus);
  });
  it("makes a clamp that passes its own check, and fails one pushed into the post", () => {
    const ok = join(dir, "ok.stl"), bad = join(dir, "bad.stl");
    run("make", brief, "--grip", "clamp", "--carry", "hook", "--site", "-o", ok);
    expect(JSON.parse(run("check", ok, brief)).ok).toBe(true);
    run("make", brief, "--grip", "pad", "--carry", "hook", "--site", "--set", "along=148", "--set", "reach=40", "-o", bad);
    expect(() => run("check", bad, brief)).toThrow();
  });
  it("measures a thing with its details, exports the numbers and makes a case", () => {
    const b = join(dir, "display.json"), stl = join(dir, "case.stl");
    run("measure", "examples/display.job.json", "-o", b);
    const t = JSON.parse(readFileSync(b, "utf8")).things[0];
    for (const [q, v] of [[t.width, 112.6], [t.height, 84.2], [t.thickness, 16.4], [t.details[0].width, 85.4], [t.details[0].fromLeft, 6.3], [t.details[1].diameter, 9.1]])
      expect(Math.abs(q.value - v)).toBeLessThanOrEqual(q.plusMinus);
    expect(run("brief", b, "--py")).toMatch(/^display_width = 11\d/m);
    expect(run("brief", b, "--dxf")).toContain("CIRCLE");
    expect(run("brief", b, "--svg")).toContain("<svg");
    run("make", b, "--part", "case", "--set", "wall=3", "-o", stl);
    expect(readFileSync(stl).length).toBeGreaterThan(10000);
    expect(() => run("make", b, "--part", "plug", "-o", stl)).toThrow(/hole/);
    expect(() => run("make", b, "--part", "case", "--set", "wal=3", "-o", stl)).toThrow(/Unknown setting/);
  }, 30000);
  it("checks a design drawn around a thing in the thing's own coordinates", () => {
    const b = join(dir, "display.json"), at = (x: number, y: number, z: number) => {
      // a 20 mm cube as an ASCII STL
      const P = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [x + (i & 1) * 20, y + ((i >> 1) & 1) * 20, z + (i >> 2) * 20]);
      const T = [[0, 2, 1], [1, 2, 3], [4, 5, 6], [5, 7, 6], [0, 1, 4], [1, 5, 4], [2, 6, 3], [3, 6, 7], [0, 4, 2], [2, 4, 6], [1, 3, 5], [3, 7, 5]];
      const f = join(dir, "cube.stl");
      writeFileSync(f, `solid c\n${T.map((t) => `facet normal 0 0 0\nouter loop\n${t.map((i) => `vertex ${P[i].join(" ")}`).join("\n")}\nendloop\nendfacet`).join("\n")}\nendsolid c\n`);
      return f;
    };
    expect(JSON.parse(run("check", at(-10, -10, 0), b, "--in", "display")).ok).toBe(true);
    expect(() => run("check", at(-10, -10, -5), b, "--in", "display")).toThrow();
    // right beside it: fine at the likely size, not at the largest
    expect(() => run("check", at(56.7, -10, -10), b, "--in", "display")).toThrow();
  }, 30000);
  it("speaks MCP", async () => {
    const p = spawn(process.execPath, [CLI, "mcp"]), out: string[] = [];
    let buf = "";
    p.stdout.on("data", (d) => (buf += d));
    const ask = async (id: number, method: string, params = {}) => {
      p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
      for (let i = 0; i < 400; i++) {
        const l = buf.split("\n").slice(0, -1).map((s) => JSON.parse(s)).find((m) => m.id === id);
        if (l) return l.result;
        await new Promise((r) => setTimeout(r, 25));
      }
      throw new Error("no answer");
    };
    expect((await ask(1, "initialize", { protocolVersion: "2025-06-18" })).serverInfo.name).toBe("passer");
    expect((await ask(2, "tools/list")).tools.map((t: { name: string }) => t.name)).toEqual(["measure_photos", "read_site", "check_part", "list_parts", "make_part"]);
    const made = await ask(3, "tools/call", { name: "make_part", arguments: { brief, grip: "saddle", carry: "ring", out: join(dir, "r.3mf") } });
    expect(made.isError).toBeUndefined();
    expect((await ask(4, "tools/call", { name: "read_site", arguments: { brief: "nope.json" } })).isError).toBe(true);
    p.kill();
    void out;
  }, 20000);
});
