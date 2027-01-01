/** Manifold (WASM) with automatic clean-up: everything created inside `arena` is freed unless kept. */
import init from "manifold-3d";
import type { CrossSection, Manifold, ManifoldToplevel } from "manifold-3d";

let wasm: ManifoldToplevel | null = null;
let live: { delete(): void }[] | null = null;

export async function loadKernel(locate?: () => string): Promise<ManifoldToplevel> {
  if (wasm) return wasm;
  const m = (await init(locate ? { locateFile: locate } : undefined)) as ManifoldToplevel;
  m.setup();
  for (const C of [m.Manifold, m.CrossSection] as unknown as { prototype: Record<string, unknown> }[])
    for (const host of [C, C.prototype] as Record<string, unknown>[])
      for (const k of Object.getOwnPropertyNames(host)) {
        const d = Object.getOwnPropertyDescriptor(host, k);
        if (!d || typeof d.value !== "function" || !d.writable || k === "constructor" || k === "delete") continue;
        const f = d.value as (...a: unknown[]) => unknown;
        host[k] = function (this: unknown, ...a: unknown[]) {
          const r = f.apply(this, a);
          if (live && (r instanceof m.Manifold || r instanceof m.CrossSection)) live.push(r as { delete(): void });
          return r;
        };
      }
  wasm = m;
  return m;
}

export const K = (): ManifoldToplevel => {
  if (!wasm) throw new Error("geometry kernel not loaded");
  return wasm;
};

/** Run `f`, then free every solid it made. Return plain data only. */
export function arena<T>(f: () => T): T {
  const outer = live;
  live = [];
  try {
    return f();
  } finally {
    for (const o of new Set(live)) {
      try {
        o.delete();
      } catch {
        /* already freed */
      }
    }
    live = outer;
  }
}

export interface MeshData {
  pos: Float32Array;
  tri: Uint32Array;
}

export function toMesh(s: Manifold): MeshData {
  const m = s.getMesh();
  const n = m.numProp, c = m.vertProperties.length / n;
  const pos = new Float32Array(c * 3);
  for (let i = 0; i < c; i++) for (let k = 0; k < 3; k++) pos[i * 3 + k] = m.vertProperties[i * n + k];
  return { pos, tri: Uint32Array.from(m.triVerts) };
}

/** Rebuild a solid from triangles, welding vertices first. Throws when it is not watertight. */
export function fromMesh(d: MeshData): Manifold {
  const { Mesh, Manifold } = K();
  const mesh = new Mesh({ numProp: 3, vertProperties: d.pos, triVerts: d.tri });
  const r = new Manifold(mesh.merge(1e-4));
  live?.push(r);
  return r;
}

export type { CrossSection, Manifold };
