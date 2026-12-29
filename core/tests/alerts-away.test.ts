import { afterEach, describe, expect, it } from "vitest";
import { MockPodAdapter } from "../src/adapters/mock.js";
import type { PodAdapter, PodStatus } from "../src/adapters/types.js";
import type { PodSide } from "../src/config.js";
import { listAlerts } from "../src/alerts.js";
import { getScheduleState } from "../src/db/schedule.js";
import { startServer, type StartedServer } from "../src/server.js";
import { openTestDb, testConfig, testRuntime } from "./helpers.js";

describe("away mode and post-stage verification alerts", () => {
  let started: StartedServer | undefined;
  let closeDb: (() => void) | undefined;

  afterEach(async () => {
    if (started) await started.close();
    closeDb?.();
    started = undefined;
    closeDb = undefined;
  });

  it("blocks every overnight stage while away and auto-resumes after awayUntil expires", async () => {
    const { db, dir } = openTestDb();
    closeDb = () => db.close();
    const runtime = testRuntime(db, testConfig(dir));

    await runtime.pod.setTemp(20, "solo", "api");
    await runtime.pod.setAway("2026-12-04T12:00:00.000Z", { powerOff: true });

    // Power-off happened immediately when enabling Away.
    expect((await runtime.adapter.status("solo")).powered).toBe(false);

    // Every stage across multiple nights is blocked while away.
    const stageTimes = [
      "2026-12-02T21:45:00.000Z",
      "2026-12-02T23:15:00.000Z",
      "2026-12-03T06:15:00.000Z",
      "2026-12-03T23:15:00.000Z",
    ];
    for (const iso of stageTimes) {
      const tick = await runtime.scheduler.tick(new Date(iso));
      expect(tick.skipped).toBe(true);
      expect(tick.reason).toBe("away");
      expect((await runtime.adapter.status("solo")).powered).toBe(false);
    }

    // After awayUntil passes, away clears automatically and the next stage runs & verifies.
    const resumed = await runtime.scheduler.tick(new Date("2026-12-04T23:15:00"));
    expect(resumed.applied).toBe(true);
    expect(resumed.verified).toBe(true);
    expect(getScheduleState(db).awayUntil).toBeNull();
    expect((await runtime.adapter.status("solo")).powered).toBe(true);
  });

  it("raises a deduplicated alert if post-stage Pod status disagrees with the commanded stage", async () => {
    const { db, dir } = openTestDb();
    closeDb = () => db.close();
    const inner = new MockPodAdapter();
    let driftEnabled = true;

    const driftingAdapter: PodAdapter = {
      name: "drifting-mock",
      async status(side: PodSide): Promise<PodStatus> {
        const st = await inner.status(side);
        if (driftEnabled) {
          // Simulate Pod silently ignoring setTemp (still off at level 0).
          return { ...st, powered: false, level: 0, targetLevel: 0 };
        }
        return st;
      },
      powerOn: (side) => inner.powerOn(side),
      powerOff: (side) => inner.powerOff(side),
      setTemp: (level, side) => inner.setTemp(level, side),
    };

    const runtime = testRuntime(db, testConfig(dir), driftingAdapter);
    const t1 = new Date("2026-12-02T23:15:00");
    const first = await runtime.scheduler.tick(t1);
    expect(first.applied).toBe(false);
    expect(first.verified).toBe(false);
    expect(first.reason).toContain("Expected powered=true level=-35");

    // Not marked applied when verification failed.
    expect(getScheduleState(db).lastAppliedPoint).toBeNull();

    // A second tick 10 minutes later deduplicates rather than creating a duplicate alert.
    const second = await runtime.scheduler.tick(new Date("2026-12-02T23:25:00"));
    expect(second.applied).toBe(false);

    const active = listAlerts(db, { activeOnly: true });
    expect(active.length).toBe(1);
    expect(active[0].kind).toBe("stage-verify-failed");

    // Once the Pod accepts and confirms the stage, the alert auto-resolves.
    driftEnabled = false;
    const recovered = await runtime.scheduler.tick(new Date("2026-12-02T23:30:00"));
    expect(recovered.applied).toBe(true);
    expect(recovered.verified).toBe(true);
    expect(listAlerts(db, { activeOnly: true }).length).toBe(0);
  });

  it("exposes Away mode and alert acknowledgment over HTTP", async () => {
    const { db, dir } = openTestDb();
    closeDb = () => db.close();
    const config = testConfig(dir, { port: 0 });
    const runtime = testRuntime(db, config);
    started = await startServer(runtime);
    const addr = started.server.address();
    if (!addr || typeof addr === "string") throw new Error("failed to bind");
    const base = `http://127.0.0.1:${addr.port}`;

    const setRes = await fetch(`${base}/api/schedule/away`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ until: "2026-12-29T18:00:00.000Z" }),
    });
    expect(setRes.ok).toBe(true);
    const awayState = (await setRes.json()) as { awayUntil: string | null };
    expect(awayState.awayUntil).toBe("2026-12-29T18:00:00.000Z");

    const delRes = await fetch(`${base}/api/schedule/away`, { method: "DELETE" });
    expect(delRes.ok).toBe(true);
    expect(((await delRes.json()) as { awayUntil: string | null }).awayUntil).toBeNull();

    const alertsRes = await fetch(`${base}/api/alerts?active=1`);
    expect(alertsRes.ok).toBe(true);
    expect(Array.isArray(await alertsRes.json())).toBe(true);
  });
});
