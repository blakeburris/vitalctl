#!/usr/bin/env node
import { loadConfig } from "./config.js";
import { createRuntime } from "./runtime.js";
import { runDoctor } from "./system.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const runtime = await createRuntime(config);
  try {
    const report = await runDoctor(runtime);
    console.log(`vitalctl doctor (${report.checkedAt})`);
    for (const check of report.checks) {
      const icon = check.status === "ok" ? "OK  " : check.status === "warn" ? "WARN" : "ERR ";
      console.log(`  [${icon}] ${check.label}: ${check.detail}`);
    }
    process.exitCode = report.ok ? 0 : 1;
  } finally {
    runtime.db.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
