/** Re-creates the pictures in the docs, the share image and the PNG icons from the running app. Needs `npm run dev`. */
import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";

const BASE = process.env.BASE ?? "http://localhost:5267/";
const b = await chromium.launch({ channel: "chrome", args: ["--ignore-gpu-blocklist"] });
const BARE = `.view-tools,.film,.fit,.top,.side{display:none!important}#app,.work{display:block!important}.stage{height:100vh!important;position:relative!important}`;

async function shot(out, { at, size, js, css, phone }) {
  const p = await b.newPage({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: phone ? 2 : 1, isMobile: !!phone, hasTouch: !!phone });
  await p.goto(`${BASE}#${at}`);
  await p.waitForSelector(".fit");
  if (css) await p.addStyleTag({ content: css });
  await p.waitForTimeout(1200);
  if (js) await p.evaluate(js);
  await p.waitForTimeout(2600);
  await p.screenshot({ path: out, type: "jpeg", quality: 86 });
  await p.close();
  console.log(out);
}
const click = (s) => `document.querySelector(${JSON.stringify(s)}).click()`;

await shot("public/img/space.jpg", { at: "pole", size: [1440, 810], css: BARE, js: click(".three") });
await shot("public/og.jpg", { at: "pole", size: [1200, 630], css: BARE });
await shot("docs/img/measure.jpg", { at: "pole", size: [1440, 900] });
await shot("docs/img/space.jpg", { at: "desk", size: [1440, 900], js: `${click(".three")};${click("#tab-design")}` });
await shot("docs/img/phone-wall.jpg", { at: "wall", size: [390, 844], phone: true });
await shot("docs/img/phone-make.jpg", { at: "pole", size: [390, 844], phone: true, js: click("#tab-make") });
await shot("docs/img/phone-desk.jpg", { at: "desk", size: [390, 844], phone: true, js: click("#tab-design") });

const p = await b.newPage(), icon = readFileSync("public/icon.svg").toString("base64");
for (const s of [192, 512]) {
  await p.setViewportSize({ width: s, height: s });
  await p.setContent(`<body style="margin:0;background:#0f3d37"><img src="data:image/svg+xml;base64,${icon}" width="${s}" height="${s}">`);
  await p.waitForTimeout(200);
  await p.screenshot({ path: `public/icon-${s}.png` });
}
await b.close();
