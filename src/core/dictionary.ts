/**
 * First 50 codes of ArUco DICT_6X6_250, row-major, 1 = white, 36 bits as 9 hex digits.
 * Extracted from OpenCV (modules/objdetect/src/aruco/predefined_dictionaries.hpp), Apache-2.0.
 * Using the stock dictionary keeps the sheet readable by OpenCV and lets us test
 * our detector against OpenCV's own real photographs.
 */
export const CODES: readonly string[] = [
  "1e3dd82a6",
  "0efba3891",
  "15907eacd",
  "c91b3069e",
  "d607d6e15",
  "d8e8e0e68",
  "4268b41f5",
  "88a50f29a",
  "307d524fd",
  "3c2f34b3c",
  "45dfc74e3",
  "48d85b257",
  "710558fc6",
  "86dcfad07",
  "8d72a93f6",
  "a2b89dcde",
  "09fd1e9c4",
  "154dbd18f",
  "300a310e2",
  "4807efafd",
  "56df11db6",
  "66883274c",
  "76e8cb781",
  "9a53d9cf3",
  "a9cb84024",
  "c67549490",
  "c1d288941",
  "e7480852b",
  "ea2fca848",
  "e963b77b1",
  "fa36652af",
  "065bff7bd",
  "0541d72d6",
  "0cf7246a2",
  "1338a39eb",
  "15a893e74",
  "3a417ee9e",
  "4f11e26c0",
  "530db6d20",
  "589bfae34",
  "6409e8a0b",
  "60537a891",
  "6159069ba",
  "6bff78d7b",
  "70ad96a4f",
  "75846f71a",
  "7a95192fc",
  "8609760aa",
  "8a2d44c3f",
  "93eb78b14",
];

export const GRID = 6;

/** Cell (row, col) of marker `id`, true when white. */
export function bitAt(id: number, row: number, col: number): boolean {
  const i = row * GRID + col;
  return ((parseInt(CODES[id][i >> 2], 16) >> (3 - (i & 3))) & 1) === 1;
}
