import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startServer, type StartedServer } from "../src/server.js";
import { openTestDb, testConfig, testRuntime } from "./helpers.js";

describe("HTTP API", () => {
  let started: StartedServer | undefined;
  let closeDb: (() => void) | undefined;

  afterEach(async () => {
    if (started) await started.close();
    closeDb?.();
    started = undefined;
    closeDb = undefined;
  });

  async function boot() {
    const { db, dir } = openTestDb();
    closeDb = () => db.close();
    const config = testConfig(dir, { port: 0 });
    const runtime = testRuntime(db, config);
    started = await startServer(runtime);
    const address = started.server.address();
    if (!address || typeof address === "string") {
      throw new Error("server did not bind");
    }
    return { base: `http://127.0.0.1:${address.port}`, dir, db };
  }

  it("controls the mock pod and writes status.json", async () => {
    const { base, dir } = await boot();
    const on = await fetch(`${base}/api/pod/on`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ side: "solo" }),
    });
    expect(on.ok).toBe(true);

    const temp = await fetch(`${base}/api/pod/temp`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ level: -22, side: "solo" }),
    });
    const body = (await temp.json()) as { level: number; powered: boolean };
    expect(body.level).toBe(-22);
    expect(body.powered).toBe(true);

    const statusPath = path.join(dir, "status.json");
    expect(fs.existsSync(statusPath)).toBe(true);
    const status = JSON.parse(fs.readFileSync(statusPath, "utf8")) as { level: number };
    expect(status.level).toBe(-22);
  });

  it("serves checklist and schedule endpoints", async () => {
    const { base } = await boot();
    const checklist = await fetch(`${base}/api/checklist?date=2026-12-02`);
    const day = (await checklist.json()) as { items: Array<{ name: string }> };
    expect(day.items.length).toBeGreaterThan(0);

    const pause = await fetch(`${base}/api/schedule/pause`, { method: "POST" });
    const paused = (await pause.json()) as { paused: boolean };
    expect(paused.paused).toBe(true);

    const health = await fetch(`${base}/api/health`);
    expect(health.ok).toBe(true);

    const mcp = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    const listed = (await mcp.json()) as { result: { tools: unknown[] } };
    expect(listed.result.tools.length).toBe(8);
  });

  it("redirects the portal to /vitalctl and keeps /api available", async () => {
    const { db, dir } = openTestDb();
    closeDb = () => db.close();
    const webDist = path.join(dir, "web");
    fs.mkdirSync(webDist, { recursive: true });
    fs.writeFileSync(path.join(webDist, "index.html"), "<!doctype html><title>vitalctl portal</title>");
    fs.writeFileSync(path.join(webDist, "favicon.svg"), "<svg xmlns='http://www.w3.org/2000/svg'></svg>");
    const config = testConfig(dir, { port: 0, webDist });
    const runtime = testRuntime(db, config);
    started = await startServer(runtime);
    const address = started.server.address();
    if (!address || typeof address === "string") {
      throw new Error("server did not bind");
    }
    const base = `http://127.0.0.1:${address.port}`;

    const root = await fetch(`${base}/`, { redirect: "manual" });
    expect(root.status).toBe(302);
    expect(root.headers.get("location")).toBe("/vitalctl");

    const legacyMattress = await fetch(`${base}/mattress`, { redirect: "manual" });
    expect(legacyMattress.status).toBe(302);
    expect(legacyMattress.headers.get("location")).toBe("/vitalctl");

    const legacyChecklist = await fetch(`${base}/checklist`, { redirect: "manual" });
    expect(legacyChecklist.headers.get("location")).toBe("/vitalctl/checklist");

    const legacyBiometrics = await fetch(`${base}/biometrics`, { redirect: "manual" });
    expect(legacyBiometrics.headers.get("location")).toBe("/vitalctl/biometrics");

    const portal = await fetch(`${base}/vitalctl`);
    expect(portal.ok).toBe(true);
    expect(await portal.text()).toContain("vitalctl portal");

    const checklist = await fetch(`${base}/vitalctl/checklist`);
    expect(checklist.ok).toBe(true);
    expect(await checklist.text()).toContain("vitalctl portal");

    const icon = await fetch(`${base}/vitalctl/favicon.svg`);
    expect(icon.ok).toBe(true);

    const health = await fetch(`${base}/api/health`);
    expect(health.ok).toBe(true);
  });
});
