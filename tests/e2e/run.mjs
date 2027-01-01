/**
 * Drives the built site in Chrome, on a desktop and a phone screen.
 * Needs `npm run build` first, or SITE=https://… to test a published copy. CHROME_CHANNEL picks another installed browser.
 */
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { strFromU8, unzipSync } from "fflate";
import { chromium } from "playwright-core";

const PORT = 5268, BASE = process.env.SITE ?? `http://localhost:${PORT}/`, SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const srv = process.env.SITE ? null : spawn(process.execPath, ["node_modules/vite/bin/vite.js", "preview", "--port", String(PORT), "--strictPort"], { stdio: "pipe" });
if (srv) await new Promise((ok, no) => {
  srv.stdout.on("data", (d) => String(d).includes("localhost") && ok());
  srv.on("exit", () => no(new Error("preview server did not start")));
});
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL ?? "chrome", args: ["--ignore-gpu-blocklist", "--enable-unsafe-swiftshader"] });
let failed = 0;
const problems = [];

async function page(opts) {
  const c = await browser.newContext({ acceptDownloads: true, serviceWorkers: opts.sw ? "allow" : "block", ...opts });
  await c.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
  const p = await c.newPage();
  p.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  p.on("pageerror", (e) => problems.push(e.message));
  p.on("request", (r) => !r.url().startsWith(BASE) && !/^(blob|data):/.test(r.url()) && problems.push(`outside request: ${r.url()}`));
  return p;
}
const DESK = { viewport: { width: 1440, height: 900 } }, PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const open = async (p, id) => {
  await p.goto(`${BASE}?debug#${id}`);
  await p.waitForSelector(".big", { timeout: 60000 });
};
const settle = (p) => p.waitForFunction(() => !document.querySelector(".busy"), null, { timeout: 60000 });
const need = (ok, what) => {
  if (!ok) throw new Error(what);
};
async function test(name, f) {
  problems.length = 0;
  const t = Date.now();
  try {
    await f();
    need(!problems.length, `the page complained: ${problems.join(" | ")}`);
    console.log(`  ok    ${name} (${Date.now() - t} ms)`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${e.message}`);
  }
}
/** Photo pixel to page position, through the app's own camera. */
const at = (p, xy) => p.evaluate(([x, y]) => {
  const s = window.passer.stage(), r = document.querySelector(".canvas").getBoundingClientRect(), q = s.fromPixel(s.shots.get(s.current), [x, y]);
  return [r.left + q[0], r.top + q[1]];
}, xy);
const still = (p) => p.waitForFunction(() => !window.passer.stage().flight);
async function drag(p, a, b, touch) {
  const A = await at(p, a), B = await at(p, b), M = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2];
  if (!touch) {
    await p.mouse.move(...A);
    await p.mouse.down();
    await p.mouse.move(...M, { steps: 3 });
    await p.mouse.move(...B, { steps: 3 });
    return p.mouse.up();
  }
  const c = await p.context().newCDPSession(p);
  const send = (type, q) => c.send("Input.dispatchTouchEvent", { type, touchPoints: q ? [{ x: q[0], y: q[1] }] : [] });
  await send("touchStart", A);
  await send("touchMove", M);
  await send("touchMove", B);
  await send("touchEnd");
}
const strokes = (n) => JSON.parse(readFileSync(`public/samples/${n}/project.json`, "utf8"));
const upload = async (p, n) => {
  await p.goto(`${BASE}?debug#mine`);
  await p.waitForSelector(".steps");
  await p.setInputFiles(".shoot input", [1, 2, 3, 4].map((i) => `public/samples/${n}/${i}.jpg`));
  await p.waitForSelector(".tools", { timeout: 60000 });
  await settle(p);
};
const showPhoto = async (p, i) => {
  await p.locator(".film .frame > button:first-child").nth(i).click();
  await still(p);
};
/** Zoom in on a photo pixel, as a person would with a pinch or the wheel. */
const zoomTo = async (p, xy, s = 5) => {
  await p.evaluate(([x, y, zoom]) => {
    const s = window.passer.stage();
    Object.assign(s.crop, { x, y, s: zoom });
    s.touch();
  }, [...xy, s]);
  await p.waitForTimeout(100);
};
const big = async (p) => {
  await p.waitForSelector(".big");
  const [v, u] = (await p.textContent(".big")).match(/[\d.]+/g).map(Number);
  return { v, u };
};

for (const [label, opts] of [["desktop", DESK], ["phone", PHONE]]) {
  console.log(label);
  for (const id of ["display", "pole", "wall", "desk"])
    await test(`${id}: opens, measures, fits, no sideways scroll`, async () => {
      const p = await page(opts);
      await open(p, id);
      await settle(p);
      const { v, u } = await big(p), key = id === "pole" ? "post" : id === "display" ? id : strokes(id).dims[0].id, t = strokes(id).truth[key];
      need(Math.abs(v - t) <= u + 0.05, `${v} ± ${u} does not hold ${t}`);
      need(!(await p.locator(".fit").count()), "no part before anyone asks for one");
      for (const tab of ["measure", "numbers", "parts"]) {
        await p.click(`#tab-${tab}`);
        if (tab === "parts") await p.waitForSelector(".fit:has-text('Should fit')");
        need(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${tab} scrolls sideways`);
        if (SHOTS) await p.waitForTimeout(600), await p.screenshot({ path: `${SHOTS}/${label}-${id}-${tab}.png` });
      }
      await p.context().close();
    });
}

console.log("own photos");
await test("trace a pole by mouse in two photos, then check the sheet", async () => {
  const p = await page(DESK), S = strokes("pole").strokes;
  await upload(p, "pole");
  await showPhoto(p, 0);
  await p.click(".tool:has-text('Pole')");
  await drag(p, S[0].a, S[0].b);
  await drag(p, S[0].c, S[0].d);
  await p.waitForSelector(".hint:has-text('Draw along one side')");
  await settle(p);
  await showPhoto(p, 2);
  await drag(p, S[1].a, S[1].b);
  await drag(p, S[1].c, S[1].d);
  const a = await big(p);
  need(Math.abs(a.v - 42.4) <= a.u + 0.05, `${a.v} ± ${a.u}`);
  for (const [l, v] of [["100", "100"], ["150", "150,0"]]) {
    await p.fill(`.reading:has-text('${l} mm line') input`, v);
    await p.press(`.reading:has-text('${l} mm line') input`, "Enter");
    await settle(p);
  }
  await p.waitForFunction((u) => +document.querySelector(".big .pm").textContent.slice(1) < u * 0.6, a.u);
  await p.click("#tab-parts");
  need((await p.getAttribute(".choice:has-text('Bolted clamp')", "aria-pressed")) === "true", "clamp is suggested");
  // survives a reload
  await p.reload();
  await settle(p);
  need((await big(p)).u < a.u, "project was not kept");
  await p.context().close();
});
await test("measure two holes by touch on a phone", async () => {
  const p = await page(PHONE), { strokes: S, truth } = strokes("wall");
  await upload(p, "wall");
  await showPhoto(p, 1);
  for (const k of S.filter((q) => q.feature !== "switch").slice(0, 2)) {
    await p.click(".tool:has-text('Hole')");
    await zoomTo(p, k.a);
    await drag(p, k.a, k.b, true);
    await settle(p);
    await p.waitForSelector(".focus .big");
  }
  await p.click(".item:has-text('Hole spacing')");
  const a = await big(p), t = Object.values(truth).find((v) => v > 50);
  need(Math.abs(a.v - t) <= a.u + 0.05, `${a.v} ± ${a.u}, real ${t}`);
  await p.context().close();
});
const tapAt = async (p, xy) => p.mouse.click(...(await at(p, xy)));
for (const [label, opts] of [["mouse", DESK], ["touch on a phone", PHONE]])
  await test(`a thing by four taps in two photos, its details, numbers and a case, by ${label}`, async () => {
    const p = await page(opts), { strokes: S, truth } = strokes("display"), phone = opts === PHONE;
    const tap = async (xy) => (phone ? p.touchscreen.tap(...(await at(p, xy))) : tapAt(p, xy));
    const inside = (a, t, what) => need(Math.abs(a.v - t) <= a.u + 0.05, `${what}: ${a.v} ± ${a.u}, real ${t}`);
    await upload(p, "display");
    await showPhoto(p, +S[0].photo[0] - 1);
    await p.click(".tool:has-text('Thing')");
    await zoomTo(p, [1300, 800], 2.5);
    for (const k of ["a", "b", "c", "d"]) await tap(S[0][k]);
    await p.waitForSelector(".hint:has-text('same four corners')");
    await settle(p);
    await showPhoto(p, +S[1].photo[0] - 1);
    await zoomTo(p, [1330, 700], 2.5);
    for (const k of ["a", "b", "c", "d"]) await tap(S[1][k]);
    await settle(p);
    await p.waitForSelector(".sizes");
    inside(await big(p), truth.display, "width");
    await p.click(".sizes button:has-text('Thickness')");
    inside(await big(p), truth["display:z"], "thickness");
    for (const k of S.slice(2)) {
      await showPhoto(p, +k.photo[0] - 1);
      await p.click(`.tool:has-text('${k.feature === "screen" ? "Detail" : "Hole"}')`);
      await zoomTo(p, k.feature === "screen" ? [1343, 766] : k.a, k.feature === "screen" ? 2.5 : 6);
      await drag(p, k.a, k.b, phone);
      await settle(p);
    }
    await p.click(".item:has-text('Detail')");
    await p.fill(".name:has-text('Name') input", "Screen");
    await p.press(".name:has-text('Name') input", "Tab");
    await p.click(".sizes button:has-text('From left')");
    inside(await big(p), truth["screen:left"], "screen from the left");
    await p.click("#tab-numbers");
    await p.waitForSelector(".draft image");
    await p.click(".numbers button:has-text('Diameter')");
    if (SHOTS) await p.waitForTimeout(500), await p.screenshot({ path: `${SHOTS}/numbers-${phone ? "phone" : "desktop"}.png` });
    const get = async (sel) => {
      const [d] = await Promise.all([p.waitForEvent("download"), p.click(sel)]);
      return readFileSync(await d.path());
    };
    need(/^screen_width = 8\d/m.test(String(await get(".files button:has-text('Python')"))), "Python");
    need(String(await get(".files button:has-text('DXF')")).includes("CIRCLE"), "DXF");
    await p.click("#tab-parts");
    await p.waitForSelector(".fit");
    need((await p.getAttribute(".choice:has-text('Case')", "aria-pressed")) === "true", "a case is suggested");
    const whole = (await get("button:has-text('Save 3MF')")).length, slice = (await get("button:has-text('Test slice')")).length;
    need(whole > 5000 && slice > 500, "files");
    for (const n of ["Tray", "Wall holder", "Desk stand", "Sun hood", "Corner guards", "Flat template"]) {
      await p.click(`.choice:has-text('${n}')`);
      await p.waitForFunction((k) => window.passer.design.value && window.passer.spec.value.kind === k, { Tray: "tray", "Wall holder": "holder", "Desk stand": "stand", "Sun hood": "hood", "Corner guards": "guards", "Flat template": "template" }[n]);
      need(!(await p.locator(".panel > .note.bad").count()), `${n} failed`);
    }
    // everything is still there after a reload, and the details go with the thing
    await p.reload();
    await settle(p);
    await p.click(".item:has-text('Thing')");
    await p.click("button[aria-label='Delete Thing']");
    await settle(p);
    need(!(await p.locator(".item").count()), "details were left behind");
    await p.context().close();
  });
await test("two edges make a thickness; doubt view and camera hint", async () => {
  const p = await page(DESK), S = strokes("desk").strokes;
  await upload(p, "desk");
  for (const id of ["top", "under"]) {
    await showPhoto(p, 1);
    await p.click(".tool:has-text('Edge')");
    const [one, two] = S.filter((q) => q.feature === id);
    await drag(p, one.a, one.b);
    await settle(p);
    await still(p);
    if (await p.locator(".hint").count()) {
      await showPhoto(p, 3);
      await drag(p, two.a, two.b);
      await settle(p);
    }
  }
  await p.click(".item:has-text('Thickness')");
  const a = await big(p);
  need(Math.abs(a.v - 27.4) <= a.u + 0.05, `${a.v} ± ${a.u}`);
  await p.click("button:has-text('Doubt')");
  if (SHOTS) await p.waitForTimeout(700), await p.screenshot({ path: `${SHOTS}/doubt.png` });
  const tip = p.locator(".tip:has-text('photo')").first();
  if (await tip.count()) {
    await tip.click();
    await still(p);
    if (SHOTS) await p.waitForTimeout(900), await p.screenshot({ path: `${SHOTS}/ghost.png` });
  }
  await p.context().close();
});
await test("A4 paper as the reference; hole, obstacle, point and distance", async () => {
  const p = await page(DESK), { strokes: S, truth } = strokes("wall");
  // where the paper's corners are in the four sample photos
  const C = [
    [[804, 338], [1301, 381], [1278, 1083], [805, 1153]], [[798, 382], [1328, 364], [1373, 1147], [779, 1150]],
    [[840, 388], [1349, 333], [1348, 1165], [856, 1095]], [[786, 376], [1371, 395], [1298, 1092], [824, 1048]],
  ];
  await upload(p, "wall");
  await p.selectOption("label:has-text('Reference in the photos') select", "a4");
  await settle(p);
  await p.click("button:has-text('Tap the corners')");
  for (const c of C) {
    await still(p);
    await p.waitForSelector(".hint:has-text('Tap the four corners')");
    for (const q of c) await tapAt(p, q);
    await settle(p);
  }
  need(!(await p.locator(".hint").count()), "corner tool should be done");
  const mark = async (tool, k) => {
    await showPhoto(p, 1);
    await p.click(`.tool:has-text('${tool}')`);
    await zoomTo(p, k.a, tool === "Hole" ? 5 : 1);
    await drag(p, k.a, k.b);
    await settle(p);
  };
  await mark("Hole", S[0]);
  await mark("Hole", S[1]);
  await mark("Obstacle", S[2]);
  await p.click(".item:has-text('Hole spacing')");
  const a = await big(p), t = Object.values(truth).find((v) => v > 50);
  need(Math.abs(a.v - t) <= a.u + 0.05, `${a.v} ± ${a.u}, real ${t}`);
  need(a.u > 0.3, "paper cannot be as good as the sheet");
  await p.click(".tool:has-text('Distance')");
  await p.click(".item:has-text('Obstacle')");
  await p.click(".item:has-text('Hole 2')");
  await settle(p);
  need((await p.textContent(".focus")).includes("Obstacle to Hole 2"), "distance was not made");
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/a4.png` });
  await p.context().close();
});
await test("explains itself when a photo has no sheet", async () => {
  const p = await page(DESK);
  await p.goto(`${BASE}#mine`);
  await p.setInputFiles(".shoot input", "tests/fixtures/real/singlemarkersoriginal.jpg");
  await p.waitForSelector(".note.bad", { timeout: 30000 });
  need(/sheet/i.test(await p.textContent(".note.bad")), "message");
  await p.context().close();
});

console.log("making");
await test("3MF, STL, brief, gauge and the STL check", async () => {
  const p = await page(DESK);
  await open(p, "pole");
  const save = async (sel) => {
    const [d] = await Promise.all([p.waitForEvent("download"), p.click(sel)]);
    return { name: d.suggestedFilename(), path: await d.path() };
  };
  const g = await save(".tip:has-text('taper gauge')");
  need(/taper-gauge.*\.3mf/.test(g.name), g.name);
  await p.click("#tab-parts");
  const m = await save("button:has-text('Save 3MF')");
  need(strFromU8(unzipSync(readFileSync(m.path))["3D/3dmodel.model"]).match(/<object /g).length === 2, "two pieces in the 3MF");
  const s = await save(".savebar button:has-text('STL')");
  need(readFileSync(s.path).length > 10000, "STL");
  await p.click("#tab-numbers");
  const b = await save(".files button:has-text('Brief')");
  need(JSON.parse(readFileSync(b.path, "utf8")).format === "passer-brief", "brief");
  await p.click("button:has-text('Copy for an AI')");
  await p.waitForSelector("button:has-text('Copied')");
  need((await p.evaluate(() => navigator.clipboard.readText())).includes("42."), "clipboard");
  await p.setInputFiles("input[accept='.stl']", s.path);
  await p.waitForSelector(".report");
  await p.context().close();
});
await test("sliders, grips and dragging change the part", async () => {
  const p = await page(DESK);
  await open(p, "pole");
  await p.click("#tab-parts");
  await p.waitForSelector(".fit");
  const key = () => p.evaluate(() => window.passer.stage().part.children[0]?.geometry.attributes.position.count ?? 0);
  const a = await key();
  await p.click(".choice:has-text('Strapped saddle')");
  await p.waitForFunction((n) => (window.passer.stage().part.children[0]?.geometry.attributes.position.count ?? 0) !== n, a);
  const before = await p.inputValue(".slider:has-text('Up and down') input");
  await p.waitForTimeout(1100);
  const c = await p.evaluate(() => {
    const s = window.passer.stage(), r = document.querySelector(".canvas").getBoundingClientRect(), f = s.frame, k = 24;
    const q = s.at([f.o[0] + f.z[0] * k, f.o[1] + f.z[1] * k, f.o[2] + f.z[2] * k]);
    return [r.left + q[0], r.top + q[1]];
  });
  await p.mouse.move(...c);
  await p.mouse.down();
  await p.mouse.move(c[0], c[1] - 90, { steps: 6 });
  await p.mouse.up();
  need(+(await p.inputValue(".slider:has-text('Up and down') input")) > +before + 15, "dragging did not move it");
  await p.context().close();
});
await test("keyboard: tabs, slider, escape", async () => {
  const p = await page(DESK);
  await open(p, "pole");
  await p.focus("#tab-measure");
  await p.keyboard.press("ArrowRight");
  need((await p.getAttribute("#tab-numbers", "aria-selected")) === "true", "arrow key");
  need(await p.evaluate(() => document.activeElement.id === "tab-numbers"), "focus follows");
  await p.keyboard.press("ArrowLeft");
  await p.click(".tool:has-text('Edge')");
  await p.waitForSelector(".hint");
  await p.keyboard.press("Escape");
  need(!(await p.$(".hint")), "escape cancels");
  await p.context().close();
});

console.log("site");
await test("method page", async () => {
  for (const o of [DESK, PHONE]) {
    const p = await page(o);
    await p.goto(`${BASE}method.html`);
    await p.waitForSelector("[data-chart=samples] svg");
    need(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "sideways scroll");
    need(await p.evaluate(() => [...document.images].every((i) => i.naturalWidth > 0)), "image missing");
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/method-${o.viewport.width}.png`, fullPage: true });
    await p.context().close();
  }
});
await test("works offline after the first visit", async () => {
  const p = await page({ ...DESK, sw: true });
  await open(p, "pole");
  await p.evaluate(() => navigator.serviceWorker.ready);
  await p.reload();
  await p.waitForSelector(".big", { timeout: 60000 });
  await p.context().setOffline(true);
  await p.reload();
  await p.waitForSelector(".big", { timeout: 60000 });
  await p.context().close();
});

await browser.close();
srv?.kill();
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
