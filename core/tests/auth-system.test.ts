import fs from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { startServer, type StartedServer } from "../src/server.js";
import { createDatabaseBackup, exportAllData, runDoctor } from "../src/system.js";
import { openTestDb, testConfig, testRuntime } from "./helpers.js";

describe("auth token enforcement, doctor, backup, and data export", () => {
  let started: StartedServer | undefined;
  let closeDb: (() => void) | undefined;

  afterEach(async () => {
    if (started) await started.close();
    closeDb?.();
    started = undefined;
    closeDb = undefined;
  });

  it("blocks unauthenticated requests (including requests with no Origin header) when VITALCTL_AUTH_TOKEN is set", async () => {
    const { db, dir } = openTestDb();
    closeDb = () => db.close();
    const token = "super-secret-lan-token-123";
    const config = testConfig(dir, { port: 0, authToken: token });
    const runtime = testRuntime(db, config);
    started = await startServer(runtime);
    const addr = started.server.address();
    if (!addr || typeof addr === "string") throw new Error("failed to bind");
    const base = `http://127.0.0.1:${addr.port}`;

    // /api/health reports authRequired=true and authenticated=false without leaking Pod state.
    const health = (await (await fetch(`${base}/api/health`)).json()) as {
      ok: boolean;
      authRequired: boolean;
      authenticated: boolean;
    };
    expect(health.ok).toBe(true);
    expect(health.authRequired).toBe(true);
    expect(health.authenticated).toBe(false);

    // No Origin header + no token -> 401 on both API and MCP.
    expect((await fetch(`${base}/api/pod/status`)).status).toBe(401);
    expect(
      (
        await fetch(`${base}/api/pod/temp`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ level: -20 }),
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await fetch(`${base}/mcp`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
        })
      ).status,
    ).toBe(401);

    // Wrong token -> 401.
    expect(
      (
        await fetch(`${base}/api/pod/status`, {
          headers: { authorization: "Bearer wrong-token" },
        })
      ).status,
    ).toBe(401);

    // Valid Bearer token -> 200.
    const authed = await fetch(`${base}/api/pod/status`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(authed.ok).toBe(true);

    // Login endpoint sets HttpOnly cookie that grants access.
    const login = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token }),
    });
    expect(login.ok).toBe(true);
    const cookie = login.headers.get("set-cookie");
    expect(cookie).toContain("vitalctl_token=");
    expect(cookie).toContain("HttpOnly");

    const viaCookie = await fetch(`${base}/api/pod/status`, {
      headers: { cookie: cookie!.split(";")[0] },
    });
    expect(viaCookie.ok).toBe(true);
  });

  it("runs doctor diagnostics, creates WAL-checkpointed backups, and exports portable JSON", async () => {
    const { db, dir } = openTestDb();
    closeDb = () => db.close();
    const config = testConfig(dir, { host: "0.0.0.0", authToken: null });
    const runtime = testRuntime(db, config);

    const backup = createDatabaseBackup(db, 3);
    expect(fs.existsSync(backup.path)).toBe(true);
    expect(backup.sizeBytes).toBeGreaterThan(0);

    const report = await runDoctor(runtime);
    expect(report.ok).toBe(true);
    const secCheck = report.checks.find((c) => c.id === "security");
    expect(secCheck?.status).toBe("warn");
    const dbCheck = report.checks.find((c) => c.id === "database");
    expect(dbCheck?.status).toBe("ok");

    const bundle = exportAllData(db);
    expect(bundle.schemaVersion).toBe("vitalctl-export-v1");
    expect(Array.isArray(bundle.checklist_items)).toBe(true);
    expect(bundle.schedule.mode).toBe("solo");
  });
});
