import { chromium } from "playwright";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const outDir = process.argv[2] || path.join(root, "..", "screenshots");
const prefix = process.argv[3] || "";
const baseUrl = process.env.VITALCTL_URL || "http://127.0.0.1:4789/vitalctl/";

const routes = [
  { name: "mattress", path: "" },
  { name: "checklist", path: "checklist" },
  { name: "biometrics", path: "biometrics" },
];

const viewports = [
  { tag: "desktop", width: 1440, height: 900 },
  { tag: "mobile", width: 390, height: 844 },
];

const browser = await chromium.launch();
for (const vp of viewports) {
  const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
  const page = await context.newPage();
  for (const route of routes) {
    const url = new URL(route.path, baseUrl).href;
    await page.goto(url, { waitUntil: "networkidle", timeout: 30000 });
    await page.waitForTimeout(800);
    const file = path.join(outDir, `${prefix}${route.name}-${vp.tag}.png`);
    await page.screenshot({ path: file, fullPage: true });
    console.log("wrote", file);
  }
  await context.close();
}
await browser.close();