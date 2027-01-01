/** Column-major 4x4 matrices, as three.js and Manifold use them. */
export type M4 = number[];

export const mul4 = (a: M4, b: M4): M4 => {
  const r = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++) for (let q = 0; q < 4; q++) for (let k = 0; k < 4; k++) r[c * 4 + q] += a[k * 4 + q] * b[c * 4 + k];
  return r;
};
export const shift = (x: number, y: number, z: number): M4 => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
