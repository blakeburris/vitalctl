#!/usr/bin/env node
import { loadConfig } from "./config.js";
import { createRuntime } from "./runtime.js";
import { runStdioMcp } from "./mcp.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const runtime = await createRuntime(config);
  await runStdioMcp(runtime);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
