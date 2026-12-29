#!/usr/bin/env node
import { isLoopbackHost, loadConfig } from "./config.js";
import { createRuntime } from "./runtime.js";
import { startServer } from "./server.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const runtime = await createRuntime(config);
  const started = await startServer(runtime);
  const url = `http://${config.host}:${config.port}`;
  console.log(`vitalctl listening on ${url}`);
  console.log(`dashboard=${url}/vitalctl`);
  console.log(`adapter=${config.adapter} demo=${config.demo} db=${config.dbPath}`);
  console.log(`whoop=${config.whoopDir}`);
  console.log(`status=${config.statusFile}`);
  if (!isLoopbackHost(config.host) && !config.authToken) {
    console.warn(
      `[SECURITY WARNING] vitalctl is bound to ${config.host} without VITALCTL_AUTH_TOKEN. Set VITALCTL_AUTH_TOKEN whenever exposing beyond 127.0.0.1.`,
    );
  }

  const shutdown = async () => {
    await started.close();
    runtime.db.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
