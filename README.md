# Passer

**Measure a real thing from phone photos, see how sure the number is, and print a part that fits anyway.**

Tape a printed sheet next to the post, wall or shelf. Take three or four photos. Draw roughly along what you want to measure. Passer gives each size with a 95 % interval, designs a clamp, plate or hook that tolerates that interval, and hands you a 3MF.

**[Open Passer](https://zappyemil.github.io/passer/)** and try it on the sample photos.

Everything runs in the browser. Photos never leave the device, and it works offline.

*Passer* is Norwegian for "it fits". It is also the word for a drawing compass.

![The workbench with a steel post measured to 42.5 ± 0.4 mm and a clamp drawn into the photo](docs/img/measure.jpg)

| Measure | Design | Make |
|---|---|---|
| ![Two screw holes, 92.6 ± 0.3 mm apart](docs/img/phone-wall.jpg) | ![An edge clamp on a table top](docs/img/phone-desk.jpg) | ![Files, plastic and the fit check](docs/img/phone-make.jpg) |

## Try it

```sh
npm install
npm run dev        # http://localhost:5267
```

It opens on a finished example. Drag the part along the post, press **Doubt ×10**, or switch to 3D to see where each photo was taken. Press **Use your photos** to start your own.

Needs Node 22 or newer. Nothing else is installed or downloaded at run time.

## Measure your own thing

1. **Print the sheet** at 100 %, A4 or Letter. Measure its two long lines with a ruler and type in what you read. This is the single best thing you can do: it cuts the interval to about a third.
2. **Tape it flat** on or right beside the thing.
3. **Take 3 to 5 photos** from clearly different sides, with the whole sheet in every photo. Stay within about a metre.
4. **Draw along the thing.** Your line snaps to the real edge, and the same edge is found in the other photos.
5. **Read the interval**, not only the number. If it is too wide, the app ranks what would help most: a ruler check, a photo from a marked spot, a printed taper gauge or a caliper.

No printer at hand? A sheet of A4, Letter paper or a bank-size card also works as the reference. You tap its corners, and the intervals get wider.

Passer measures round poles, straight edges, round holes, points and box-shaped obstacles. Free-form shapes need a scanner.

## How far to trust it

| Check | Result |
|---|---|
| Does the 95 % interval hold the real size? About 1 600 simulated sizes for each of five setups | 96.4 to 98.5 % |
| Typical interval on a 20 to 60 mm pole, four photos, sheet checked | ±0.34 mm |
| The same, sheet not checked | ±0.98 mm |
| Five sizes in the three rendered sample scenes | all inside their interval |
| Reading the codes in a real photo of a printed board (OpenCV) | 17 of 17 |

**What has not been tested:** nobody has yet printed the sheet, photographed a real post with a phone, printed the clamp and mounted it. The sample photos are renderings with known sizes, not photographs. Until there are results from real parts, print the taper gauge first when it matters. Reports are very welcome.

The strength figure is a hand calculation for a still load on solid plastic. Do not hang anything over a person on the strength of it.

The [method page](https://zappyemil.github.io/passer/method.html) explains the calculation, the evidence and the limits, and is part of the site.

## For AI agents and your own CAD

The **site brief** lists every measured feature in one coordinate frame, with its interval, what is solid and where a part could attach. Copy it from the *Make* tab as Markdown, or save it as JSON or OpenSCAD.

The same engine runs from the command line and as an MCP server:

```sh
npm run cli
node dist-cli/passer.mjs measure examples/pole.job.json -o brief.json
node dist-cli/passer.mjs make brief.json --grip clamp --carry hook -o clamp.3mf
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
| `src/cad` | Parts, fit checks, taper gauge, site brief, STL and 3MF. Solids by [Manifold](https://github.com/elalish/manifold). |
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
