import { chromium } from "playwright";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const outDir = process.argv[2] || path.join(root, "..", "screenshots");
const prefix = process.argv[3] || "";
const onlyFilter = process.env.VITALCTL_SHOTS?.split(",").filter(Boolean);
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

async function waitForCharts(page) {
  await page.waitForFunction(
    () => {
      const curves = document.querySelectorAll(".recharts-line-curve, .recharts-bar-rectangle");
      return curves.length >= 2;
    },
    { timeout: 15000 },
  ).catch(() => undefined);
  await page.waitForTimeout(300);
}

const browser = await chromium.launch();
for (const vp of viewports) {
  const context = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  for (const route of routes) {
    const key = `${route.name}-${vp.tag}`;
    if (onlyFilter?.length && !onlyFilter.includes(key)) continue;

    const url = new URL(route.path, baseUrl).href;
    await page.goto(url, { waitUntil: "networkidle", timeout: 30000 });
    if (route.name === "biometrics") {
      await waitForCharts(page);
    } else {
      await page.waitForTimeout(600);
    }
    const file = path.join(outDir, `${prefix}${key}.png`);
    await page.screenshot({ path: file, fullPage: true });
    console.log("wrote", file);
  }
  await context.close();
}
await browser.close();