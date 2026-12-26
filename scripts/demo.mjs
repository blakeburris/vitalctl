import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const coreDist = path.join(root, "core", "dist", "index.js");
const webDist = path.join(root, "web", "dist", "index.html");

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: "inherit", shell: false });
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${command} ${args.join(" ")} failed`))));
  });
}

if (!fs.existsSync(path.join(root, "demo", "physiological_cycles.csv"))) {
  await run("node", ["scripts/generate-demo-csv.mjs"]);
}
if (!fs.existsSync(path.join(root, "web", "public", "icons", "icon-192.png"))) {
  await run("node", ["scripts/generate-icons.mjs"]);
}
if (!fs.existsSync(coreDist) || !fs.existsSync(webDist)) {
  await run("npm", ["run", "build"]);
}

const child = spawn("node", [coreDist, "--demo"], {
  cwd: root,
  stdio: "inherit",
  env: {
    ...process.env,
    VITALCTL_DEMO: "1",
    VITALCTL_ADAPTER: process.env.VITALCTL_ADAPTER || "mock",
    VITALCTL_HOST: process.env.VITALCTL_HOST || "127.0.0.1",
    VITALCTL_PORT: process.env.VITALCTL_PORT || "4789",
  },
});

child.on("exit", (code) => process.exit(code ?? 0));
