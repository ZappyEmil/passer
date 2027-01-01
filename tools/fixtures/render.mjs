/**
 * Re-creates the sample photos. Needs Chrome with a GPU and the CC0 inputs in
 * .cache/ph (see docs/FIXTURES.md). Usage: node tools/fixtures/render.mjs [scene] [samples] [shot]
 */
import { build } from "esbuild";
import { createServer } from "node:http";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { chromium } from "playwright-core";

const only = process.argv[2] && process.argv[2] !== "all" ? [process.argv[2]] : ["pole", "wall", "desk", "display"];
const samples = Number(process.argv[3] ?? 400);
const one = process.argv[4] !== undefined ? Number(process.argv[4]) : null;
const out = process.env.OUT ?? "public/samples";

const js = (await build({ entryPoints: ["tools/fixtures/scenes.ts"], bundle: true, format: "esm", write: false, logLevel: "error" })).outputFiles[0].text;
const srv = createServer((q, r) => {
  const u = new URL(q.url, "http://x").pathname;
  if (u === "/") return r.setHeader("content-type", "text/html"), r.end('<body style="margin:0;background:#000"><script type="module" src="/s.js"></script>');
  if (u === "/s.js") return r.setHeader("content-type", "text/javascript"), r.end(js);
  const f = `.cache${u}`;
  if (u.startsWith("/ph/") && !u.includes("..") && existsSync(f)) return r.end(readFileSync(f));
  r.statusCode = 404;
  r.end();
}).listen(0);
await new Promise((r) => srv.once("listening", r));
const b = await chromium.launch({ channel: "chrome", headless: true, args: ["--enable-unsafe-webgpu", "--enable-features=WebGPU", "--enable-gpu", "--ignore-gpu-blocklist"] });
const p = await b.newPage({ viewport: { width: 1200, height: 900 } });
p.on("console", (m) => ["error", "warning"].includes(m.type()) && console.log("[page]", m.text().slice(0, 300)));
p.on("pageerror", (e) => console.log("[page]", e.message));
p.setDefaultTimeout(0);
await p.goto(`http://localhost:${srv.address().port}/`);
await p.waitForFunction(() => !!window.renderShot);
for (const s of only) {
  mkdirSync(`${out}/${s}`, { recursive: true });
  const n = await p.evaluate((x) => window.shotCount(x), s);
  const shots = [];
  let truth, K;
  for (let i = 0; i < n; i++) {
    if (one !== null && i !== one) continue;
    const t = Date.now();
    const r = await p.evaluate(([a, c, d]) => window.renderShot(a, c, d), [s, i, samples]);
    const buf = Buffer.from(r.jpeg.split(",")[1], "base64");
    writeFileSync(`${out}/${s}/${i + 1}.jpg`, buf);
    ({ truth } = r.meta);
    K = r.meta.K;
    shots.push({ file: `${i + 1}.jpg`, w: r.meta.w, h: r.meta.h, f35: r.meta.f35, pose: r.meta.pose });
    console.log(s, i + 1, `${((Date.now() - t) / 1000).toFixed(1)} s`, `${(buf.length / 1024) | 0} kB`);
  }
  if (one === null) writeFileSync(`${out}/${s}/truth.json`, JSON.stringify({ truth, K, shots }, null, 1));
}
await b.close();
srv.close();
