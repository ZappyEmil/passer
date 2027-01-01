# Contributing

The most useful thing you can send is a **real measurement**: photos with the sheet, what a caliper says, and what Passer said. See [docs/FIXTURES.md](docs/FIXTURES.md#real-measurements-wanted).

## Before a pull request

```sh
npm install
npm run check
```

That runs the types, the unit tests, the build, the CLI and the browser tests. The browser tests need Chrome.

## House rules

- **No number without an interval.** A size that cannot be measured gets a sentence about what is missing.
- **The interval is a promise.** If you touch `src/core`, run `npm run bench`. Coverage must stay at or above 95 % in every row, and the sample sizes inside their intervals. Widen before you tweak.
- **Nothing leaves the device.** No analytics, no fonts or scripts from elsewhere. The content security policy in `vite.config.ts` enforces it, and a browser test checks it.
- **`src/core` stays free of dependencies** and of the DOM, so the CLI and the tests run the same code as the page.
- **Yellow is measured or made, pink is doubt.** Pink is used for nothing else.
- Write plain English in the interface. Say what to do, not what went wrong inside.

## Adding a part

**A ready-made part** lives in `src/cad/kits.ts`: what it needs, its sliders, and how it is built. That is all; the app, the command line and the tests pick it up from there, apart from an icon in `src/app/ui/icons.tsx`. Pockets start at the largest size the interval allows, plugs at the smallest, and ribs or springs take up the rest. `tests/kits.test.ts` builds every part at the ends of its sliders.

A grip lives in `src/cad/parts.ts` and its description in `src/cad/spec.ts`. It must state the window of sizes it accepts, so that the fit check can compare it with the interval. It must print without supports, and every body must be one closed solid. `tests/cad.test.ts` checks that for all combinations.
