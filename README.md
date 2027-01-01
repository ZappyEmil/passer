# Passer

**Measure a real thing from phone photos, see how sure the number is, and print a part that fits anyway.**

Lay a printed sheet next to the thing. Take three or four photos. Tap its corners, or draw roughly along a post, a hole or an edge. Passer gives each size with a 95 % interval. Take the numbers into your own CAD program, or pick one of 15 ready-made parts that already have the right size.

**[Open Passer](https://zappyemil.github.io/passer/)** and try it on the sample photos.

Everything runs in the browser. Photos never leave the device, and it works offline.

*Passer* is Norwegian for "it fits". It is also the word for a drawing compass.

![A small display on a table, with its width, height and thickness drawn into the photo, each with an interval](docs/img/measure.jpg)

| Measure | Numbers | Parts |
|---|---|---|
| ![Two screw holes, 92.6 ± 0.3 mm apart](docs/img/phone-measure.jpg) | ![A drawing of the display with every size](docs/img/phone-numbers.jpg) | ![A clamp on a post, and the other parts that suit it](docs/img/phone-parts.jpg) |

## Try it

```sh
npm install
npm run dev        # http://localhost:5267
```

It opens on a finished example. Press **Doubt ×10**, switch to 3D to see where each photo was taken, or open **Parts** and take the case apart. Press **Use your photos** to start your own.

Needs Node 22 or newer. Nothing else is installed or downloaded at run time.

## Measure your own thing

1. **Print the sheet** at 100 %, A4 or Letter. Measure its two long lines with a ruler and type in what you read. This is the single best thing you can do: it cuts the interval to about a third.
2. **Tape it flat** on or right beside the thing.
3. **Take 3 to 5 photos** from clearly different sides, with the whole sheet in every photo. Stay within about a metre.
4. **Mark it.** For a gadget or a box, tap the four corners of its front in two photos, then drag a box over each screen, port or button. For the rest, draw along the edge. Marks snap to the real edge, and the same edge is found in the other photos.
5. **Read the interval**, not only the number. If it is too wide, the app ranks what would help most: a ruler check, a photo from a marked spot, a printed taper gauge or a caliper.

No printer at hand? A sheet of A4, Letter paper or a bank-size card also works as the reference. You tap its corners, and the intervals get wider.

| What | You get |
|---|---|
| **Thing** with a flat front | width, height, thickness, corner radius |
| **Detail** on it: screen, port, button, opening | its size, and its distance from every side |
| **Hole**, **pole** | diameter |
| **Edge**, **point**, **obstacle** | its place, and the distance to anything else |

Free-form shapes need a scanner. What is on the sides or the back of a thing is not seen from the front.

## Take the numbers with you

The **Numbers** tab draws the thing from the front and the side, lists every size with its interval, and saves it as DXF, SVG, OpenSCAD, Python, JavaScript, a spreadsheet or JSON. Drew something around the numbers? Open the STL there, and it is tried against the smallest and the largest size the measurement allows.

## Ready-made parts

| For | Parts |
|---|---|
| a thing | case, tray, wall holder, desk stand, sun hood, corner guards, flat template |
| an opening | cover plate, drop-in bin |
| a hole | plug, cable grommet |
| a pole | adapter sleeve, end cap, snap clip |
| two edges | edge guard |
| a pole, holes, a wall or a shelf | clamp, saddle, screw plate, pad or edge clamp, carrying a hook, a ring, a tray or a blank mount |

![A case for the display, taken apart in the 3D view](docs/img/parts.jpg)

Every part states the range of sizes it accepts, and absorbs the doubt with ribs, slots or springs. Parts with a joint that has to fit can also be saved as a **test slice**: a thin cut through the joint that prints in minutes.

## How far to trust it

| Check | Result |
|---|---|
| Does the 95 % interval hold the real size? About 1 600 simulated sizes for each of five setups | 96.4 to 98.5 % |
| The same for things with a screen and a button, 3 200 sizes for each of four setups | 96.5 to 97.6 % |
| Typical interval on the width and height of a 60 to 170 mm thing, four photos, sheet checked | ±0.73 mm |
| Typical interval on a 20 to 60 mm pole, four photos, sheet checked | ±0.34 mm |
| The same, sheet not checked | ±0.98 mm |
| 16 sizes in the four rendered sample scenes | all inside their interval |
| Reading the codes in a real photo of a printed board (OpenCV) | 17 of 17 |

**What has not been tested:** nobody has yet printed the sheet, photographed a real thing with a phone, printed a part and put it on. The sample photos are renderings with known sizes, not photographs. Until there are results from real parts, print the taper gauge or a test slice first when it matters. Reports are very welcome.

The strength figure is a hand calculation for a still load on solid plastic. Do not hang anything over a person on the strength of it.

The [method page](https://zappyemil.github.io/passer/method.html) explains the calculation, the evidence and the limits, and is part of the site.

## For AI agents and your own CAD

The **site brief** lists every measured feature in one coordinate frame, with its interval, what is solid and where a part could attach. A thing also comes in its own coordinates, from the middle of its front. Copy it from the *Numbers* tab, or save it as JSON.

The same engine runs from the command line and as an MCP server:

```sh
npm run cli
node dist-cli/passer.mjs measure examples/pole.job.json -o brief.json
node dist-cli/passer.mjs make brief.json --grip clamp --carry hook -o clamp.3mf
node dist-cli/passer.mjs measure examples/display.job.json -o display.json
node dist-cli/passer.mjs make display.json --part case -o case.3mf
node dist-cli/passer.mjs parts                            # what there is, and its settings
node dist-cli/passer.mjs brief display.json --dxf > front.dxf
node dist-cli/passer.mjs check my-part.stl brief.json     # exit 1 if it collides
node dist-cli/passer.mjs mcp                              # tools over stdio
```

An agent can look at the photos, give rough strokes in pixels, get sizes back, design in its own CAD tool and check the STL against the smallest, likeliest and largest size the photos allow. See [docs/AGENTS.md](docs/AGENTS.md).

## How it works

```
photos ─► codes on the sheet ─► one least-squares fit ─► size ± interval ─► part that accepts the interval ─► 3MF
              your strokes ─►  (cameras, lens, print scale, every edge)           │
                                                                                  └─► site brief ─► you or an agent
```

| Folder | What is in it |
|---|---|
| `src/core` | Marker detection, edge finding, camera model, solver, uncertainty, advice. No dependencies. |
| `src/cad` | Parts, fit checks, taper gauge, drawings, site brief, STL and 3MF. Solids by [Manifold](https://github.com/elalish/manifold). |
| `src/app` | The workbench: Preact, three.js and a web worker. |
| `src/cli` | Command line and MCP server. |
| `tools` | Benchmark, sample scenes and pictures. |

## Develop

```sh
npm test           # unit tests, and the sample photos through the whole pipeline
npm run check      # types, tests, build, CLI, and browser tests in Chrome
npm run bench      # regenerates the numbers on the method page
```

See [CONTRIBUTING.md](CONTRIBUTING.md). Where the sample photos come from is in [docs/FIXTURES.md](docs/FIXTURES.md).

### Put it on GitHub Pages

`.github/workflows/pages.yml` builds and deploys the site. It only runs when you start it by hand, so nothing goes public by accident. In the repository settings, set **Pages → Source** to *GitHub Actions*, then run the workflow.

## License

[MIT](LICENSE). Bundled third-party material is listed in [THIRD_PARTY.md](THIRD_PARTY.md).
