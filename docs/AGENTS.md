# Passer for agents

Passer turns photos that show its printed sheet into measured geometry with 95 % intervals. You supply judgement (what to measure, roughly where it is); it supplies the numbers. Never read a size off a photo yourself when you can get one here.

```sh
npm install && npm run cli      # writes dist-cli/passer.mjs
node dist-cli/passer.mjs mcp    # MCP over stdio: measure_photos, read_site, check_part, make_part
```

MCP client entry:

```json
{ "mcpServers": { "passer": { "command": "node", "args": ["/path/to/passer/dist-cli/passer.mjs", "mcp"] } } }
```

If the user already has a brief from the web app, skip to step 3.

## 1. Write a job

Paths are relative to the job file. JPEG only. Complete examples are in `examples/`.

```json
{
  "name": "Handrail post",
  "photos": ["1.jpg", "2.jpg", "3.jpg"],
  "check": { "x": 99.5, "y": 149.0 },
  "features": [{ "id": "post", "kind": "pole", "name": "Post" }],
  "distances": [],
  "strokes": [
    { "feature": "post", "photo": "1.jpg", "a": [1226, 1039], "b": [1236, 400], "c": [1326, 1038], "d": [1334, 398] }
  ]
}
```

- `check`: what a ruler says about the 100 mm and 150 mm lines on the sheet. Ask the user. **Leave it out if you do not know.** The intervals then get about three times wider, which is the truth.
- `wall`: `false` if the surface behind the sheet is not solid.
- Coordinates are pixels in the image as stored in the file, origin top left. Edges snap within about 20 px.

| `kind` | Stroke |
|---|---|
| `pole` | `a`→`b` along one side, `c`→`d` along the other |
| `edge` | `a`→`b` along the edge |
| `hole` | `a` in the middle, `b` on the rim |
| `point` | `a` only. Needs two photos, unless `"flush": true` says it lies on the sheet's surface |
| `block` | `a`, `b` opposite corners of the front. Give `depth` in mm, which photos do not measure |

Poles, edges and loose points need strokes in two photos from clearly different sides. One is sometimes enough, because Passer looks for the same edge in the others. `distances` holds `{ "id", "name", "a", "b" }` between two features. A caliper reading goes on the feature or distance as `"reading": { "value": 42.4, "sigma": 0.05, "by": "caliper" }`.

## 2. Measure

```sh
node dist-cli/passer.mjs measure job.json -o brief.json
```

Read what it prints. If something could not be measured, it says why. Move the stroke or ask for another photo; do not fill in a guess.

## 3. Design in the site frame

The brief uses millimetres. Origin at the centre of the sheet, x to its right, y to its top, z out of the surface.

- `features[].geometry` is the shape; `diameter` and `distances[]` are `{ value, plusMinus, source }`.
- `solid` says what you must not cut into: the wall at z < 0, slabs such as table tops, and every block and pole.
- `attach[]` gives frames that suit a grip: put your part's back at `origin`, `z` pointing away from the surface.
- `rules[]` are design rules to follow.

Size for the whole interval, not the middle. A hole that must go over a 42.5 ± 0.4 mm post should accept 42.1 to 42.9 mm plus printer clearance. If the design cannot absorb that, ask for a caliper reading.

`passer brief brief.json --scad` prints the same as OpenSCAD variables.

## 4. Check

```sh
node dist-cli/passer.mjs check part.stl brief.json
```

Export the STL in the site frame. The check tries the smallest, likeliest and largest size the photos allow. It exits with 1 on a collision. Change the part and repeat until it passes.

It tests for overlap with what was measured. It does not know about things nobody measured, and it does not check strength.

## Stock parts

```sh
node dist-cli/passer.mjs make brief.json --grip clamp --carry hook --set hook.depth=50 -o part.3mf
```

Grips: `clamp`, `saddle` (pole), `plate` (holes), `pad` (flat surface), `clip` (two edges). Carriers: `hook`, `ring`, `tray`, `mount`. `mount` is a blank face with four M4 holes, for bolting on your own design.
