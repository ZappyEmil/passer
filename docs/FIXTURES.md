# Where the sample photos come from

## Rendered scenes (`public/samples`)

The four sample scenes are **not photographs**. They are path-traced from 3D models whose sizes are known exactly, which is what makes them useful: the answer can be checked.

`tools/fixtures/scenes.ts` builds each scene, with the real Passer sheet as a texture, and renders it with `three-gpu-pathtracer`. Each picture then gets what a phone would add: lens distortion, a slightly off-centre lens, darker corners, sensor noise, a contrast curve and JPEG compression. `truth.json` beside the photos holds the modelled sizes and camera poses. The solver never sees it. `project.json` repeats the sizes for the *Show the real size* button.

| Scene | Known sizes |
|---|---|
| `display` | gadget 112.6 × 84.2 × 16.4 mm, corner radius 7.5 mm; screen 85.4 × 64.2 mm; button opening 9.1 mm |
| `pole` | steel post, 42.4 mm |
| `wall` | two 8.2 mm holes, 92.442 mm apart |
| `desk` | table top, 27.4 mm |

What renderings cannot show: how your printer scales, how flat your paper lies, what your phone's sharpening does to edges, and dirt, glare and blur.

### Render them again

Needs Chrome and a GPU. It takes several minutes.

```sh
node tools/fixtures/download.mjs     # CC0 inputs from Poly Haven into .cache/ph
npm run fixtures                     # all scenes, or: npm run fixtures -- pole 400
npm test                             # are the sizes still inside their intervals?
```

Inputs, all [CC0 from Poly Haven](https://polyhaven.com/license):

| Asset | Author |
|---|---|
| `painted_plaster_wall` | Amal Kumar |
| `beige_wall_001` | Dimitrios Savva, Rico Cilliers |
| `oak_veneer_01` | Jenelle van Heerden |
| `concrete_floor_02` | Rob Tuytel |
| `hotel_rooftop_balcony` (sky) | Dimitrios Savva, Jarod Guest |
| `lythwood_room` (sky) | Greg Zaal |

`project.json` holds the strokes a person would draw, and the part the sample opens with.

## Real photographs (`tests/fixtures/real`)

`choriginal.jpg` and `singlemarkersoriginal.jpg` are from OpenCV's ArUco tutorial (Apache-2.0), unchanged. They test that the detector reads codes printed on real paper, and that the 20 mm marker sides on the board come out right on average.

## Real measurements wanted

The gap is a full run with a phone, a printer and a caliper. If you do one, please open an issue with the photos, the ruler readings, the caliper readings and the brief. Check first that nothing private is in the pictures; photos also carry location data unless you strip it.
