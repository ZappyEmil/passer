# Third-party material

Passer itself is MIT. These parts come from others.

| What | Where | Source | Licence |
|---|---|---|---|
| ArUco 6×6 marker codes (the first 50 of `DICT_6X6_250`) | `src/core/dictionary.ts` | OpenCV, `modules/objdetect/src/aruco/predefined_dictionaries.hpp` | Apache-2.0 |
| Two photos of printed markers, unchanged | `tests/fixtures/real/` | OpenCV, `doc/tutorials/objdetect/aruco_detection/images/` | Apache-2.0 |
| Textures and skies used to render the sample photos | visible in `public/samples/`, `public/og.jpg`, `public/img/`, `docs/img/` | Poly Haven, listed in `docs/FIXTURES.md` | CC0 |
| Schibsted Grotesk | bundled font | `@fontsource-variable/schibsted-grotesk` | OFL-1.1 |
| three.js, Preact, Preact Signals, fflate | bundled code | npm | MIT |
| Manifold | bundled code and WebAssembly | `manifold-3d` on npm | Apache-2.0 |

Apache-2.0 in full: https://www.apache.org/licenses/LICENSE-2.0. The full licence texts of the bundled packages are written to `licences.txt` in every build.

Build and test tools (Vite, TypeScript, Vitest, esbuild, Playwright, jpeg-js, three-gpu-pathtracer, three-mesh-bvh) are not part of the site. The command line tool bundles jpeg-js (BSD-3-Clause).
