import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { HealthDb } from "../src/db/client.js";
import { migrate } from "../src/db/migrate.js";
import { MockPodAdapter } from "../src/adapters/mock.js";
import type { PodAdapter } from "../src/adapters/types.js";
import { PodService } from "../src/pod-service.js";
import { CurveScheduler } from "../src/scheduler.js";
import type { Runtime } from "../src/runtime.js";
import type { VitalctlConfig } from "../src/config.js";

export function tempDir(prefix = "vitalctl-"): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function openTestDb(): { db: HealthDb; dir: string } {
  const dir = tempDir();
  const db = new HealthDb(path.join(dir, "health.db"));
  migrate(db);
  return { db, dir };
}

export function testConfig(dir: string, overrides: Partial<VitalctlConfig> = {}): VitalctlConfig {
  return {
    demo: true,
    host: "127.0.0.1",
    port: 0,
    adapter: "mock",
    whoopDir: dir,
    statusFile: path.join(dir, "status.json"),
    dbPath: path.join(dir, "health.db"),
    webDist: path.join(dir, "web"),
    freesleepUrl: "http://127.0.0.1:3000",
    eightctlBin: "eightctl",
    mcpHttp: true,
    corsOrigins: [],
    authToken: null,
    alertDesktop: false,
    alertWebhookUrl: null,
    repoRoot: dir,
    ...overrides,
  };
}

export function testRuntime(
  db: HealthDb,
  config: VitalctlConfig,
  adapter: PodAdapter = new MockPodAdapter(),
): Runtime {
  const pod = new PodService({ config, db, adapter });
  const scheduler = new CurveScheduler({ db, adapter, config, pod, intervalMs: 60_000 });
  return { config, db, adapter, pod, scheduler };
}
