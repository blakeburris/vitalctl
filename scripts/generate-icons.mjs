import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const svgSource = path.join(root, "web", "public", "favicon.svg");
const webIcons = path.join(root, "web", "public", "icons");
const pluginDir = path.join(root, "omarchy-plugin");

if (!fs.existsSync(svgSource)) {
  throw new Error(`Missing brand icon: ${svgSource}`);
}

fs.mkdirSync(webIcons, { recursive: true });
fs.copyFileSync(svgSource, path.join(webIcons, "icon.svg"));
fs.copyFileSync(svgSource, path.join(pluginDir, "icon.svg"));

function rasterize(size, dest) {
  const result = spawnSync("rsvg-convert", ["-w", String(size), "-h", String(size), svgSource, "-o", dest], {
    encoding: "utf8",
  });
  if (result.status === 0) return true;
  return false;
}

const wrote192 = rasterize(192, path.join(webIcons, "icon-192.png"));
const wrote512 = rasterize(512, path.join(webIcons, "icon-512.png"));
const wrotePlugin = rasterize(32, path.join(pluginDir, "icon.png"));

if (!wrote192 || !wrote512 || !wrotePlugin) {
  if (
    fs.existsSync(path.join(webIcons, "icon-192.png")) &&
    fs.existsSync(path.join(webIcons, "icon-512.png")) &&
    fs.existsSync(path.join(pluginDir, "icon.png"))
  ) {
    console.log("rsvg-convert unavailable; kept existing PNG icons");
  } else {
    throw new Error("rsvg-convert is required to generate PNG icons from favicon.svg");
  }
} else {
  console.log("wrote vitalctl brand icons");
}
