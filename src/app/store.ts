/** The user's own projects stay in this browser. Nothing is uploaded. */
import type { Project } from "../core/model";
import type { Spec } from "../cad/spec";

export interface Saved {
  key: "mine";
  project: Project;
  spec: Spec;
  /** grip not picked by hand yet */
  auto?: boolean;
  files: Record<string, Blob>;
}

const db = (): Promise<IDBDatabase> =>
  new Promise((ok, no) => {
    const r = indexedDB.open("passer", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("projects", { keyPath: "key" });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
const tx = async <T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
  const d = await db();
  return new Promise((ok, no) => {
    const r = f(d.transaction("projects", mode).objectStore("projects"));
    r.onsuccess = () => (d.close(), ok(r.result));
    r.onerror = () => (d.close(), no(r.error));
  });
};

export const save = (s: Saved) => tx("readwrite", (o) => o.put(s)).catch(() => undefined);
export const load = () => tx<Saved | undefined>("readonly", (o) => o.get("mine")).catch(() => undefined);
export const wipe = () => tx("readwrite", (o) => o.delete("mine")).catch(() => undefined);
