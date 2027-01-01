import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "passer-")), brief = join(dir, "brief.json"), CLI = "dist-cli/passer.mjs";
const run = (...a: string[]) => execFileSync(process.execPath, [CLI, ...a], { encoding: "utf8" });
beforeAll(() => {
  execFileSync(process.execPath, ["node_modules/esbuild/bin/esbuild", ...JSON.parse(readFileSync("package.json", "utf8")).scripts.cli.match(/(?:"[^"]*"|\S)+/g).slice(1).map((s: string) => s.replace(/"/g, ""))]);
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
    expect((await ask(2, "tools/list")).tools.map((t: { name: string }) => t.name)).toEqual(["measure_photos", "read_site", "check_part", "make_part"]);
    const made = await ask(3, "tools/call", { name: "make_part", arguments: { brief, grip: "saddle", carry: "ring", out: join(dir, "r.3mf") } });
    expect(made.isError).toBeUndefined();
    expect((await ask(4, "tools/call", { name: "read_site", arguments: { brief: "nope.json" } })).isError).toBe(true);
    p.kill();
    void out;
  }, 20000);
});
