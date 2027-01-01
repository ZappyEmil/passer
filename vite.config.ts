import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

/** "Nothing is uploaded" is enforced by the browser, not just promised: the page may only talk to its own origin. */
const CSP = [
  "default-src 'self'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'", "img-src 'self' blob: data:",
  "font-src 'self' data:", "connect-src 'self'", "worker-src 'self' blob:", "object-src 'none'", "base-uri 'none'", "form-action 'none'",
].join("; ");

const shell = (): Plugin => ({
  name: "passer-shell",
  apply: "build",
  transformIndexHtml: () => [{ tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: CSP }, injectTo: "head-prepend" }],
  generateBundle(_, bundle) {
    const files = Object.keys(bundle).filter((f) => !f.endsWith(".map") && !/-(latin-ext|vietnamese|cyrillic)/.test(f));
    const key = createHash("sha256").update(files.sort().join()).digest("hex").slice(0, 10);
    this.emitFile({
      type: "asset", fileName: "sw.js", source: `// Keeps the workbench usable without a connection.
const SHELL = "passer-${key}", EXTRA = "passer-extra";
const FILES = ${JSON.stringify(["./", ...files.map((f) => `./${f}`)])};
addEventListener("install", (e) => e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).then(() => skipWaiting())));
addEventListener("activate", (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n !== SHELL && n !== EXTRA).map((n) => caches.delete(n)))).then(() => clients.claim())));
addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return;
  const fresh = () => fetch(e.request).then((r) => {
    if (r.ok) { const c = r.clone(); caches.open(u.pathname.includes("/assets/") ? SHELL : EXTRA).then((q) => q.put(e.request, c)); }
    return r;
  });
  // hashed files never change; everything else prefers the network
  e.respondWith(u.pathname.includes("/assets/")
    ? caches.match(e.request).then((r) => r || fresh())
    : fresh().catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || Response.error())));
});
`,
    });
  },
});

/** The licences of everything that ends up in the built site, shipped with it. */
const licences = (): Plugin => ({
  name: "passer-licences",
  apply: "build",
  generateBundle() {
    const all = ["@fontsource-variable/schibsted-grotesk", "@preact/signals", "@preact/signals-core", "fflate", "manifold-3d", "preact", "three"];
    const read = (f: string) => readFileSync(f, "utf8").trim();
    const parts = [["Passer", read("LICENSE")], ["Bundled data", read("THIRD_PARTY.md")], ...all.map((d) => [d, read(`node_modules/${d}/LICENSE`)])];
    this.emitFile({ type: "asset", fileName: "licences.txt", source: parts.map(([n, t]) => `${n}\n${"=".repeat(n.length)}\n\n${t}\n`).join("\n\n") });
  },
});

/** Link previews need full addresses, which are only known where the site is published. */
const preview = (): Plugin => ({
  name: "passer-preview",
  apply: "build",
  transformIndexHtml: {
    order: "post",
    handler: (html) => (process.env.SITE_URL ? html.replace(/(property="og:image" content=")\.\//, `$1${process.env.SITE_URL.replace(/\/*$/, "/")}`) : html),
  },
});

export default defineConfig({
  base: "./",
  plugins: [shell(), licences(), preview()],
  worker: { format: "es" },
  build: {
    target: "es2023", chunkSizeWarningLimit: 900,
    rollupOptions: { input: { index: "index.html", method: "method.html" } },
  },
  server: { port: 5267, strictPort: true },
  // the coverage tests solve hundreds of scenes; slow machines need the room
  test: { include: ["tests/**/*.test.ts"], testTimeout: 120_000 },
});
