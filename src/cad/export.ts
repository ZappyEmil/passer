import { strToU8, zipSync } from "fflate";
import type { MeshData } from "./kernel";

export interface Printable extends MeshData {
  name: string;
  size: [number, number, number];
}

/** Lay bodies out side by side, resting on the bed, centred on the origin. */
export function plate(bodies: Printable[], gap = 8): Printable[] {
  const total = bodies.reduce((s, b) => s + b.size[0], 0) + gap * (bodies.length - 1);
  let x = -total / 2;
  return bodies.map((b) => {
    const cx = x + b.size[0] / 2;
    x += b.size[0] + gap;
    const pos = Float32Array.from(b.pos);
    for (let i = 0; i < pos.length; i += 3) pos[i] += cx;
    return { ...b, pos };
  });
}

export function toSTL(bodies: Printable[]): Uint8Array {
  const n = bodies.reduce((s, b) => s + b.tri.length / 3, 0);
  const buf = new ArrayBuffer(84 + 50 * n), v = new DataView(buf);
  new Uint8Array(buf).set(strToU8("Passer binary STL, millimetres"));
  v.setUint32(80, n, true);
  let o = 84;
  for (const { pos, tri } of bodies)
    for (let i = 0; i < tri.length; i += 3) {
      const p = [0, 1, 2].map((k) => [0, 1, 2].map((c) => pos[tri[i + k] * 3 + c]));
      const a = p[1].map((q, c) => q - p[0][c]), b = p[2].map((q, c) => q - p[0][c]);
      const m = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
      const l = Math.hypot(...m) || 1;
      for (const q of [...m.map((c) => c / l), ...p.flat()]) {
        v.setFloat32(o, q, true);
        o += 4;
      }
      o += 2;
    }
  return new Uint8Array(buf);
}

export function parseSTL(u: Uint8Array): MeshData {
  const v = new DataView(u.buffer, u.byteOffset, u.byteLength);
  const pts: number[] = [];
  if (u.length >= 84 && u.length === 84 + 50 * v.getUint32(80, true)) {
    for (let i = 0, n = v.getUint32(80, true); i < n; i++)
      for (let k = 0; k < 9; k++) pts.push(v.getFloat32(84 + 50 * i + 12 + 4 * k, true));
  } else {
    for (const m of new TextDecoder().decode(u).matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) pts.push(+m[1], +m[2], +m[3]);
  }
  if (!pts.length || pts.length % 9 || pts.some((p) => !Number.isFinite(p))) throw new Error("Not a readable STL file.");
  const key = new Map<string, number>(), pos: number[] = [], tri: number[] = [];
  for (let i = 0; i < pts.length; i += 3) {
    const k = `${Math.round(pts[i] * 1e4)},${Math.round(pts[i + 1] * 1e4)},${Math.round(pts[i + 2] * 1e4)}`;
    let j = key.get(k);
    if (j === undefined) {
      j = pos.length / 3;
      key.set(k, j);
      pos.push(pts[i], pts[i + 1], pts[i + 2]);
    }
    tri.push(j);
  }
  const clean: number[] = [];
  for (let i = 0; i < tri.length; i += 3)
    if (tri[i] !== tri[i + 1] && tri[i + 1] !== tri[i + 2] && tri[i] !== tri[i + 2]) clean.push(tri[i], tri[i + 1], tri[i + 2]);
  return { pos: Float32Array.from(pos), tri: Uint32Array.from(clean) };
}

const esc = (s: string) => s.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!);

export function to3MF(bodies: Printable[], title: string, description: string): Uint8Array {
  const f = (x: number) => String(+x.toFixed(4));
  const objs = bodies.map((b, i) => {
    const v: string[] = [], t: string[] = [];
    for (let k = 0; k < b.pos.length; k += 3) v.push(`<vertex x="${f(b.pos[k])}" y="${f(b.pos[k + 1])}" z="${f(b.pos[k + 2])}"/>`);
    for (let k = 0; k < b.tri.length; k += 3) t.push(`<triangle v1="${b.tri[k]}" v2="${b.tri[k + 1]}" v3="${b.tri[k + 2]}"/>`);
    return `<object id="${i + 1}" type="model" name="${esc(b.name)}"><mesh><vertices>${v.join("")}</vertices><triangles>${t.join("")}</triangles></mesh></object>`;
  });
  const model = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
<metadata name="Title">${esc(title)}</metadata><metadata name="Description">${esc(description)}</metadata><metadata name="Application">Passer</metadata>
<resources>${objs.join("")}</resources>
<build>${bodies.map((_, i) => `<item objectid="${i + 1}"/>`).join("")}</build>
</model>`;
  return zipSync({
    "[Content_Types].xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>`),
    "_rels/.rels": strToU8(`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`),
    "3D/3dmodel.model": strToU8(model),
  }, { level: 6 });
}
