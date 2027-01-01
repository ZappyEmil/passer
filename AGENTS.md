# Working on this repository

Passer measures things in phone photos with 95 % intervals and turns them into printable parts. To *use* it from an agent, read [docs/AGENTS.md](docs/AGENTS.md). This file is about changing it.

- `npm run dev` (port 5267), `npm test`, `npm run check` (everything, needs Chrome), `npm run bench` (numbers on the method page, about 2.5 minutes).
- `src/core`: maths, no dependencies, no DOM. `src/cad`: parts and files. `src/app`: interface. `src/cli`: command line and MCP. All of them share the first two.
- World frame: millimetres, origin at the centre of the sheet, x right, y up, z out of the surface.
- The rules in [CONTRIBUTING.md](CONTRIBUTING.md) hold. The important one: never make an interval narrower because it looks better.
- `src/method/bench.json`, `public/samples`, `public/img`, `public/og.jpg`, the PNG icons and `docs/img` are generated. Change the generator (`tools/`), not the file.
- Add `?debug` to the address to get `window.passer` in the console.
