/** Fetches the CC0 textures and skies the sample scenes use from Poly Haven into .cache/ph. */
import { mkdirSync, writeFileSync } from "node:fs";

const TEXTURES = { painted_plaster_wall: "2k", beige_wall_001: "2k", oak_veneer_01: "2k", concrete_floor_02: "1k" };
const SKIES = ["hotel_rooftop_balcony", "lythwood_room"];
const files = async (id) => {
  const r = await fetch(`https://api.polyhaven.com/files/${id}`);
  if (!r.ok) throw new Error(`${id}: ${r.status}`);
  return r.json();
};
const save = async (url, name) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  writeFileSync(`.cache/ph/${name}`, Buffer.from(await r.arrayBuffer()));
  console.log(name);
};

mkdirSync(".cache/ph", { recursive: true });
for (const [id, size] of Object.entries(TEXTURES)) {
  const f = await files(id);
  for (const k of ["Diffuse", "nor_gl", "Rough"]) await save(f[k][size].jpg.url, `${id}_${k}.jpg`);
}
for (const id of SKIES) await save((await files(id)).hdri["1k"].hdr.url, `${id}.hdr`);
