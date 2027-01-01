/**
 * Path-traced test scenes with exactly known dimensions.
 * Runs in a browser page driven by render.mjs. Units: millimetres in, 1/100 in the scene graph.
 */
import * as THREE from "three/webgpu";
import { HDRLoader } from "three/examples/jsm/loaders/HDRLoader.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { WebGPUPathTracer } from "three-gpu-pathtracer/webgpu";
import { lookAt, normalise, type Intrinsics, type Pose } from "../../src/core/camera";
import { mulMtV, type Vec3 } from "../../src/core/linalg";
import { sheetArtwork } from "../../src/core/target";

const U = 0.01;
const OUT = { w: 2016, h: 1512 };
/** the "phone": 26 mm equivalent, slightly off-centre, mild barrel distortion */
const K: Intrinsics = { f: 1452, cx: 1013.2, cy: 750.4, k1: 0.021, k2: -0.034 };
const PIN = { w: 2200, h: 1650, f: 1480 };

const tl = new THREE.TextureLoader();
async function tex(name: string, mmPerTile: number, w: number, h: number, srgb = false) {
  const t = await tl.loadAsync(`/ph/${name}.jpg`);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(w / mmPerTile, h / mmPerTile);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  return t;
}
async function surface(id: string, tile: number, w: number, h: number, o: { normal?: number; tint?: string; off?: [number, number] } = {}) {
  const [map, normalMap, roughnessMap] = await Promise.all([
    tex(`${id}_Diffuse`, tile, w, h, true), tex(`${id}_nor_gl`, tile, w, h), tex(`${id}_Rough`, tile, w, h),
  ]);
  for (const t of [map, normalMap, roughnessMap]) t.offset.set(...(o.off ?? [0, 0]));
  return new THREE.MeshStandardMaterial({
    map, normalMap, roughnessMap, roughness: 1, color: o.tint ?? "#fff",
    normalScale: new THREE.Vector2(o.normal ?? 1, o.normal ?? 1),
  });
}

/** The printed sheet, very slightly wavy like real office paper. */
function paper(rotDeg = 0): THREE.Object3D {
  const S = 11, W = 210, H = 297;
  const c = document.createElement("canvas");
  c.width = W * S;
  c.height = H * S;
  const g = c.getContext("2d")!;
  g.fillStyle = "#f4f4f1";
  g.fillRect(0, 0, c.width, c.height);
  for (const p of sheetArtwork()) {
    const x = (W / 2 + p.x) * S;
    if (p.t === "rect") {
      g.fillStyle = p.white ? "#f4f4f1" : "#1d1c1e";
      g.fillRect(x, (H / 2 - p.y - p.h) * S, p.w * S, p.h * S);
    } else {
      g.fillStyle = "#1d1c1e";
      g.font = `${p.bold ? 700 : 400} ${p.size * S}px Arial`;
      g.fillText(p.s, x, (H / 2 - p.y) * S);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.generateMipmaps = true;
  const geo = new THREE.PlaneGeometry(W * U, H * U, 42, 60);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) / U, y = pos.getY(i) / U;
    const wave = 0.22 * Math.sin(x / 41 + 1) * Math.cos(y / 57) + 0.25;
    const corner = Math.max(0, (Math.abs(x) + Math.abs(y) - 222) / 30);
    pos.setZ(i, (wave + corner * 0.35 + 0.1) * U);
  }
  geo.computeVertexNormals();
  const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: t, roughness: 0.82 }));
  const grp = new THREE.Group();
  grp.add(m);
  const tape = new THREE.MeshPhysicalMaterial({ color: "#e9d9a4", roughness: 0.55, transparent: true, opacity: 0.86 });
  for (const [x, y, r] of [[-97, 143, 42], [98, 141, -47], [-98, -142, -40], [97, -143, 50]]) {
    const q = new THREE.Mesh(new RoundedBoxGeometry(44 * U, 19 * U, 0.12 * U, 1, 0.05 * U), tape);
    q.position.set(x * U, y * U, 1.5 * U);
    q.rotation.z = (r * Math.PI) / 180;
    grp.add(q);
  }
  grp.rotation.z = (rotDeg * Math.PI) / 180;
  return grp;
}

const box = (w: number, h: number, d: number, r: number, m: THREE.Material, p: Vec3, seg = 4) => {
  const b = new THREE.Mesh(new RoundedBoxGeometry(w * U, h * U, d * U, seg, r * U), m);
  b.position.set(p[0] * U, p[1] * U, p[2] * U);
  return b;
};
const cyl = (r: number, l: number, m: THREE.Material, p: Vec3, axis: "x" | "y" | "z" = "y", r2 = r) => {
  const c = new THREE.Mesh(new THREE.CylinderGeometry(r2 * U, r * U, l * U, 160, 1), m);
  if (axis === "x") c.rotation.z = Math.PI / 2;
  if (axis === "z") c.rotation.x = Math.PI / 2;
  c.position.set(p[0] * U, p[1] * U, p[2] * U);
  return c;
};
const std = (color: string, roughness: number, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });

interface Shot { eye: Vec3; at: Vec3; up?: Vec3 }
interface Scene { env: string; envTurn: number; gain: number; exposure: number; build: (s: THREE.Scene) => Promise<void>; shots: Shot[]; truth: object }

const around = (at: Vec3, az: number, el: number, d: number, roll = 0): Shot => {
  const a = (az * Math.PI) / 180, e = (el * Math.PI) / 180;
  return { at, eye: [at[0] + d * Math.sin(a) * Math.cos(e), at[1] + d * Math.sin(e), at[2] + d * Math.cos(a) * Math.cos(e)], up: [Math.sin((roll * Math.PI) / 180), 1, 0] };
};

export const SCENES: Record<string, Scene> = {
  pole: {
    env: "hotel_rooftop_balcony", envTurn: 2.3, gain: 1.5, exposure: 1.0,
    truth: {
      pole: { axisX: 148, axisZ: 61, diameter: 42.4, tiltDeg: 0.5 },
      note: "Powder-coated steel handrail post on stand-offs in front of a rendered wall.",
    },
    async build(s) {
      const wall = new THREE.Mesh(new THREE.PlaneGeometry(2600 * U, 2600 * U), await surface("painted_plaster_wall", 1300, 2600, 2600, { normal: 1.1, tint: "#fff3e2", off: [0.13, 0.22] }));
      s.add(wall, paper());
      const sun = new THREE.DirectionalLight("#ffe3bd", 3.1);
      sun.position.set(-7, 9, 10);
      s.add(sun);
      const steel = new THREE.MeshPhysicalMaterial({ color: "#1d5148", roughness: 0.4, clearcoat: 0.35, clearcoatRoughness: 0.35 });
      const post = new THREE.Group();
      post.add(cyl(21.2, 2200, steel, [0, 0, 0]));
      post.position.set(148 * U, 0, 61 * U);
      post.rotation.z = (-0.5 * Math.PI) / 180;
      s.add(post);
      const zinc = std("#a9adab", 0.38, 0.9);
      for (const y of [-262, 268]) {
        s.add(cyl(8, 44, zinc, [148, y, 22], "z"), cyl(27, 5, zinc, [148, y, 2.5], "z"));
        s.add(cyl(23.4, 24, zinc, [148 + (y > 0 ? 2.3 : -2.3), y, 61]));
      }
      // conduit further along the wall, only there to look like a real place
      s.add(cyl(10, 2400, std("#c9cac5", 0.55), [-214, 0, 12]));
      for (const y of [-150, 190]) s.add(box(34, 16, 25, 3, std("#c9cac5", 0.5), [-214, y, 12]));
    },
    shots: [around([30, -4, 22], -27, 3, 640, 0.6), around([34, 0, 22], -4, -9, 660, -0.5), around([40, 2, 22], 21, 7, 650, 0.8), around([46, -6, 22], 35, -2, 690, -0.9)],
  },
  wall: {
    env: "lythwood_room", envTurn: 0.6, gain: 2.0, exposure: 1.0,
    truth: {
      holes: [{ x: 152, y: 41.6, diameter: 8.2 }, { x: 149.2, y: -50.8, diameter: 8.2 }],
      spacing: 92.442, switch: { min: [-236, 24], max: [-155, 105], depth: 11.5 },
      note: "Two old drill holes, not quite plumb, next to a light switch.",
    },
    async build(s) {
      const W = 2400;
      const holes: Vec3[] = [[152, 41.6, 4.1], [149.2, -50.8, 4.1]];
      // well-shaped triangles only: slivers between a hole and a far corner leak light
      const tri: number[] = [];
      const quad = (x0: number, y0: number, x1: number, y1: number) =>
        tri.push(x0, y0, x1, y0, x1, y1, x0, y0, x1, y1, x0, y1);
      const H = W / 2, X0 = 129, X1 = 173, half = 21;
      quad(-H, -H, X0, H);
      quad(X1, -H, H, H);
      let y0 = -H;
      for (const [x, y, r] of [...holes].reverse()) {
        quad(X0, y0, X1, y - half);
        y0 = y + half;
        const N = 128;
        const rim = (i: number, out: boolean): [number, number] => {
          const t = (i / N) * 2 * Math.PI, c = Math.cos(t), d = Math.sin(t);
          if (!out) return [x + r * c, y + r * d];
          const k = Math.min(c > 0 ? (X1 - x) / c : c < 0 ? (X0 - x) / c : 1e9, half / Math.abs(d || 1e-9));
          return [x + k * c, y + k * d];
        };
        for (let i = 0; i < N; i++) {
          const a = rim(i, false), b = rim(i, true), c = rim(i + 1, true), d = rim(i + 1, false);
          tri.push(...a, ...b, ...c, ...a, ...c, ...d);
          // square corners of the tile fall between two rim directions
          const cx = Math.abs(b[0] - c[0]) > 1e-6 && Math.abs(b[1] - c[1]) > 1e-6;
          if (cx) tri.push(...b, Math.abs(b[0] - X1) < 1e-6 || Math.abs(c[0] - X1) < 1e-6 ? X1 : X0, b[1] + c[1] > 2 * y ? y + half : y - half, ...c);
        }
      }
      quad(X0, y0, X1, H);
      const xyz = new Float32Array((tri.length / 2) * 3);
      for (let i = 0; i < tri.length / 2; i++) xyz.set([tri[i * 2] * U, tri[i * 2 + 1] * U, 0], i * 3);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(xyz, 3));
      geo.setAttribute("uv", new THREE.BufferAttribute(new Float32Array((tri.length / 2) * 2), 2));
      s.add(box(W, W, 20, 0, std("#3b3732", 1), [0, 0, -45]));
      const pos = geo.attributes.position, uv = geo.attributes.uv;
      for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / (W * U) + 0.5, pos.getY(i) / (W * U) + 0.5);
      geo.computeVertexNormals();
      const mat = await surface("beige_wall_001", 900, W, W, { normal: 0.9, tint: "#8fc4dc" });
      s.add(new THREE.Mesh(geo, mat), paper());
      for (const [x, y, r] of holes) {
        const tube = new THREE.Mesh(new THREE.CylinderGeometry(r * U, r * U, 30 * U, 96, 1, true), new THREE.MeshStandardMaterial({ color: "#4d4842", roughness: 0.95, side: THREE.DoubleSide }));
        tube.rotation.x = Math.PI / 2;
        tube.position.set(x * U, y * U, -15 * U);
        s.add(tube);
        s.add(cyl(4.4, 1, std("#141414", 1), [x, y, -31], "z"));
      }
      const white = new THREE.MeshPhysicalMaterial({ color: "#eceeed", roughness: 0.28, clearcoat: 0.2 });
      s.add(box(81, 81, 11.5, 3.2, white, [-195.5, 64.5, 5.75], 6), box(55, 55, 4, 1.6, white, [-195.5, 64.5, 12], 5));
      s.add(box(2400, 70, 14, 2, std("#e7e8e6", 0.45), [0, -420, 7]));
    },
    shots: [around([-22, 0, 0], -24, 6, 560, -0.8), around([-20, -4, 0], 3, -12, 545, 0.5), around([-28, 0, 0], 26, 4, 575, 0.9), around([-20, 4, 0], 8, 24, 580, -0.4)],
  },
  desk: {
    env: "lythwood_room", envTurn: 3.9, gain: 1.5, exposure: 1.0,
    truth: {
      top: { edgeY: -176, thickness: 27.4 },
      note: "Solid oak table top. The sheet lies flat on it, close to the front edge.",
    },
    async build(s) {
      const T = 27.4, W = 1500, D = 760, yF = -176;
      const top = await surface("oak_veneer_01", 1100, W, D, { normal: 0.7, off: [0.1, 0.3] });
      for (const t of [top.map!, top.normalMap!, top.roughnessMap!]) t.rotation = Math.PI / 2;
      // sharp-edged slab: the two front edges are the ground truth
      const side = await surface("oak_veneer_01", 1100, W, T, { normal: 0.7, off: [0.4, 0.12] });
      const slab = new THREE.Mesh(new THREE.BoxGeometry(W * U, D * U, T * U), [side, side, side, side, top, side]);
      slab.position.set(0, (yF + D / 2) * U, (-T / 2) * U);
      s.add(slab, paper());
      const leg = std("#202427", 0.5, 0.3);
      for (const x of [-560, 560]) s.add(box(50, 50, 700, 3, leg, [x, 60, -T - 350]));
      const floor = new THREE.Mesh(new THREE.PlaneGeometry(4200 * U, 4200 * U), await surface("concrete_floor_02", 1700, 4200, 4200, { tint: "#8f979c" }));
      floor.position.z = -735 * U;
      s.add(floor);
      // a mug and a pencil, out of the way
      const glaze = new THREE.MeshPhysicalMaterial({ color: "#a82412", roughness: 0.25, clearcoat: 0.8, clearcoatRoughness: 0.15 });
      const prof = [[0, 0], [36, 0], [39, 3], [40, 20], [40, 92], [38.6, 94], [37, 92], [36.5, 8], [0, 6]].map(([x, y]) => new THREE.Vector2(x * U, y * U));
      const mug = new THREE.Mesh(new THREE.LatheGeometry(prof, 128), glaze);
      mug.rotation.x = Math.PI / 2;
      mug.position.set(-205 * U, 60 * U, 0);
      const ear = new THREE.Mesh(new THREE.TorusGeometry(24 * U, 5 * U, 24, 64, Math.PI * 1.1), glaze);
      ear.rotation.set(Math.PI / 2, 0, 0);
      ear.rotateZ(Math.PI * 0.45);
      ear.position.set(-242 * U, 60 * U, 48 * U);
      s.add(mug, ear);
      const pencil = new THREE.Group();
      pencil.add(cyl(3.6, 150, std("#e0b02c", 0.4), [0, 0, 0]), cyl(3.6, 18, std("#d9b98a", 0.8), [0, 84, 0], "y", 0.8));
      pencil.position.set(168 * U, -20 * U, 3.7 * U);
      pencil.rotation.z = -0.35;
      s.add(pencil);
    },
    shots: [
      { eye: [-170, -560, 250], at: [0, -72, -14], up: [0, 0, 1] }, { eye: [50, -590, 130], at: [0, -96, -10], up: [0.01, 0, 1] },
      { eye: [270, -500, 290], at: [6, -66, -14], up: [0, 0, 1] }, { eye: [20, -460, 400], at: [0, -52, -10], up: [-0.01, 0, 1] },
    ],
  },
};

/** Everything about the small display in the "display" scene. Screen and button are given from its middle. */
const DISPLAY = {
  at: [186, -14] as [number, number], turnDeg: -7, w: 112.6, h: 84.2, t: 16.4, r: 7.5,
  screen: { x: -7.3, y: 1.6, w: 85.4, h: 64.2, r: 1.2 }, button: { x: 46.2, y: -24.5, d: 8.4 }, // in an opening 0.35 mm larger all round
};

const rounded = (w: number, h: number, r: number, x = 0, y = 0) => {
  const s = new THREE.Shape(), a = w / 2, b = h / 2;
  s.moveTo((x - a + r) * U, (y - b) * U);
  s.lineTo((x + a - r) * U, (y - b) * U);
  s.absarc((x + a - r) * U, (y - b + r) * U, r * U, -Math.PI / 2, 0, false);
  s.lineTo((x + a) * U, (y + b - r) * U);
  s.absarc((x + a - r) * U, (y + b - r) * U, r * U, 0, Math.PI / 2, false);
  s.lineTo((x - a + r) * U, (y + b) * U);
  s.absarc((x - a + r) * U, (y + b - r) * U, r * U, Math.PI / 2, Math.PI, false);
  s.lineTo((x - a) * U, (y - b + r) * U);
  s.absarc((x - a + r) * U, (y - b + r) * U, r * U, Math.PI, Math.PI * 1.5, false);
  return s;
};

/** What the little display happens to be showing. */
function face(w: number, h: number) {
  const S = 12, c = document.createElement("canvas");
  c.width = w * S;
  c.height = h * S;
  const g = c.getContext("2d")!, ink = "#d9e4da", X = (v: number) => v * S;
  g.fillStyle = "#0b0e0d";
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = ink;
  g.font = `700 ${X(21)}px Arial`;
  g.fillText("21.4°", X(6), X(28));
  g.font = `400 ${X(4.6)}px Arial`;
  g.fillText("Workshop", X(6.6), X(9));
  g.textAlign = "right";
  g.fillText("14:32", X(w - 6), X(9));
  g.textAlign = "left";
  g.fillText("48 % humidity", X(6.6), X(36));
  const v = [5, 6, 5.4, 7, 9, 12, 14, 13, 15.5, 17, 16, 14.4, 12, 11, 9.5, 8];
  v.forEach((k, i) => {
    g.globalAlpha = i === 9 ? 1 : 0.42;
    g.fillRect(X(6.6 + i * 4.6), X(h - 6 - k), X(3.2), X(k));
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

SCENES.display = {
  env: "lythwood_room", envTurn: 3.2, gain: 1.55, exposure: 1.0,
  truth: { display: DISPLAY, note: "A small display lying face up on the table, next to the sheet." },
  async build(s) {
    const D = DISPLAY, W = 1500, H = 900;
    const top = await surface("oak_veneer_01", 1100, W, H, { normal: 0.8, off: [0.32, 0.1], tint: "#b9a184" });
    const slab = new THREE.Mesh(new THREE.PlaneGeometry(W * U, H * U), top);
    s.add(slab, paper());
    const sun = new THREE.DirectionalLight("#ffe9cf", 1.9);
    sun.position.set(-8, 7, 12);
    s.add(sun);
    const body = new THREE.MeshPhysicalMaterial({ color: "#dfe0da", roughness: 0.52, clearcoat: 0.08 });
    const g = new THREE.Group(), bevel = 0.35;
    // the shell is a ring with the screen let into it, 0.7 mm down
    const shell = rounded(D.w - 2 * bevel, D.h - 2 * bevel, D.r - bevel);
    shell.holes.push(rounded(D.screen.w, D.screen.h, D.screen.r, D.screen.x, D.screen.y));
    const ring = new THREE.Path();
    ring.absarc(D.button.x * U, D.button.y * U, (D.button.d / 2 + 0.35) * U, 0, Math.PI * 2, true);
    shell.holes.push(ring);
    const ext = (sh: THREE.Shape, depth: number, m: THREE.Material, z: number, bev = 0) => {
      const geo = new THREE.ExtrudeGeometry(sh, { depth: (depth - 2 * bev) * U, curveSegments: 40, bevelEnabled: bev > 0, bevelThickness: bev * U, bevelSize: bev * U, bevelSegments: 4 });
      const b = new THREE.Mesh(geo, m);
      b.position.z = (z + bev) * U;
      return b;
    };
    g.add(ext(rounded(D.w - 1, D.h - 1, D.r - 0.5), D.t - 1, body, 0));
    // bevelled only on the outside: the openings keep their drawn size
    const skin = ext(shell, D.t, body, 0);
    g.add(skin);
    const edge = rounded(D.w, D.h, D.r);
    edge.holes.push(rounded(D.w - 2, D.h - 2, D.r - 1));
    g.add(ext(edge, D.t - bevel, body, 0));
    const glass = new THREE.MeshPhysicalMaterial({ map: face(D.screen.w, D.screen.h), roughness: 0.34, clearcoat: 0.25, clearcoatRoughness: 0.3, emissive: "#ffffff", emissiveMap: face(D.screen.w, D.screen.h), emissiveIntensity: 0.5 });
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(D.screen.w * U, D.screen.h * U), glass);
    scr.position.set(D.screen.x * U, D.screen.y * U, (D.t - 0.7) * U);
    g.add(scr);
    const red = new THREE.MeshPhysicalMaterial({ color: "#b3301b", roughness: 0.4, clearcoat: 0.3 });
    g.add(cyl(D.button.d / 2, 2, red, [D.button.x, D.button.y, D.t - 0.6], "z"));
    const wire = new THREE.CatmullRomCurve3([[30, D.h / 2 - 2, 7], [30, D.h / 2 + 24, 6], [24, D.h / 2 + 70, 3], [-8, D.h / 2 + 130, 2.4], [-20, D.h / 2 + 260, 2.4], [60, D.h / 2 + 420, 2.4]].map(([x, y, z]) => new THREE.Vector3(x * U, y * U, z * U)));
    const rubber = std("#1b1e1d", 0.6);
    g.add(new THREE.Mesh(new THREE.TubeGeometry(wire, 200, 1.9 * U, 20), rubber), box(12, 20, 7, 1.6, rubber, [30, D.h / 2 + 9, 7]));
    g.position.set(D.at[0] * U, D.at[1] * U, 0);
    g.rotation.z = (D.turnDeg * Math.PI) / 180;
    s.add(g);
    const pencil = new THREE.Group();
    pencil.add(cyl(3.6, 150, std("#2c6b57", 0.4), [0, 0, 0]), cyl(3.6, 18, std("#d9b98a", 0.8), [0, 84, 0], "y", 0.8), cyl(1, 5, std("#222", 0.6), [0, 91.5, 0], "y", 0.2));
    pencil.position.set(214 * U, -122 * U, 3.7 * U);
    pencil.rotation.z = 1.25;
    s.add(pencil);
  },
  shots: [around([72, -12, 4], -27, -27, 505, 0.7), around([70, -16, 4], 4, -36, 500, -0.5), around([74, -10, 4], 28, -20, 505, 0.9), around([70, -6, 4], 9, -5, 500, -0.6)],
};

function threeCamera(q: Pose): THREE.PerspectiveCamera {
  const cam = new THREE.PerspectiveCamera((2 * Math.atan(PIN.h / 2 / PIN.f) * 180) / Math.PI, PIN.w / PIN.h, 0.05, 200);
  const e = mulMtV(q.R, q.t), R = q.R;
  cam.matrixAutoUpdate = false;
  cam.matrix.set(
    R[0], -R[3], -R[6], -e[0] * U, R[1], -R[4], -R[7], -e[1] * U, R[2], -R[5], -R[8], -e[2] * U, 0, 0, 0, 1,
  );
  cam.matrix.decompose(cam.position, cam.quaternion, cam.scale);
  cam.matrixAutoUpdate = true;
  cam.updateMatrixWorld(true);
  return cam;
}

declare global {
  interface Window { renderShot: (scene: string, shot: number, samples: number) => Promise<{ jpeg: string; meta: object }>; shotCount: (s: string) => number }
}

let ready: { name: string; scene: THREE.Scene; renderer: THREE.WebGPURenderer; pt: any } | null = null;

window.shotCount = (s) => SCENES[s].shots.length;
window.renderShot = async (name, shot, samples) => {
  const def = SCENES[name];
  const pose = lookAt(def.shots[shot].eye, def.shots[shot].at, def.shots[shot].up);
  const cam = threeCamera(pose);
  if (!ready || ready.name !== name) {
    ready?.renderer.dispose();
    const renderer = new THREE.WebGPURenderer({ antialias: false });
    renderer.setPixelRatio(1);
    renderer.setSize(PIN.w, PIN.h);
    await renderer.init();
    renderer.toneMapping = THREE.AgXToneMapping;
    renderer.toneMappingExposure = def.exposure * 1.35;
    document.body.replaceChildren(renderer.domElement);
    const scene = new THREE.Scene();
    const env = await new HDRLoader().loadAsync(`/ph/${def.env}.hdr`);
    env.mapping = THREE.EquirectangularReflectionMapping;
    scene.environment = scene.background = env;
    scene.environmentIntensity = scene.backgroundIntensity = def.gain;
    scene.environmentRotation.set(name === "desk" || name === "display" ? Math.PI / 2 : 0, def.envTurn, 0);
    scene.backgroundRotation.copy(scene.environmentRotation);
    await def.build(scene);
    scene.updateMatrixWorld(true);
    const pt = new WebGPUPathTracer(renderer);
    pt.maxBounces = 5;
    pt.filterGlossyFactor = 0.4;
    pt.frameBudget = 6_000_000;
    pt.setScene(scene, cam);
    ready = { name, scene, renderer, pt };
  } else {
    ready.pt.setCamera(cam);
  }
  const { pt, renderer } = ready;
  pt.maxSamples = samples;
  pt.reset();
  while (!pt.complete) {
    pt.renderSample();
    await new Promise((r) => requestAnimationFrame(r));
  }
  // ---- turn the perfect pinhole render into something a phone would hand over
  const c = document.createElement("canvas");
  c.width = PIN.w;
  c.height = PIN.h;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  pt.renderSample();
  g.drawImage(renderer.domElement, 0, 0);
  const src = g.getImageData(0, 0, PIN.w, PIN.h).data;
  const o = document.createElement("canvas");
  o.width = OUT.w;
  o.height = OUT.h;
  const og = o.getContext("2d")!;
  const im = og.createImageData(OUT.w, OUT.h);
  let seed = 7 + shot * 101;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const gauss = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(6.28318 * rnd());
  const cu = (a: number, b: number, d: number, e: number, t: number) =>
    b + 0.5 * t * (d - a + t * (2 * a - 5 * b + 4 * d - e + t * (3 * (b - d) + e - a)));
  for (let y = 0; y < OUT.h; y++)
    for (let x = 0; x < OUT.w; x++) {
      const [nx, ny] = normalise(K, [x, y]);
      const u = PIN.w / 2 - 0.5 + PIN.f * nx, v = PIN.h / 2 - 0.5 + PIN.f * ny;
      const ui = Math.floor(u), vi = Math.floor(v), fu = u - ui, fv = v - vi;
      const r2 = nx * nx + ny * ny;
      const vig = 1 / (1 + 0.16 * r2) ** 2;
      const lum = gauss() * 1.5;
      for (let ch = 0; ch < 3; ch++) {
        const P = (i: number, j: number) => src[(Math.max(0, Math.min(PIN.h - 1, vi + j)) * PIN.w + Math.max(0, Math.min(PIN.w - 1, ui + i))) * 4 + ch];
        const row = (j: number) => cu(P(-1, j), P(0, j), P(1, j), P(2, j), fu);
        const v0 = Math.max(0, Math.min(1, (cu(row(-1), row(0), row(1), row(2), fv) * vig) / 255));
        // the gentle contrast curve every phone applies
        const val = 255 * (v0 * 0.72 + 0.28 * v0 * v0 * (3 - 2 * v0) + 0.1 * v0 * (1 - v0) * (2 * v0 - 0.7));
        im.data[(y * OUT.w + x) * 4 + ch] = val + lum * (0.6 + Math.sqrt(val / 255) * 0.7) + gauss() * 0.7;
      }
      im.data[(y * OUT.w + x) * 4 + 3] = 255;
    }
  og.putImageData(im, 0, 0);
  return { jpeg: o.toDataURL("image/jpeg", 0.86), meta: { pose, K, w: OUT.w, h: OUT.h, f35: 26, truth: def.truth } };
};
