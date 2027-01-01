/**
 * The stage: one three.js scene that is both the photo and the 3D view.
 * In a photo, the virtual camera sits exactly where the phone was, so parts
 * land on the picture in true perspective. Leaving it, the camera pulls back
 * and the photo shrinks into a card hanging where it was taken.
 */
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { centre, distort, normalise, type Intrinsics, type Pose } from "../core/camera";
import { add, cross, dot, norm, scale, sub, unit, type Vec2, type Vec3 } from "../core/linalg";
import { outline, worldOf, type Face } from "../core/face";
import type { Feature, Geometry, Project } from "../core/model";
import { geometryOf, intrinsicsOf, poseOf, type Solution } from "../core/solve";
import { sheetArtwork } from "../core/target";
import type { Frame } from "../cad/spec";
import type { Shape } from "./worker";

export const HUES = ["#e8472b", "#2f62ea", "#00a39a", "#8b4bd9", "#f08300", "#69a800"];
const THREAD = "#ef1a86";

interface Lens {
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  /** tangents of the view frustum */
  l: number; r: number; t: number; b: number;
}
interface Shot {
  id: string;
  w: number;
  h: number;
  K: Intrinsics;
  pose: Pose | null;
  tex: THREE.Texture;
  quad: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  proxy: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  rim: THREE.LineSegments;
}

/** light from above, slightly to one side */
const SUN = { table: [-380, 420, 1000], wall: [260, 980, 620] };
const FAR = 9000, CARD = 90;
const v3 = (v: Vec3) => new THREE.Vector3(...v);
const pen = document.createElement("canvas").getContext("2d")!;
const widths = new Map<string, number>();
const textWidth = (t: string) => {
  let w = widths.get(t);
  if (w === undefined) {
    pen.font = '650 14px "Schibsted Grotesk Variable", Arial, sans-serif';
    w = pen.measureText(t).width;
    if (document.fonts.check(pen.font)) widths.set(t, w);
  }
  return w;
};
const ease = (t: number) => (t < 0.5 ? 8 * t ** 4 : 1 - (-2 * t + 2) ** 4 / 2);

const LENS_GLSL = /* glsl */ `
  uniform sampler2D map; uniform vec2 size; uniform float f, k1, k2, opacity; uniform vec2 c;
  vec4 look(vec2 n) {
    float r2 = dot(n, n);
    vec2 p = c + f * n * (1.0 + r2 * (k1 + r2 * k2));
    vec2 uv = (p + 0.5) / size;
    if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) discard;
    return texture2D(map, vec2(uv.x, 1.0 - uv.y));
  }`;

function photoMaterial(tex: THREE.Texture, w: number, h: number, planar: boolean) {
  return new THREE.ShaderMaterial({
    // custom blending keeps a faded photo in the opaque pass, so that parts are drawn on top of it
    transparent: !planar, depthTest: !planar, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    uniforms: {
      map: { value: tex }, size: { value: new THREE.Vector2(w, h) }, c: { value: new THREE.Vector2() },
      f: { value: 1 }, k1: { value: 0 }, k2: { value: 0 }, opacity: { value: 1 }, view: { value: new THREE.Matrix4() },
    },
    vertexShader: planar
      ? `uniform mat4 view; varying vec3 q; void main() { vec4 w = modelMatrix * vec4(position, 1.0); q = (view * w).xyz; gl_Position = projectionMatrix * viewMatrix * w; }`
      : `varying vec2 n; void main() { n = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position.x, position.y, 1.0, 1.0); }`,
    fragmentShader: `${LENS_GLSL} ${planar ? "varying vec3 q;" : "varying vec2 n;"}
      void main() { ${planar ? "if (q.z < 1.0) discard; vec2 n = q.xy / q.z;" : ""} gl_FragColor = vec4(look(n).rgb, opacity);
      #include <colorspace_fragment>
      }`,
  });
}

export interface StageEvents {
  stroke: (photo: string, a: Vec2, b: Vec2, reach: number) => void;
  tap: (photo: string, p: Vec2, reach: number) => void;
  pick: (feature: string | null, key: string | null) => void;
  slide: (o: { along: number; up: number; done: boolean }) => void;
  moved: () => void;
}

export class Stage {
  private gl: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private cam = new THREE.PerspectiveCamera(40, 1, 4, 30000);
  private orbit: OrbitControls;
  private shots = new Map<string, Shot>();
  private solids = new THREE.Group();
  private clay = new THREE.Group();
  private part = new THREE.Group();
  private alien = new THREE.Group();
  private room = new THREE.Group();
  private ghostRig = new THREE.Group();
  private sun = new THREE.DirectionalLight("#fff1dc", 2.3);
  private lens: Lens = { pos: new THREE.Vector3(0, 0, 900), quat: new THREE.Quaternion(), l: -0.4, r: 0.4, t: 0.3, b: -0.3 };
  private flight: { from: Lens; to: Lens; t0: number; ms: number; a: string | null; b: string | null } | null = null;
  private crop = { x: 0, y: 0, s: 1 };
  private need = true;
  private W = 1;
  private H = 1;
  private pr: Project | null = null;
  private sol: Solution | null = null;
  private geo: { f: Feature; g: Geometry }[] = [];
  private frame: Frame | null = null;
  private slideBy: { kind: "line"; p: Vec3; d: Vec3; span: [number, number]; flip: number } | { kind: "plane" } | null = null;
  private pointers = new Map<number, Vec2>();
  private drag: { mode: "pan" | "stroke" | "part" | "pinch"; a: Vec2; at: Vec2; start: Vec2; moved: boolean; base?: number; base2?: number; gap?: number; mid?: Vec2 } | null = null;
  private up: Vec3 = [0, 1, 0];
  private still = matchMedia("(prefers-reduced-motion: reduce)");
  current: string | null = null;
  drawing = false;
  /** what a drag stands for with the current tool */
  shape: "line" | "ring" | "box" | "tap" = "line";
  selected: string | null = null;
  pending: Vec2[] | null = null;
  magnify = 1;
  along = 0;
  upAt = 0;
  /** which size of the selected feature is in focus */
  key: string | null = null;
  labels: { id: string; key: string; text: string; pm: string }[] = [];
  private fronts = new Map<string, HTMLCanvasElement>();
  /** hides what would lie inside the wall or the table while a photo is shown */
  private ground = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), new THREE.MeshBasicMaterial({ colorWrite: false }));
  private sunk = 0;
  private apart = 0;
  dims: { id: string; a: string; b: string }[] = [];

  constructor(private host: HTMLElement, private svg: SVGSVGElement, private loupe: HTMLCanvasElement, private on: StageEvents) {
    this.gl = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    this.gl.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = THREE.PCFShadowMap;
    this.gl.toneMapping = THREE.NeutralToneMapping;
    this.gl.toneMappingExposure = 1.05;
    host.prepend(this.gl.domElement);
    const pm = new THREE.PMREMGenerator(this.gl);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.42;
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.radius = 5;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.6;
    Object.assign(this.sun.shadow.camera, { left: -420, right: 420, top: 420, bottom: -420, near: 10, far: 2600 });
    this.scene.add(this.sun, this.sun.target, this.solids, this.clay, this.part, this.alien, this.room, this.ghostRig);
    this.ground.renderOrder = -6;
    this.ground.visible = false;
    this.scene.add(this.ground);
    this.buildRoom();
    this.orbit = this.makeOrbit();
    const c = this.gl.domElement;
    c.style.touchAction = "none";
    c.addEventListener("pointerdown", this.down);
    c.addEventListener("pointermove", this.move);
    c.addEventListener("pointerup", this.upEvt);
    c.addEventListener("pointercancel", this.upEvt);
    c.addEventListener("wheel", this.wheel, { passive: false });
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
    this.gl.setAnimationLoop(this.tick);
  }

  touch() {
    this.need = true;
  }

  /** OrbitControls reads the up axis once, when it is made. */
  private makeOrbit() {
    const o = new OrbitControls(this.cam, this.gl.domElement);
    o.enableDamping = true;
    o.dampingFactor = 0.09;
    o.enabled = false;
    o.minDistance = 90;
    o.maxDistance = 3200;
    o.addEventListener("change", () => this.touch());
    return o;
  }

  // ---- static scenery ------------------------------------------------------

  private buildRoom() {
    // a cutting mat stands in for the wall or table once the photo is gone
    const W = 720, H = 560, S = 3;
    const c = document.createElement("canvas");
    c.width = W * S;
    c.height = H * S;
    const g = c.getContext("2d")!;
    g.scale(S, S);
    g.fillStyle = "#12544b";
    g.fillRect(0, 0, W, H);
    for (let i = 0; i <= W / 10; i++) {
      g.fillStyle = i % 5 === 0 ? "#3f8579" : "#216459";
      g.fillRect(i * 10 - 0.2, 20, i % 5 === 0 ? 0.55 : 0.3, H - 40);
    }
    for (let i = 2; i <= (H - 20) / 10; i++) {
      g.fillStyle = i % 5 === 1 ? "#3f8579" : "#216459";
      g.fillRect(20, i * 10 - 0.2, W - 40, i % 5 === 1 ? 0.55 : 0.3);
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    const shape = new THREE.Shape();
    const R = 16, w = W / 2, h = H / 2;
    shape.moveTo(-w + R, -h).lineTo(w - R, -h).quadraticCurveTo(w, -h, w, -h + R).lineTo(w, h - R).quadraticCurveTo(w, h, w - R, h)
      .lineTo(-w + R, h).quadraticCurveTo(-w, h, -w, h - R).lineTo(-w, -h + R).quadraticCurveTo(-w, -h, -w + R, -h);
    const geo = new THREE.ShapeGeometry(shape, 8);
    const p = geo.attributes.position, uv = geo.attributes.uv;
    for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / W + 0.5, p.getY(i) / H + 0.5);
    const mat = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: t, roughness: 0.88, side: THREE.DoubleSide, transparent: true }));
    mat.position.z = -0.6;
    mat.receiveShadow = true;
    mat.name = "mat";
    const sc = document.createElement("canvas");
    const s = 8;
    sc.width = 210 * s;
    sc.height = 297 * s;
    const q = sc.getContext("2d")!;
    q.fillStyle = "#fff";
    q.fillRect(0, 0, sc.width, sc.height);
    for (const a of sheetArtwork()) {
      q.fillStyle = a.t === "rect" && a.white ? "#fff" : "#151c1a";
      if (a.t === "rect") q.fillRect((105 + a.x) * s, (148.5 - a.y - a.h) * s, a.w * s, a.h * s);
      else {
        q.font = `${a.bold ? 700 : 400} ${a.size * s}px Arial, Helvetica, sans-serif`;
        q.fillText(a.s, (105 + a.x) * s, (148.5 - a.y) * s);
      }
    }
    const st = new THREE.CanvasTexture(sc);
    st.colorSpace = THREE.SRGBColorSpace;
    st.anisotropy = 8;
    const sheet = new THREE.Mesh(new THREE.PlaneGeometry(210, 297), new THREE.MeshStandardMaterial({ map: st, roughness: 0.9, side: THREE.DoubleSide, transparent: true }));
    sheet.receiveShadow = true;
    sheet.name = "sheet";
    const shade = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), new THREE.ShadowMaterial({ opacity: 0.38, color: "#0a1512" }));
    shade.position.z = 0.1;
    shade.receiveShadow = true;
    shade.name = "shade";
    this.room.add(mat, sheet, shade);
  }

  // ---- data in -------------------------------------------------------------

  setPhotos(pr: Project, s: Solution | null, bitmaps: Map<string, ImageBitmap>) {
    this.pr = pr;
    this.sol = s;
    for (const [id, x] of this.shots)
      if (!pr.photos.some((p) => p.id === id)) {
        this.scene.remove(x.quad, x.proxy, x.rim);
        x.tex.dispose();
        this.shots.delete(id);
      }
    for (const ph of pr.photos) {
      const bmp = bitmaps.get(ph.id);
      if (!bmp) continue;
      let x = this.shots.get(ph.id);
      const W = Math.max(ph.w, ph.h);
      const K: Intrinsics = s ? intrinsicsOf(s.params) : { f: (ph.f35 ?? 28) / 36 * W, cx: ph.w / 2, cy: ph.h / 2, k1: 0, k2: 0 };
      if (!x) {
        // upload through a canvas: ImageBitmap textures ignore flipY
        const c = document.createElement("canvas");
        c.width = bmp.width;
        c.height = bmp.height;
        c.getContext("2d")!.drawImage(bmp, 0, 0);
        const tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.generateMipmaps = true;
        tex.anisotropy = 8;
        const quad = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), photoMaterial(tex, ph.w, ph.h, false));
        const proxy = new THREE.Mesh(new THREE.PlaneGeometry(24000, 24000, 60, 60), photoMaterial(tex, ph.w, ph.h, true));
        quad.frustumCulled = proxy.frustumCulled = false;
        proxy.renderOrder = -19;
        proxy.visible = false;
        const rim = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.55 }));
        rim.frustumCulled = false;
        x = { id: ph.id, w: ph.w, h: ph.h, K, pose: null, tex, quad, proxy, rim };
        this.shots.set(ph.id, x);
        this.scene.add(quad, proxy, rim);
      }
      x.K = K;
      x.pose = s ? poseOf(s, ph.id) : null;
      const [l, t] = normalise(K, [-0.5, -0.5]), [r, b] = normalise(K, [ph.w - 0.5, ph.h - 0.5]);
      const pos = x.quad.geometry.attributes.position, m = 1.03;
      [[l, t], [r, t], [l, b], [r, b]].forEach(([a, c], i) => pos.setXYZ(i, a * m, c * m, 0));
      pos.needsUpdate = true;
      const q = 1;
      x.rim.geometry.setAttribute("position", new THREE.Float32BufferAttribute([
        [0, 0, 0], [l, t, q], [0, 0, 0], [r, t, q], [0, 0, 0], [l, b, q], [0, 0, 0], [r, b, q],
        [l, t, q], [r, t, q], [r, t, q], [r, b, q], [r, b, q], [l, b, q], [l, b, q], [l, t, q],
      ].flat(), 3));
      for (const u of [x.quad.material.uniforms, x.proxy.material.uniforms]) {
        u.f.value = K.f;
        u.k1.value = K.k1;
        u.k2.value = K.k2;
        u.c.value.set(K.cx, K.cy);
      }
      const M = this.camToWorld(x);
      x.proxy.material.uniforms.view.value.copy(M).invert();
      x.rim.matrixAutoUpdate = x.quad.matrixAutoUpdate = false;
    }
    if (s) {
      // is the sheet on a table or on a wall? the phone was held the right way up
      let u: Vec3 = [0, 0, 0];
      for (const c of s.cams) {
        const R = poseOf(s, c.id)!.R;
        u = add(u, [-R[3], -R[4], -R[5]]);
      }
      // people stand over a table and lean in, and face a wall head on
      this.up = u[2] > 0.35 * norm(u) ? [0, 0, 1] : [0, 1, 0];
    }
    if (this.cam.up.toArray().join() !== this.up.join()) {
      const on = this.orbit.enabled, at = this.orbit.target.clone();
      this.orbit.dispose();
      this.cam.up.set(...this.up);
      this.orbit = this.makeOrbit();
      this.orbit.target.copy(at);
      this.orbit.enabled = on;
      this.gl.domElement.style.touchAction = "none";
    }
    const L = this.up[2] ? SUN.table : SUN.wall;
    this.sun.position.set(L[0], L[1], L[2]);
    this.setFeatures();
    this.touch();
  }

  private camToWorld(x: Shot): THREE.Matrix4 {
    const q = x.pose ?? { R: [1, 0, 0, 0, -1, 0, 0, 0, -1], t: [0, 0, 700] as Vec3 };
    const e = centre(q), R = q.R;
    return new THREE.Matrix4().set(R[0], R[3], R[6], e[0], R[1], R[4], R[7], e[1], R[2], R[5], R[8], e[2], 0, 0, 0, 1);
  }

  private setFeatures() {
    for (const g of [this.solids, this.clay]) {
      g.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
      g.clear();
    }
    this.geo = [];
    this.room.getObjectByName("mat")?.position.set(0, 0, -0.6);
    const s = this.sol, pr = this.pr;
    if (!s || !pr) return;
    for (const f of pr.features) {
      const g = geometryOf(s, f);
      if (g) this.geo.push({ f, g });
    }
    const hide = new THREE.MeshBasicMaterial({ colorWrite: false });
    const body = new THREE.MeshStandardMaterial({ color: "#dfe7e3", roughness: 0.62 });
    const put = (geo: THREE.BufferGeometry, m: THREE.Matrix4) => {
      const a = new THREE.Mesh(geo, hide), b = new THREE.Mesh(geo, body);
      for (const o of [a, b]) {
        o.matrixAutoUpdate = false;
        o.matrix.copy(m);
      }
      a.renderOrder = -5;
      b.castShadow = b.receiveShadow = true;
      this.solids.add(a);
      this.clay.add(b);
    };
    const basis = (x: Vec3, y: Vec3, z: Vec3, o: Vec3) => new THREE.Matrix4().set(x[0], y[0], z[0], o[0], x[1], y[1], z[1], o[1], x[2], y[2], z[2], o[2], 0, 0, 0, 1);
    for (const { f, g } of this.geo) {
      if (g.kind === "pole") {
        const u = unit(cross(g.d, Math.abs(g.d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));
        const L = Math.max(420, (g.span[1] - g.span[0]) * 1.5);
        put(new THREE.CylinderGeometry(g.r, g.r, L, 96), basis(u, g.d, cross(u, g.d), g.p));
      } else if (g.kind === "block") {
        const d = sub(g.max, g.min);
        put(new THREE.BoxGeometry(...d), new THREE.Matrix4().makeTranslation(...scale(add(g.min, g.max), 0.5)));
      } else if (g.kind === "face") {
        if (f.on) continue;
        const shape = new THREE.Shape(outline(g, 10).map((p) => new THREE.Vector2(...p)).reverse());
        const at = new THREE.Matrix4().makeRotationZ(g.a).setPosition(...g.p);
        if (!f.flush) {
          const t = Math.max(0.5, g.p[2]);
          put(new THREE.ExtrudeGeometry(shape, { depth: t, bevelEnabled: false, curveSegments: 1 }).translate(0, 0, -t), at);
        }
        const pic = this.fronts.get(f.id), geo = new THREE.ShapeGeometry(shape, 1);
        if (!pic && !f.flush) continue;
        const pos = geo.attributes.position, uv = geo.attributes.uv;
        for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / g.w + 0.5, pos.getY(i) / g.h + 0.5);
        let map: THREE.Texture | null = null;
        if (pic) {
          map = new THREE.CanvasTexture(pic);
          map.colorSpace = THREE.SRGBColorSpace;
          map.anisotropy = 8;
        }
        const face = new THREE.Mesh(geo, map ? new THREE.MeshBasicMaterial({ map }) : new THREE.MeshBasicMaterial({ color: "#07211d" }));
        face.matrixAutoUpdate = false;
        face.matrix.copy(at).multiply(new THREE.Matrix4().makeTranslation(0, 0, f.flush ? 0.6 : 0.05));
        this.clay.add(face);
      } else if (g.kind === "hole") {
        if (f.on) continue;
        const disc = new THREE.Mesh(new THREE.CircleGeometry(g.r, 48), new THREE.MeshBasicMaterial({ color: "#07211d" }));
        disc.position.set(g.p[0], g.p[1], 0.6);
        this.clay.add(disc);
      }
    }
    // two parallel edges bound a slab: give it a body so that parts can hide behind it
    const es = this.geo.filter((q) => q.g.kind === "edge").map((q) => q.g as Extract<Geometry, { kind: "edge" }>);
    for (let i = 0; i + 1 < es.length; i += 2) {
      const [a, b] = es, sep0 = sub(b.p, a.p), sep = sub(sep0, scale(a.d, dot(sep0, a.d)));
      const t = norm(sep);
      if (Math.abs(dot(a.d, b.d)) < 0.97 || t > 90 || t < 2) continue;
      const y = unit(sep);
      let z = cross(a.d, y);
      const inward = scale(a.p, -1);
      if (dot(inward, z) < 0) z = scale(z, -1);
      const D = 420, x = cross(y, z);
      // slide the cutting mat back until it ends just inside the edge
      const mat = this.room.getObjectByName("mat")!, side = Math.abs(z[0]) > Math.abs(z[1]) ? 360 : 280;
      mat.position.addVectors(mat.position, v3(scale([z[0], z[1], 0], Math.max(0, side + 5 - dot(inward, z)))));
      put(new THREE.BoxGeometry(1600, t, D), basis(x, y, z, add(add(a.p, scale(sep, 0.5)), scale(z, D / 2))));
    }
  }

  /** Straightened pictures of the things, to lay on their solids in 3D. */
  setFronts(m: Map<string, HTMLCanvasElement>) {
    this.fronts = m;
    this.setFeatures();
    this.touch();
  }

  /** `kit`: a ready-made part. `flat`: the sheet's surface carries on below it, and hides what is under. */
  setPart(shapes: Shape[] | null, kit = false, flat = kit) {
    this.sunk = 0;
    this.kit = kit && !!shapes;
    this.ground.visible = kit && flat;
    if (kit && shapes && this.frame?.z[2] === 1) {
      const low = Math.min(...shapes.map((s) => {
        let m = Infinity;
        for (let i = 0; i < s.pos.length; i += 3) m = Math.min(m, s.toMount[2] * s.pos[i] + s.toMount[6] * s.pos[i + 1] + s.toMount[10] * s.pos[i + 2] + s.toMount[14]);
        return m;
      }));
      this.sunk = Math.max(0, -low - this.frame.o[2]);
    }

    this.part.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    this.part.clear();
    shapes?.forEach((s, i) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(s.pos, 3));
      g.setAttribute("normal", new THREE.BufferAttribute(s.nor, 3));
      const m = new THREE.Mesh(g, new THREE.MeshPhysicalMaterial({ color: i ? "#f2a900" : "#ffb70a", roughness: 0.48, clearcoat: 0.12, clearcoatRoughness: 0.5 }));
      m.castShadow = m.receiveShadow = true;
      m.matrixAutoUpdate = false;
      m.matrix.fromArray(s.toMount);
      m.userData.home = m.matrix.clone();
      this.part.add(m);
    });
    this.touch();
  }

  /** Pull the pieces of a part away from each other, along the way they go together. */
  setApart(mm: number) {
    this.apart = mm;
    this.touch();
  }
  /** In 3D a part that wraps a thing is lifted onto the mat, and can be taken apart. */
  private lift(open: number) {
    const up = open > 0.35 ? this.sunk + (this.apart ? this.apart : 0) : 0;
    for (const g of [this.clay, this.part]) g.position.z = 0;
    this.clay.position.z = up;
    this.partLift = up;
    this.part.children.forEach((m) => {
      const home = m.userData.home as THREE.Matrix4, n = this.part.children.length, i = this.part.children.indexOf(m);
      m.matrix.copy(home);
      if (n > 1 && this.apart && open > 0.35) m.matrix.premultiply(new THREE.Matrix4().makeTranslation(0, 0, i ? -this.apart * 0.7 : this.apart * 0.7));
      m.matrixWorldNeedsUpdate = true;
    });
    if (this.frame && !this.landing) {
      this.part.matrix.setPosition(this.frame.o[0], this.frame.o[1], this.frame.o[2] + up);
      this.part.matrixWorldNeedsUpdate = true;
    }
  }
  private partLift = 0;
  /** a ready-made part is shown: it gets the picture to itself */
  private kit = false;
  get alone() {
    return this.kit;
  }

  setAlien(a: { pos: Float32Array; nor: Float32Array; at?: number[] | null } | null) {
    this.alien.clear();
    if (a) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(a.pos, 3));
      g.setAttribute("normal", new THREE.BufferAttribute(a.nor, 3));
      const m = new THREE.Mesh(g, new THREE.MeshPhysicalMaterial({ color: "#7fb4ff", roughness: 0.45 }));
      m.castShadow = m.receiveShadow = true;
      if (a.at) m.applyMatrix4(new THREE.Matrix4().fromArray(a.at));
      this.alien.add(m);
    }
    this.part.visible = !a;
    this.touch();
  }

  setFrame(f: Frame | null, slide: typeof this.slideBy) {
    this.frame = f;
    this.slideBy = slide;
    if (f) {
      this.part.matrixAutoUpdate = false;
      this.part.matrix.set(f.x[0], f.y[0], f.z[0], f.o[0], f.x[1], f.y[1], f.z[1], f.o[1], f.x[2], f.y[2], f.z[2], f.o[2], 0, 0, 0, 1);
      this.part.updateMatrixWorld(true);
      this.sun.target.position.set(...f.o);
      const d = this.up[2] ? SUN.table : SUN.wall;
      this.sun.position.set(f.o[0] + d[0], f.o[1] + d[1], f.o[2] + d[2]);
    }
    this.touch();
  }

  setGhost(p: Pose | null) {
    this.ghostRig.clear();
    this.ghostRig.userData.coach = undefined;
    this.ghostRig.userData.next = p ? v3(centre(p)) : undefined;
    const s0 = [...this.shots.values()][0];
    if (p && s0) {
      const x = { ...s0, pose: p } as Shot;
      const m = new THREE.LineSegments(s0.rim.geometry.clone(), new THREE.LineDashedMaterial({ color: THREAD, dashSize: 0.07, gapSize: 0.045 }));
      m.computeLineDistances();
      m.matrixAutoUpdate = false;
      m.matrix.copy(this.camToWorld(x)).scale(new THREE.Vector3(CARD * 1.25, CARD * 1.25, CARD * 1.25));
      const e = centre(p);
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([v3(e), this.focus()]), new THREE.LineDashedMaterial({ color: THREAD, dashSize: 9, gapSize: 7 }));
      line.computeLineDistances();
      this.ghostRig.add(m, line);
    }
    this.touch();
  }

  /** Empty project: show a stand-in pole and where to stand with the phone. */
  coach(on: boolean) {
    this.ghostRig.clear();
    this.ghostRig.userData.coach = undefined;
    if (!on) return;
    const eyes: THREE.Vector3[] = [];
    this.cam.up.set(0, 1, 0);
    this.sun.position.set(SUN.wall[0], SUN.wall[1], SUN.wall[2]);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(21, 21, 460, 96), new THREE.MeshStandardMaterial({ color: "#dfe7e3", roughness: 0.62 }));
    pole.position.set(150, 0, 55);
    pole.castShadow = pole.receiveShadow = true;
    this.ghostRig.add(pole);
    for (const [az, el] of [[-32, 4], [-8, -14], [16, 8], [40, -4]]) {
      const a = (az * Math.PI) / 180, e = (el * Math.PI) / 180;
      const g = new THREE.Group();
      g.position.set(50 + 560 * Math.sin(a) * Math.cos(e), 560 * Math.sin(e), 560 * Math.cos(a) * Math.cos(e));
      g.lookAt(50, 0, 0);
      eyes.push(g.position.clone());
      const phone = new THREE.Mesh(new THREE.BoxGeometry(74, 150, 8), new THREE.MeshStandardMaterial({ color: "#1d2b28", roughness: 0.35 }));
      const glass = new THREE.Mesh(new THREE.BoxGeometry(68, 143, 1), new THREE.MeshStandardMaterial({ color: "#cfe3dc", roughness: 0.2 }));
      glass.position.z = -4.5;
      const [w, h, d] = [110, 82, 170];
      const c = [[-w, h], [w, h], [w, -h], [-w, -h]];
      const ray = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(
        c.flatMap(([x, y], i) => [0, 0, 5, x, y, d, x, y, d, c[(i + 1) % 4][0], c[(i + 1) % 4][1], d]), 3)),
        new THREE.LineBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.8 }));
      g.add(phone, glass, ray);
      this.ghostRig.add(g);
    }
    this.ghostRig.userData.coach = eyes;
    this.touch();
  }

  // ---- cameras -------------------------------------------------------------

  private focus(): THREE.Vector3 {
    if (this.frame) return v3(this.frame.o).multiplyScalar(0.72);
    const g = this.geo[0]?.g;
    return g ? v3(g.kind === "block" ? g.min : g.p).multiplyScalar(0.5) : new THREE.Vector3();
  }

  private photoLens(x: Shot): Lens {
    const M = this.camToWorld(x);
    const pos = new THREE.Vector3(), quat = new THREE.Quaternion(), sc = new THREE.Vector3();
    // OpenCV axes (y down, z forward) to three.js axes (y up, z back)
    M.multiply(new THREE.Matrix4().makeScale(1, -1, -1)).decompose(pos, quat, sc);
    const { f, cx, cy } = x.K, a = this.W / this.H;
    const cover = Math.min(x.w, x.h * a), w = cover / this.crop.s, h = w / a;
    const X = this.crop.x, Y = this.crop.y;
    return { pos, quat, l: (X - w / 2 - cx) / f, r: (X + w / 2 - cx) / f, t: -(Y - h / 2 - cy) / f, b: -(Y + h / 2 - cy) / f };
  }

  private orbitLens(): Lens {
    const t = Math.tan((this.cam.fov * Math.PI) / 360), a = this.W / this.H;
    return { pos: this.cam.position.clone(), quat: this.cam.quaternion.clone(), l: -t * a, r: t * a, t, b: -t };
  }

  private clampCrop(x: Shot) {
    const a = this.W / this.H;
    const min = Math.min(x.w, x.h * a) / Math.max(x.w, x.h * a);
    this.crop.s = Math.max(min, Math.min(24, this.crop.s));
    const w = Math.min(x.w, x.h * a) / this.crop.s, h = w / a;
    const c = (v: number, half: number, full: number) => (half * 2 >= full ? full / 2 : Math.max(half, Math.min(full - half, v)));
    this.crop.x = c(this.crop.x, w / 2, x.w);
    this.crop.y = c(this.crop.y, h / 2, x.h);
  }

  /** Frame the sheet and whatever is being worked on. */
  private frameCrop(x: Shot) {
    this.crop = { x: x.w / 2, y: x.h / 2, s: 1 };
    if (x.pose) {
      const P = [new THREE.Vector3(), this.focus().multiplyScalar(1 / 0.72)];
      const pts = P.map((p) => this.pixel(x, [p.x, p.y, p.z]));
      const tall = this.H > this.W;
      this.crop.x = pts[0][0] * 0.3 + pts[1][0] * 0.7;
      this.crop.y = tall ? x.h / 2 : pts[0][1] * 0.3 + pts[1][1] * 0.7;
      this.crop.s = tall ? 1.05 : 1.3;
    }
    this.clampCrop(x);
  }

  show(id: string | null, instant = false) {
    const x = id ? this.shots.get(id) : null;
    if (id && !x) return;
    const from = { ...this.lens, pos: this.lens.pos.clone(), quat: this.lens.quat.clone() };
    const prev = this.current;
    this.current = id;
    let to: Lens;
    this.orbit.enabled = false;
    if (x) {
      this.frameCrop(x);
      to = this.photoLens(x);
    } else {
      const f = this.focus();
      const eyes = this.ghostRig.userData.coach?.slice() ?? [...this.shots.values()].filter((s) => s.pose).map((s) => v3(centre(s.pose!)));
      if (this.ghostRig.userData.next) (eyes as THREE.Vector3[]).push(this.ghostRig.userData.next.clone());
      const box = new THREE.Box3();
      if (this.kit) {
        this.lift(1);
        this.part.updateMatrixWorld(true);
        box.setFromObject(this.part);
        box.getCenter(f);
        eyes.length = 0;
        if (this.apart) box.expandByVector(new THREE.Vector3(0, 0, 10));
      }
      // stand back and to one side, far enough to see the thing and where it was photographed from
      const mean = (eyes as THREE.Vector3[]).reduce((t, e) => t.add(e), new THREE.Vector3()).divideScalar(eyes.length || 1);
      const c = eyes.length ? f.clone().lerp(mean, 0.3) : f;
      const dir = (this.kit && this.up[2] ? new THREE.Vector3(0.45, -1, 0.85) : this.kit ? new THREE.Vector3(1, 0.4, 0.55) : this.up[2] ? new THREE.Vector3(1.05, -0.62, 0.3) : new THREE.Vector3(0.95, 0.5, 0.85)).normalize();
      const ends = [box.min, box.max];
      const all = this.kit ? [0, 1, 2, 3, 4, 5, 6, 7].map((i) => new THREE.Vector3(ends[i & 1].x, ends[(i >> 1) & 1].y, ends[i >> 2].z)) : [...eyes, f, ...[[-120, 150, 0], [120, 150, 0], [-120, -150, 0], [120, -150, 0]].map((q) => new THREE.Vector3(...q))];
      this.cam.up.set(...this.up);
      let D = this.kit ? 130 : 400;
      for (let i = 0; i < 40; i++, D *= 1.07) {
        this.cam.position.copy(c).addScaledVector(dir, D);
        this.cam.lookAt(c);
        this.cam.updateMatrixWorld();
        const t = Math.tan((this.cam.fov * Math.PI) / 360) * 0.86, w = t * (this.W / this.H);
        if (all.every((p) => {
          const q = p.clone().applyMatrix4(this.cam.matrixWorldInverse);
          return q.z < -50 && Math.abs(q.x / q.z) < w && Math.abs(q.y / q.z) < t;
        })) break;
      }
      this.orbit.target.copy(c);
      to = this.orbitLens();
    }
    const ms = instant || this.still.matches ? 0 : prev && id ? 900 : 1150;
    this.flight = { from, to, t0: performance.now(), ms, a: prev, b: id };
    this.touch();
  }

  private resize() {
    const r = this.host.getBoundingClientRect();
    if (!r.width || !r.height) return;
    this.W = r.width;
    this.H = r.height;
    this.gl.setSize(r.width, r.height);
    this.svg.setAttribute("viewBox", `0 0 ${r.width} ${r.height}`);
    this.cam.aspect = r.width / r.height;
    const x = this.current && this.shots.get(this.current);
    if (x) {
      this.clampCrop(x);
      if (!this.flight) this.lens = this.photoLens(x);
      else this.flight.to = this.photoLens(x);
    }
    this.touch();
  }

  /** Let a new part slide into place once. */
  arrive() {
    if (!this.still.matches) this.landing = performance.now();
    this.touch();
  }
  private landing = 0;
  private openness = 0;

  private tick = () => {
    if (this.landing && this.frame) {
      const k = Math.min(1, (performance.now() - this.landing) / 900), d = 150 * (1 - k) ** 4, f = this.frame;
      this.part.matrix.setPosition(f.o[0] + f.z[0] * d, f.o[1] + f.z[1] * d, f.o[2] + f.z[2] * d + this.partLift);
      this.part.matrixWorldNeedsUpdate = true;
      if (k >= 1) this.landing = 0;
      this.need = true;
    }
    if (this.orbit.enabled) this.orbit.update();
    if (this.flight) {
      const f = this.flight, k = f.ms ? Math.min(1, (performance.now() - f.t0) / f.ms) : 1, e = ease(k);
      const mixN = (a: number, b: number) => a + (b - a) * e;
      this.lens = {
        pos: f.from.pos.clone().lerp(f.to.pos, e), quat: f.from.quat.clone().slerp(f.to.quat, e),
        l: mixN(f.from.l, f.to.l), r: mixN(f.from.r, f.to.r), t: mixN(f.from.t, f.to.t), b: mixN(f.from.b, f.to.b),
      };
      this.dress(f.a, f.b, e);
      if (k >= 1) {
        this.flight = null;
        if (!f.b) {
          this.cam.position.copy(f.to.pos);
          this.orbit.enabled = true;
          this.orbit.update();
        }
        this.dress(null, f.b, 1);
      }
      this.need = true;
    }
    if (!this.need) return;
    this.need = false;
    if (!this.flight) {
      const x = this.current && this.shots.get(this.current);
      this.lens = x ? this.photoLens(x) : this.orbitLens();
    }
    this.lift(this.openness);
    const L = this.lens, n = this.cam.near;
    this.cam.position.copy(L.pos);
    this.cam.quaternion.copy(L.quat);
    this.cam.updateMatrixWorld();
    this.cam.projectionMatrix.makePerspective(L.l * n, L.r * n, L.t * n, L.b * n, n, this.cam.far);
    this.cam.projectionMatrixInverse.copy(this.cam.projectionMatrix).invert();
    this.gl.render(this.scene, this.cam);
    this.ink();
    this.on.moved();
  };

  /** Visibility and size of every photo and of the room, for a blend between two views. */
  private dress(a: string | null, b: string | null, e: number) {
    const swap = !!a && !!b && a !== b;
    const inPhoto = swap ? 1 : b ? e : a ? 1 - e : 0;
    for (const x of this.shots.values()) {
      const M = this.camToWorld(x), q = x.quad.material.uniforms.opacity, p = x.proxy.material.uniforms.opacity;
      let depth = CARD, o = 1;
      x.proxy.visible = false;
      if (swap) {
        depth = FAR;
        o = x.id === a ? Math.max(0, 1 - e * 3) : x.id === b ? Math.max(0, e * 3 - 2) : 0;
        if (x.id === a || x.id === b) {
          x.proxy.visible = true;
          p.value = x.id === a ? 1 : Math.min(1, Math.max(0, (e - 0.25) * 2));
          x.proxy.renderOrder = x.id === a ? -19 : -18;
        }
      } else if (x.id === (b ?? a)) {
        // exponential in depth, so the picture seems to shrink at a steady rate
        const w = b ? e : 1 - e;
        depth = CARD * (FAR / CARD) ** w;
      } else o = 1 - inPhoto;
      q.value = o;
      x.quad.visible = o > 0.01;
      x.rim.visible = inPhoto < 0.98;
      (x.rim.material as THREE.LineBasicMaterial).opacity = 0.55 * (1 - inPhoto);
      const big = depth > 400;
      x.quad.renderOrder = big ? -20 : 0;
      x.quad.material.depthTest = x.quad.material.transparent = !big;
      x.quad.matrix.copy(M).scale(new THREE.Vector3(depth, depth, depth));
      x.rim.matrix.copy(M).scale(new THREE.Vector3(CARD, CARD, CARD));
      x.quad.matrixWorldNeedsUpdate = x.rim.matrixWorldNeedsUpdate = true;
    }
    const open = 1 - inPhoto;
    this.openness = open;
    this.ground.material.colorWrite = false;
    (this.ground.material as THREE.MeshBasicMaterial).depthWrite = open <= 0.35;
    for (const o of this.room.children as THREE.Mesh[]) {
      if (o.name === "shade") {
        o.visible = inPhoto > 0.5;
        continue;
      }
      (o.material as THREE.Material).opacity = Math.min(1, open * 1.6);
      o.visible = open > 0.02;
    }
    this.clay.visible = open > 0.35;
    this.solids.visible = !this.clay.visible;
    this.ghostRig.visible = open > 0.5;
  }

  // ---- projecting ----------------------------------------------------------

  private pixel(x: Shot, X: Vec3): Vec2 {
    const q = x.pose!, R = q.R;
    const c = [0, 1, 2].map((i) => R[i * 3] * X[0] + R[i * 3 + 1] * X[1] + R[i * 3 + 2] * X[2] + q.t[i]);
    return distort(x.K, c[0] / c[2], c[1] / c[2]);
  }
  private tmp = new THREE.Vector3();
  /** world to screen, null when behind the camera */
  private at(X: Vec3): Vec2 | null {
    const v = this.tmp.set(...X).applyMatrix4(this.cam.matrixWorldInverse);
    if (v.z > -1) return null;
    const L = this.lens, x = v.x / -v.z, y = v.y / -v.z;
    return [((x - L.l) / (L.r - L.l)) * this.W, ((L.t - y) / (L.t - L.b)) * this.H];
  }
  private fromPixel(x: Shot, p: Vec2): Vec2 {
    const [a, b] = normalise(x.K, p), L = this.lens;
    return [((a - L.l) / (L.r - L.l)) * this.W, ((L.t + b) / (L.t - L.b)) * this.H];
  }
  /** screen to full-resolution photo pixel */
  private toPixel(x: Shot, s: Vec2): Vec2 {
    const L = this.lens;
    const a = L.l + (s[0] / this.W) * (L.r - L.l), b = -(L.t - (s[1] / this.H) * (L.t - L.b));
    return distort(x.K, a, b);
  }
  private perPixel(x: Shot) {
    return ((this.lens.r - this.lens.l) * x.K.f) / this.W;
  }

  // ---- drawing on top ------------------------------------------------------

  private ink() {
    const out: string[] = [], tags: string[] = [];
    const mid = this.flight ? 0 : 1;
    const P = (v: Vec2 | null) => (v ? `${v[0].toFixed(1)} ${v[1].toFixed(1)}` : "");
    const line = (a: Vec2 | null, b: Vec2 | null, cls: string, style = "") => a && b && out.push(`<path class="${cls}" style="${style}" d="M${P(a)}L${P(b)}"/>`);
    const eye: Vec3 = [this.lens.pos.x, this.lens.pos.y, this.lens.pos.z];
    const where = new Map<string, Vec2>();
    const tag = (id: string, at: Vec2, key?: string) => {
      const l = this.labels.find((q) => q.id === id && (key === undefined || q.key === key));
      if (!l) return;
      const w = 21 + textWidth(l.text + l.pm), sel = this.selected === id && (key === undefined || this.key === key);
      const x = Math.max(6, Math.min(this.W - w - 6, at[0] + 10)), y = Math.max(58, Math.min(this.H - 16, at[1]));
      tags.push(`<g class="tag${sel ? " on" : ""}" data-id="${id}" data-key="${l.key}" transform="translate(${x.toFixed(1)} ${y.toFixed(1)})"><rect y="-14" width="${w}" height="28" rx="4"/><text x="8" y="5">${l.text}<tspan class="pm" dx="4">${l.pm}</tspan></text></g>`);
    };
    /** dimension line with end ticks */
    const span = (a: Vec2 | null, b: Vec2 | null) => {
      if (!a || !b) return null;
      line(a, b, "dim");
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, n: Vec2 = [(-(b[1] - a[1]) / L) * 6, ((b[0] - a[0]) / L) * 6];
      for (const e of [a, b]) line([e[0] - n[0], e[1] - n[1]], [e[0] + n[0], e[1] + n[1]], "dim");
      return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as Vec2;
    };
    const geo = this.kit ? [] : this.geo;
    const host = this.geo.find((q) => q.f.id === this.geo.find((p) => p.f.id === this.selected)?.f.on);
    for (const { f, g } of geo) {
      const hue = HUES[f.hue % 6], sel = this.selected === f.id || this.dims.some((d) => d.id === this.selected && (d.a === f.id || d.b === f.id));
      const cls = sel ? "mark sel" : "mark", st = `stroke:${hue}`;
      const u = (this.unsure.get(f.id) ?? 0) * this.magnify;
      if (g.kind === "pole" || g.kind === "edge") {
        const ends = (t: number, r: number, k: number): Vec3 => {
          const c = add(g.p, scale(g.d, t));
          if (!r) return c;
          const v = sub(eye, c), D = norm(cross(v, g.d)), a = Math.asin(Math.min(1, r / D));
          const s = unit(cross(g.d, v)), to = unit(sub(v, scale(g.d, dot(v, g.d))));
          return add(c, add(scale(s, k * r * Math.cos(a)), scale(to, r * Math.sin(a))));
        };
        const [t0, t1] = g.span;
        if (g.kind === "pole") {
          for (const k of [1, -1]) {
            line(this.at(ends(t0, g.r, k)), this.at(ends(t1, g.r, k)), cls, st);
            if (sel) for (const e of [-u, u]) line(this.at(ends(t0, Math.max(0.5, g.r + e), k)), this.at(ends(t1, Math.max(0.5, g.r + e), k)), "doubt");
          }
          const t = t0 + (t1 - t0) * 0.82, a = this.at(ends(t, g.r, -1)), b = this.at(ends(t, g.r, 1));
          if (a && b) {
            const [l, r] = a[0] < b[0] ? [a, b] : [b, a];
            line(l, r, "dim");
            out.push(`<path class="dim" d="M${l[0]} ${l[1] - 6}v12M${r[0]} ${r[1] - 6}v12"/>`);
            where.set(f.id, [(l[0] + r[0]) / 2, (l[1] + r[1]) / 2]);
            tag(f.id, r);
          }
        } else {
          const a = this.at(ends(t0, 0, 1)), b = this.at(ends(t1, 0, 1));
          line(a, b, cls, st);
          if (sel && a && b) {
            const m = this.at(add(g.p, [0, 0, 0])), q = this.at(add(g.p, scale(unit(cross(g.d, sub(eye, g.p))), u)));
            if (m && q) for (const k of [1, -1]) line([a[0] + k * (q[0] - m[0]), a[1] + k * (q[1] - m[1])], [b[0] + k * (q[0] - m[0]), b[1] + k * (q[1] - m[1])], "doubt");
            where.set(f.id, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
          }
        }
      } else if (g.kind === "hole") {
        const ring = (r: number, c: string, s = "") => {
          const q = Array.from({ length: 40 }, (_, i) => this.at([g.p[0] + r * Math.cos((i * Math.PI) / 20), g.p[1] + r * Math.sin((i * Math.PI) / 20), g.p[2]]));
          if (q.every(Boolean)) out.push(`<path class="${c}" style="${s}" d="M${q.map(P).join("L")}Z"/>`);
          return q;
        };
        const q = ring(g.r, cls, st);
        if (sel) for (const e of [-u, u]) ring(Math.max(0.3, g.r + e), "doubt");
        const c = this.at(g.p);
        if (c && q[0]) {
          where.set(f.id, c);
          const right = (q.filter(Boolean) as Vec2[]).reduce((m, v) => (v[0] > m[0] ? v : m), c);
          if (this.selected === f.id && !(f.on && this.key && this.key !== "d")) tag(f.id, right);
        }
      } else if (g.kind === "face") {
        const loop = (grow: number, c: string, s = "") => {
          const q = outline(g, 8, grow).map((v) => this.at(worldOf(g, v)));
          if (q.every(Boolean)) out.push(`<path class="${c}" style="${s}" d="M${q.map(P).join("L")}Z"/>`);
        };
        loop(0, cls, st);
        if (sel) for (const e of [-u, u]) if (Math.min(g.w, g.h) / 2 + e > 0.3) loop(e, "doubt");
        const W = (x: number, y: number) => this.at(worldOf(g, [x, y])), a = g.w / 2, b = g.h / 2, out1 = Math.max(7, Math.min(g.w, g.h) * 0.09);
        const c = f.on ? W(0, 0) : W(-a, b);
        if (c) where.set(f.id, c);
        if (f.on ? this.selected !== f.id || ["left", "right", "top", "bottom"].includes(this.key ?? "") : host) continue;
        // sizes go beside the outline, on the sides nearest the viewer
        const sy = f.on || (this.at(worldOf(g, [0, -b]))?.[1] ?? 0) > (this.at(worldOf(g, [0, b]))?.[1] ?? 0) ? -1 : 1;
        const inn = f.on ? -0.22 : 1, wy = sy * (inn < 0 ? b * 0.5 : b + out1), m = span(W(-a, wy), W(a, wy));
        if (m) tag(f.id, [m[0] - 30, m[1]], "w");
        const hx = inn < 0 ? -a * 0.6 : a + out1, h = span(W(hx, -b), W(hx, b));
        if (h) tag(f.id, h, "h");
        if (!f.on && !f.flush) {
          const E = worldOf(g, [-a, sy * (b - Math.min(g.r, b) * 0.3)]), z = span(this.at(E), this.at([E[0], E[1], 0]));
          if (z) tag(f.id, [z[0] - 104, z[1] + 4], "z");
        }
      } else if (g.kind === "block") {
        const c = (i: number): Vec3 => [i & 1 ? g.max[0] : g.min[0], i & 2 ? g.max[1] : g.min[1], i & 4 ? g.max[2] : g.min[2]];
        for (const [a, b] of [[0, 1], [1, 3], [3, 2], [2, 0], [4, 5], [5, 7], [7, 6], [6, 4], [0, 4], [1, 5], [2, 6], [3, 7]]) line(this.at(c(a)), this.at(c(b)), cls, st);
        const m = this.at(scale(add(g.min, g.max), 0.5));
        if (m) where.set(f.id, m);
      } else {
        const c = this.at(g.p), e = this.at(add(g.p, [u, 0, 0]));
        if (c) {
          where.set(f.id, c);
          if (sel && e) out.push(`<circle class="doubt" cx="${c[0]}" cy="${c[1]}" r="${Math.max(7, Math.hypot(e[0] - c[0], e[1] - c[1])).toFixed(1)}"/>`);
        }
      }
    }
    // from the edge of the thing to what sits on it
    const near = geo.find((q) => q.f.id === this.selected);
    if (near && host?.g.kind === "face" && this.key && ["left", "right", "top", "bottom"].includes(this.key)) {
      const H = host.g as Face, g = near.g, c = Math.cos(H.a), s = Math.sin(H.a), p = g.kind === "block" ? g.min : g.p;
      const x = (p[0] - H.p[0]) * c + (p[1] - H.p[1]) * s, y = (p[1] - H.p[1]) * c - (p[0] - H.p[0]) * s;
      const [ex, ey] = g.kind === "face" ? [g.w / 2, g.h / 2] : [0, 0], W = (v: Vec2) => this.at(worldOf(H, v));
      const k = { left: [[-H.w / 2, y], [x - ex, y]], right: [[x + ex, y], [H.w / 2, y]], top: [[x, H.h / 2], [x, y + ey]], bottom: [[x, y - ey], [x, -H.h / 2]] }[this.key]!;
      const m = span(W(k[0] as Vec2), W(k[1] as Vec2));
      if (m) tag(near.f.id, [m[0], m[1] - 20], this.key);
    }
    for (const d of this.kit ? [] : this.dims) {
      const A = this.geo.find((q) => q.f.id === d.a)?.g, B = this.geo.find((q) => q.f.id === d.b)?.g;
      if (!A || !B) continue;
      let a: Vec3, b: Vec3;
      const mid3 = (g: Geometry): Vec3 => (g.kind === "block" ? scale(add(g.min, g.max), 0.5) : g.p);
      a = mid3(A);
      b = mid3(B);
      if (A.kind === "edge" || A.kind === "pole") {
        if (B.kind !== "edge" && B.kind !== "pole") a = add(A.p, scale(A.d, dot(sub(b, A.p), A.d)));
        else {
          a = add(A.p, scale(A.d, A.span[0] + (A.span[1] - A.span[0]) * 0.2));
          b = add(B.p, scale(B.d, dot(sub(a, B.p), B.d)));
        }
      } else if (B.kind === "edge" || B.kind === "pole") b = add(B.p, scale(B.d, dot(sub(a, B.p), B.d)));
      const p = this.at(a), q = this.at(b);
      if (p && q) {
        line(p, q, "dim");
        const L = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, n: Vec2 = [(-(q[1] - p[1]) / L) * 6, ((q[0] - p[0]) / L) * 6];
        for (const e of [p, q]) line([e[0] - n[0], e[1] - n[1]], [e[0] + n[0], e[1] + n[1]], "dim");
        tag(d.id, [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]);
      }
    }
    for (const [id, c] of where) {
      const f = this.geo.find((q) => q.f.id === id)!;
      out.push(`<g class="pin" data-id="${id}" transform="translate(${c[0].toFixed(1)} ${c[1].toFixed(1)})"><circle class="hit" r="18"/><circle r="6.5" style="fill:${HUES[f.f.hue % 6]}"/><circle class="glint" cx="-2" cy="-2.2" r="1.7"/></g>`);
    }
    // what is being drawn right now
    const x = this.current && this.shots.get(this.current);
    if (x && this.pending) {
      const pts = this.pending.map((p) => this.fromPixel(x, p));
      if (this.shape === "tap" && pts.length > 1) out.push(`<path class="fresh" d="M${pts.map(P).join("L")}${pts.length > 3 ? "Z" : ""}"/>`);
      if (this.shape === "tap") for (const p of pts) out.push(`<circle class="fresh" cx="${p[0]}" cy="${p[1]}" r="6"/>`);
      else if (pts.length === 2) line(pts[0], pts[1], "fresh");
    }
    if (this.drag?.mode === "stroke" && this.shape !== "tap") {
      const { start: a, at: b } = this.drag;
      if (this.shape === "line") line(a, b, "fresh");
      else if (this.shape === "box") out.push(`<path class="fresh" d="M${a[0]} ${a[1]}H${b[0]}V${b[1]}H${a[0]}Z"/>`);
      else out.push(`<circle class="fresh" cx="${a[0]}" cy="${a[1]}" r="${Math.hypot(a[0] - b[0], a[1] - b[1]).toFixed(1)}"/>`);
    }
    this.svg.innerHTML = `<g style="opacity:${mid}">${out.join("")}${tags.join("")}</g>`;
  }
  /** 95 % half-width per feature: of the radius for round things, of position otherwise */
  unsure = new Map<string, number>();

  // ---- fingers -------------------------------------------------------------

  private where(e: PointerEvent | WheelEvent): Vec2 {
    const r = this.gl.domElement.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  private down = (e: PointerEvent) => {
    const p = this.where(e);
    this.pointers.set(e.pointerId, p);
    if (this.flight) return;
    this.gl.domElement.setPointerCapture(e.pointerId);
    const x = this.current && this.shots.get(this.current);
    if (this.pointers.size === 2 && x) {
      const [a, b] = [...this.pointers.values()];
      this.drag = { mode: "pinch", a: p, at: p, start: p, moved: true, gap: Math.hypot(a[0] - b[0], a[1] - b[1]), mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
      this.loupe.hidden = true;
      return;
    }
    if (x && this.drawing && e.button === 0) {
      this.drag = { mode: "stroke", a: this.toPixel(x, p), at: p, start: p, moved: false };
      this.look(x, p);
      return;
    }
    if (!this.drawing && this.part.visible && this.slideBy && this.part.children.length) {
      const r = new THREE.Raycaster();
      r.setFromCamera(new THREE.Vector2((p[0] / this.W) * 2 - 1, 1 - (p[1] / this.H) * 2), this.cam);
      // the camera carries a hand-made projection, which setFromCamera honours through its inverse
      if (r.intersectObjects(this.part.children, false).length) {
        this.orbit.enabled = false;
        const at = this.onRail(p);
        this.drag = { mode: "part", a: p, at: p, start: p, moved: false, base: at ? this.along - at[0] : 0, base2: at ? this.upAt - at[1] : 0 };
        return;
      }
    }
    this.drag = { mode: "pan", a: p, at: p, start: p, moved: false };
  };

  /** Where a screen point falls on the line or plane the part can slide along. */
  private onRail(p: Vec2): Vec2 | null {
    const L = this.lens, s = this.slideBy;
    const d = new THREE.Vector3(L.l + (p[0] / this.W) * (L.r - L.l), L.t - (p[1] / this.H) * (L.t - L.b), -1).applyQuaternion(L.quat).normalize();
    const o: Vec3 = [L.pos.x, L.pos.y, L.pos.z], D: Vec3 = [d.x, d.y, d.z];
    if (!s) return null;
    if (s.kind === "plane") {
      const t = -o[2] / D[2];
      return t > 0 ? [o[0] + D[0] * t, o[1] + D[1] * t] : null;
    }
    const w = sub(o, s.p), c = dot(D, s.d), k = 1 - c * c;
    return k < 1e-3 ? null : [((dot(w, s.d) - c * dot(w, D)) / k) * s.flip, 0];
  }

  private move = (e: PointerEvent) => {
    const p = this.where(e);
    if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, p);
    const g = this.drag, x = this.current && this.shots.get(this.current);
    if (!g) {
      if (this.drawing && x && e.pointerType === "mouse") this.look(x, p);
      return;
    }
    if (Math.hypot(p[0] - g.start[0], p[1] - g.start[1]) > 5) g.moved = true;
    if (g.mode === "pinch" && x && this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.values()];
      const gap = Math.hypot(a[0] - b[0], a[1] - b[1]), mid: Vec2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      this.pan(x, [mid[0] - g.mid![0], mid[1] - g.mid![1]]);
      this.zoom(x, mid, gap / Math.max(20, g.gap!));
      g.gap = gap;
      g.mid = mid;
    } else if (g.mode === "pan" && x) {
      this.pan(x, [p[0] - g.at[0], p[1] - g.at[1]]);
    } else if (g.mode === "stroke" && x) {
      this.look(x, p);
      this.touch();
    } else if (g.mode === "part") {
      const at = this.onRail(p);
      if (at && g.moved) this.on.slide({ along: at[0] + g.base!, up: at[1] + g.base2!, done: false });
    }
    g.at = p;
  };

  private upEvt = (e: PointerEvent) => {
    this.pointers.delete(e.pointerId);
    const g = this.drag, x = this.current && this.shots.get(this.current);
    this.loupe.hidden = true;
    if (!g) return;
    if (g.mode === "pinch") {
      if (!this.pointers.size) this.drag = null;
      return;
    }
    this.drag = null;
    this.touch();
    if (g.mode === "part") {
      this.orbit.enabled = !this.current;
      if (g.moved) this.on.slide({ along: this.along, up: this.upAt, done: true });
      return;
    }
    if (e.type === "pointercancel") return;
    if (g.mode === "stroke" && x) {
      const reach = Math.max(8, 13 * this.perPixel(x)) / (Math.max(x.w, x.h) / 2000);
      const b = this.toPixel(x, g.at);
      if (this.shape === "tap") this.on.tap(x.id, b, reach);
      else if (Math.hypot(g.at[0] - g.start[0], g.at[1] - g.start[1]) > 12) this.on.stroke(x.id, g.a, b, reach);
      return;
    }
    if (!g.moved) {
      // pins and labels sit above the canvas visually but let pointers through
      const el = document.elementsFromPoint(e.clientX, e.clientY).map((q) => q.closest("[data-id]")).find(Boolean);
      this.on.pick(el?.getAttribute("data-id") ?? null, el?.getAttribute("data-key") ?? null);
    }
  };

  private wheel = (e: WheelEvent) => {
    const x = this.current && this.shots.get(this.current);
    if (!x || this.flight) return;
    e.preventDefault();
    this.zoom(x, this.where(e), Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016)));
  };

  private pan(x: Shot, d: Vec2) {
    const k = this.perPixel(x);
    this.crop.x -= d[0] * k;
    this.crop.y -= d[1] * k;
    this.clampCrop(x);
    this.touch();
  }
  private zoom(x: Shot, at: Vec2, k: number) {
    const before = [this.crop.x + (at[0] - this.W / 2) * this.perPixel(x), this.crop.y + (at[1] - this.H / 2) * this.perPixel(x)];
    const s = this.crop.s;
    this.crop.s *= k;
    this.clampCrop(x);
    const w = this.perPixel(x) * (s / this.crop.s);
    this.crop.x = before[0] - (at[0] - this.W / 2) * w;
    this.crop.y = before[1] - (at[1] - this.H / 2) * w;
    this.clampCrop(x);
    this.touch();
  }
  nudgeZoom(k: number) {
    const x = this.current && this.shots.get(this.current);
    if (x) this.zoom(x, [this.W / 2, this.H / 2], k);
    else {
      this.cam.position.sub(this.orbit.target).multiplyScalar(1 / k).add(this.orbit.target);
      this.touch();
    }
  }

  /** Magnifier, kept out from under the finger. */
  private look(x: Shot, p: Vec2) {
    const c = this.loupe, g = c.getContext("2d")!, S = c.width;
    c.hidden = false;
    const left = p[0] > this.W / 2;
    c.style.left = left ? "12px" : "auto";
    c.style.right = left ? "auto" : "12px";
    const q = this.toPixel(x, p), src = x.tex.image as HTMLCanvasElement, k = src.width / x.w;
    const span = Math.max(36, 44 * this.perPixel(x)) * k;
    g.fillStyle = "#0e2f2a";
    g.fillRect(0, 0, S, S);
    g.imageSmoothingEnabled = true;
    g.drawImage(src, q[0] * k - span / 2, q[1] * k - span / 2, span, span, 0, 0, S, S);
    g.lineWidth = S / 90;
    for (const [col, w] of [["rgba(0,0,0,.55)", S / 50], ["#ffffff", S / 120]] as const) {
      g.strokeStyle = col;
      g.lineWidth = w;
      g.beginPath();
      g.moveTo(S / 2, S * 0.3);
      g.lineTo(S / 2, S * 0.7);
      g.moveTo(S * 0.3, S / 2);
      g.lineTo(S * 0.7, S / 2);
      g.stroke();
    }
  }

  snapshot(): string {
    this.need = true;
    this.tick();
    return this.gl.domElement.toDataURL("image/png");
  }
}
