import type { VitalctlConfig } from "./config.js";
import { HealthDb } from "./db/client.js";
import { migrate } from "./db/migrate.js";
import { importWhoopDir } from "./db/whoop-import.js";
import { seedDemoCompletions } from "./db/checklist.js";
import { createAdapter, type PodAdapter } from "./adapters/index.js";
import { PodService } from "./pod-service.js";
import { CurveScheduler } from "./scheduler.js";

export interface Runtime {
  config: VitalctlConfig;
  db: HealthDb;
  adapter: PodAdapter;
  pod: PodService;
  scheduler: CurveScheduler;
}

export async function createRuntime(config: VitalctlConfig): Promise<Runtime> {
  const db = new HealthDb(config.dbPath);
  migrate(db);
  importWhoopDir(db, config.whoopDir);
  if (config.demo) {
    seedDemoCompletions(db);
  }
  const adapter = createAdapter(config);
  const pod = new PodService({ config, db, adapter });
  const scheduler = new CurveScheduler({ db, adapter, config, pod });
  return { config, db, adapter, pod, scheduler };
}
