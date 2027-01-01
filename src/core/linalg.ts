/** Small dense linear algebra. Row-major Float64Array matrices. */
export type Vec2 = [number, number];
export type Vec3 = [number, number, number];
/** 3x3 row-major */
export type Mat3 = number[];

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const norm = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
export const unit = (a: Vec3): Vec3 => {
  const n = norm(a) || 1;
  return [a[0] / n, a[1] / n, a[2] / n];
};
export const mix = (a: Vec3, b: Vec3, t: number): Vec3 => add(scale(a, 1 - t), scale(b, t));

export const mulMV = (m: Mat3, v: Vec3): Vec3 => [
  m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
  m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
  m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
];
export const mulMtV = (m: Mat3, v: Vec3): Vec3 => [
  m[0] * v[0] + m[3] * v[1] + m[6] * v[2],
  m[1] * v[0] + m[4] * v[1] + m[7] * v[2],
  m[2] * v[0] + m[5] * v[1] + m[8] * v[2],
];
export const mulMM = (a: Mat3, b: Mat3): Mat3 => {
  const r = new Array<number>(9).fill(0);
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++)
      for (let k = 0; k < 3; k++) r[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j];
  return r;
};

/** Axis-angle to rotation matrix. */
export function rodrigues(r: ArrayLike<number>, o = 0): Mat3 {
  const x = r[o], y = r[o + 1], z = r[o + 2];
  const t2 = x * x + y * y + z * z;
  const t = Math.sqrt(t2);
  const a = t < 1e-8 ? 1 - t2 / 6 : Math.sin(t) / t;
  const b = t < 1e-8 ? 0.5 - t2 / 24 : (1 - Math.cos(t)) / t2;
  return [
    1 - b * (y * y + z * z), b * x * y - a * z, b * x * z + a * y,
    b * x * y + a * z, 1 - b * (x * x + z * z), b * y * z - a * x,
    b * x * z - a * y, b * y * z + a * x, 1 - b * (x * x + y * y),
  ];
}

export function rotToVec(R: Mat3): Vec3 {
  const c = Math.max(-1, Math.min(1, (R[0] + R[4] + R[8] - 1) / 2));
  const t = Math.acos(c);
  const v: Vec3 = [R[7] - R[5], R[2] - R[6], R[3] - R[1]];
  if (t < 1e-7) return scale(v, 0.5);
  if (Math.PI - t < 1e-4) {
    const d = [R[0], R[4], R[8]].map((q) => Math.sqrt(Math.max(0, (q + 1) / 2)));
    const i = d.indexOf(Math.max(...d));
    const a: Vec3 = [0, 0, 0];
    a[i] = d[i];
    for (let j = 0; j < 3; j++) if (j !== i) a[j] = (R[i * 3 + j] + R[j * 3 + i]) / (4 * d[i]);
    return scale(unit(a), t);
  }
  return scale(v, t / (2 * Math.sin(t)));
}

/** In-place Cholesky of symmetric positive definite n x n. Returns false if not PD. */
export function cholesky(A: Float64Array, n: number): boolean {
  for (let j = 0; j < n; j++) {
    let d = A[j * n + j];
    for (let k = 0; k < j; k++) d -= A[j * n + k] ** 2;
    if (!(d > 0)) return false;
    const l = Math.sqrt(d);
    A[j * n + j] = l;
    for (let i = j + 1; i < n; i++) {
      let s = A[i * n + j];
      for (let k = 0; k < j; k++) s -= A[i * n + k] * A[j * n + k];
      A[i * n + j] = s / l;
    }
  }
  return true;
}

export function cholSolve(L: Float64Array, n: number, b: Float64Array): Float64Array {
  const x = Float64Array.from(b);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < i; k++) x[i] -= L[i * n + k] * x[k];
    x[i] /= L[i * n + i];
  }
  for (let i = n - 1; i >= 0; i--) {
    for (let k = i + 1; k < n; k++) x[i] -= L[k * n + i] * x[k];
    x[i] /= L[i * n + i];
  }
  return x;
}

/** Inverse of a symmetric positive definite matrix, with diagonal pre-scaling for conditioning. */
export function invertSPD(A: Float64Array, n: number): Float64Array | null {
  const s = new Float64Array(n);
  for (let i = 0; i < n; i++) s[i] = 1 / Math.sqrt(Math.max(A[i * n + i], 1e-300));
  const L = new Float64Array(n * n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) L[i * n + j] = A[i * n + j] * s[i] * s[j];
  for (let i = 0; i < n; i++) L[i * n + i] += 1e-12;
  if (!cholesky(L, n)) return null;
  const inv = new Float64Array(n * n);
  const e = new Float64Array(n);
  for (let j = 0; j < n; j++) {
    e.fill(0);
    e[j] = 1;
    const x = cholSolve(L, n, e);
    for (let i = 0; i < n; i++) inv[i * n + j] = x[i] * s[i] * s[j];
  }
  return inv;
}

/** Smallest-eigenvalue eigenvector of a symmetric matrix (cyclic Jacobi). */
export function smallestEigenvector(M: number[][]): number[] {
  const n = M.length;
  const a = M.map((r) => r.slice());
  const v = a.map((_, i) => a.map((_, j) => (i === j ? 1 : 0) as number));
  for (let sweep = 0; sweep < 60; sweep++) {
    let off = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += a[p][q] ** 2;
    if (off < 1e-26) break;
    for (let p = 0; p < n; p++)
      for (let q = p + 1; q < n; q++) {
        if (Math.abs(a[p][q]) < 1e-300) continue;
        const th = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
        const c = 1 / Math.sqrt(t * t + 1), s = t * c;
        for (let k = 0; k < n; k++) {
          const x = a[k][p], y = a[k][q];
          a[k][p] = c * x - s * y;
          a[k][q] = s * x + c * y;
        }
        for (let k = 0; k < n; k++) {
          const x = a[p][k], y = a[q][k];
          a[p][k] = c * x - s * y;
          a[q][k] = s * x + c * y;
        }
        for (let k = 0; k < n; k++) {
          const x = v[k][p], y = v[k][q];
          v[k][p] = c * x - s * y;
          v[k][q] = s * x + c * y;
        }
      }
  }
  let b = 0 as number;
  for (let i = 1; i < n; i++) if (a[i][i] < a[b][b]) b = i;
  return v.map((r) => r[b]);
}

/** Homography (3x3) mapping src -> dst by normalised DLT. */
export function homography(src: Vec2[], dst: Vec2[]): Mat3 {
  const T = (p: Vec2[]) => {
    const cx = p.reduce((s, q) => s + q[0], 0) / p.length;
    const cy = p.reduce((s, q) => s + q[1], 0) / p.length;
    const d = p.reduce((s, q) => s + Math.hypot(q[0] - cx, q[1] - cy), 0) / p.length || 1;
    return { s: Math.SQRT2 / d, cx, cy };
  };
  const a = T(src), b = T(dst);
  const M = Array.from({ length: 9 }, () => new Array<number>(9).fill(0));
  const acc = (r: number[]) => {
    for (let i = 0; i < 9; i++) for (let j = 0; j < 9; j++) M[i][j] += r[i] * r[j];
  };
  for (let i = 0; i < src.length; i++) {
    const x = (src[i][0] - a.cx) * a.s, y = (src[i][1] - a.cy) * a.s;
    const u = (dst[i][0] - b.cx) * b.s, v = (dst[i][1] - b.cy) * b.s;
    acc([x, y, 1, 0, 0, 0, -u * x, -u * y, -u]);
    acc([0, 0, 0, x, y, 1, -v * x, -v * y, -v]);
  }
  const h = smallestEigenvector(M);
  const Ta: Mat3 = [a.s, 0, -a.s * a.cx, 0, a.s, -a.s * a.cy, 0, 0, 1];
  const Tb: Mat3 = [1 / b.s, 0, b.cx, 0, 1 / b.s, b.cy, 0, 0, 1];
  const H = mulMM(mulMM(Tb, h), Ta);
  return H.map((q) => q / H[8]);
}

export const applyH = (H: Mat3, p: Vec2): Vec2 => {
  const w = H[6] * p[0] + H[7] * p[1] + H[8];
  return [(H[0] * p[0] + H[1] * p[1] + H[2]) / w, (H[3] * p[0] + H[4] * p[1] + H[5]) / w];
};
