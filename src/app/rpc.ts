import type { Api } from "./worker";

const w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
const open = new Map<number, { ok: (v: never) => void; no: (e: Error) => void }>();
let n = 0;
w.onmessage = (e: MessageEvent<{ id: number; ok?: unknown; err?: string }>) => {
  const p = open.get(e.data.id);
  open.delete(e.data.id);
  if (e.data.err !== undefined) p?.no(new Error(e.data.err));
  else p?.ok(e.data.ok as never);
};
w.onerror = (e) => {
  for (const p of open.values()) p.no(new Error(e.message || "The background worker stopped."));
  open.clear();
};

export const work = new Proxy({}, {
  get: (_, fn: string) => (...args: unknown[]) =>
    new Promise((ok, no) => {
      open.set(++n, { ok, no });
      w.postMessage({ id: n, fn, args });
    }),
}) as { [K in keyof Api]: (...a: Parameters<Api[K]>) => Promise<Awaited<ReturnType<Api[K]>>> };
