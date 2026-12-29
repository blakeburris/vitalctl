import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export type AdapterName = "eightctl" | "freesleep" | "mock";
export type PodSide = "left" | "right" | "solo";

export interface VitalctlConfig {
  demo: boolean;
  host: string;
  port: number;
  adapter: AdapterName;
  whoopDir: string;
  statusFile: string;
  dbPath: string;
  webDist: string;
  freesleepUrl: string;
  eightctlBin: string;
  mcpHttp: boolean;
  corsOrigins: string[];
  authToken: string | null;
  alertDesktop: boolean;
  alertWebhookUrl: string | null;
  repoRoot: string;
}

export function isLoopbackHost(host: string): boolean {
  const clean = host.trim().toLowerCase();
  return clean === "127.0.0.1" || clean === "localhost" || clean === "::1" || clean === "[::1]";
}

function expandHome(input: string): string {
  if (input.startsWith("~/")) {
    return path.join(os.homedir(), input.slice(2));
  }
  if (input === "~") {
    return os.homedir();
  }
  return input;
}

function envFlag(name: string): boolean {
  const value = process.env[name];
  return value === "1" || value === "true" || value === "yes";
}

export function repoRootFrom(metaUrl: string): string {
  const here = path.dirname(fileURLToPath(metaUrl));
  // src/ or dist/ -> core/ -> repo root
  return path.resolve(here, "..", "..");
}

export function loadConfig(overrides: Partial<VitalctlConfig> = {}): VitalctlConfig {
  const demo =
    overrides.demo ??
    (envFlag("VITALCTL_DEMO") || process.argv.includes("--demo"));
  const repoRoot = overrides.repoRoot ?? repoRootFrom(import.meta.url);
  const defaultWhoop = expandHome("~/Health/strap/whoop-export");
  const demoWhoop = path.join(repoRoot, "demo");
  const requestedWhoop = process.env.VITALCTL_WHOOP_DIR
    ? expandHome(process.env.VITALCTL_WHOOP_DIR)
    : defaultWhoop;

  let whoopDir = requestedWhoop;
  if (demo && (!process.env.VITALCTL_WHOOP_DIR || !fs.existsSync(requestedWhoop)) && fs.existsSync(demoWhoop)) {
    whoopDir = demoWhoop;
  }

  const adapterEnv = (process.env.VITALCTL_ADAPTER || "").toLowerCase();
  let adapter: AdapterName = "eightctl";
  if (adapterEnv === "mock" || adapterEnv === "freesleep" || adapterEnv === "eightctl") {
    adapter = adapterEnv;
  } else if (demo) {
    adapter = "mock";
  }

  const dataRoot = demo
    ? path.join(repoRoot, ".demo")
    : expandHome("~/Health/strap");

  const rawPort = process.env.VITALCTL_PORT;
  const parsedPort = rawPort === undefined || rawPort === "" ? 4789 : Number(rawPort);
  if (!Number.isInteger(parsedPort) || parsedPort < 0 || parsedPort > 65535) {
    throw new Error(`Invalid VITALCTL_PORT: ${rawPort}`);
  }

  const corsOrigins = (process.env.VITALCTL_CORS_ORIGINS || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  const config: VitalctlConfig = {
    demo,
    host: process.env.VITALCTL_HOST || "127.0.0.1",
    port: parsedPort,
    adapter,
    whoopDir,
    statusFile: process.env.VITALCTL_STATUS_FILE
      ? expandHome(process.env.VITALCTL_STATUS_FILE)
      : path.join(dataRoot, "status.json"),
    dbPath: process.env.VITALCTL_DB
      ? expandHome(process.env.VITALCTL_DB)
      : path.join(dataRoot, "health.db"),
    webDist: process.env.VITALCTL_WEB_DIST
      ? expandHome(process.env.VITALCTL_WEB_DIST)
      : path.join(repoRoot, "web", "dist"),
    freesleepUrl:
      process.env.VITALCTL_FREESLEEP_URL || "http://pod-ip:3000",
    eightctlBin: process.env.VITALCTL_EIGHTCTL_BIN || "eightctl",
    mcpHttp: process.env.VITALCTL_MCP_HTTP !== "0",
    corsOrigins,
    authToken: process.env.VITALCTL_AUTH_TOKEN?.trim() || null,
    alertDesktop: envFlag("VITALCTL_ALERT_DESKTOP"),
    alertWebhookUrl: process.env.VITALCTL_ALERT_WEBHOOK_URL?.trim() || null,
    repoRoot,
  };

  return { ...config, ...overrides };
}

export function ensureParentDir(filePath: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}
