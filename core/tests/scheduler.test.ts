import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MockPodAdapter } from "../src/adapters/mock.js";
import type { PodAdapter, PodStatus } from "../src/adapters/types.js";
import type { PodSide } from "../src/config.js";
import {
  getScheduleState,
  profileFor,
  resolveActivePoint,
  resolveNextPoint,
  setPaused,
  setScheduledSide,
} from "../src/db/schedule.js";
import { CurveScheduler } from "../src/scheduler.js";
import { openTestDb, testConfig, testRuntime } from "./helpers.js";

describe("overnight curve scheduler", () => {
  it("resolves the overnight wrap-around stage", () => {
    const points = [
      { time: "21:30", level: 25 },
      { time: "23:00", level: -35 },
      { time: "06:00", level: 15 },
    ];
    expect(resolveActivePoint(points, new Date("2026-12-02T02:00:00"))?.time).toBe("23:00");
    expect(resolveActivePoint(points, new Date("2026-12-02T22:00:00"))?.time).toBe("21:30");
    expect(resolveActivePoint(points, new Date("2026-12-02T07:00:00"))?.time).toBe("06:00");
    expect(resolveActivePoint(points, new Date("2026-12-02T14:00:00"))).toBeNull();
    expect(resolveNextPoint(points, new Date("2026-12-02T14:00:00"))?.time).toBe("21:30");
    expect(resolveNextPoint(points, new Date("2026-12-02T22:00:00"))?.time).toBe("23:00");
    expect(resolveNextPoint(points, new Date("2026-12-02T23:30:00"))?.time).toBe("06:00");
  });

  it("uses the weekend profile on Saturday and Sunday morning", () => {
    expect(profileFor(new Date("2026-12-05T22:00:00"))).toBe("weekend");
    expect(profileFor(new Date("2026-12-07T08:00:00"))).toBe("weekend");
    expect(profileFor(new Date("2026-12-02T22:00:00"))).toBe("weekday");
  });

  it("applies the active curve point through the mock adapter", async () => {
    const { db, dir } = openTestDb();
    const adapter = new MockPodAdapter();
    const scheduler = new CurveScheduler({
      db,
      adapter,
      config: testConfig(dir),
      now: () => new Date("2026-12-02T23:15:00"),
    });
    const result = await scheduler.tick(new Date("2026-12-02T23:15:00"));
    expect(result.applied).toBe(true);
    expect(result.point?.level).toBe(-35);
    const status = await adapter.status("solo");
    expect(status.level).toBe(-35);
    expect(status.powered).toBe(true);
    db.close();
  });

  it("does not apply temperatures while paused", async () => {
    const { db, dir } = openTestDb();
    setPaused(db, true);
    const adapter = new MockPodAdapter();
    const scheduler = new CurveScheduler({
      db,
      adapter,
      config: testConfig(dir),
    });
    const result = await scheduler.tick(new Date("2026-12-02T23:15:00"));
    expect(result.skipped).toBe(true);
    expect(result.reason).toBe("paused");
    const status = await adapter.status("solo");
    expect(status.powered).toBe(false);
    db.close();
  });

  it("does not move the scheduled side when adjusting or viewing another side", async () => {
    const { db, dir } = openTestDb();
    const runtime = testRuntime(db, testConfig(dir));
    setScheduledSide(db, "left");

    // View and manually adjust partner's side ("right").
    runtime.pod.setSide("right");
    await runtime.pod.setTemp(18, "right", "api");
    await runtime.pod.setPower(false, "right", "api");

    const state = getScheduleState(db);
    expect(state.activeSide).toBe("right");
    expect(state.scheduledSide).toBe("left");

    // Next overnight tick must still target "left", NOT "right".
    const tick = await runtime.scheduler.tick(new Date("2026-12-02T23:15:00"));
    expect(tick.applied).toBe(true);
    expect(tick.side).toBe("left");

    const left = await runtime.adapter.status("left");
    const right = await runtime.adapter.status("right");
    expect(left.powered).toBe(true);
    expect(left.level).toBe(-35);
    expect(right.powered).toBe(false);
    expect(right.level).toBe(18);
    db.close();
  });

  it("serializes manual commands and scheduler ticks through one queue and preserves enriched status.json", async () => {
    const { db, dir } = openTestDb();
    const inner = new MockPodAdapter();
    let inFlight = 0;
    let maxInFlight = 0;

    const slowAdapter: PodAdapter = {
      name: "slow-mock",
      async status(side: PodSide): Promise<PodStatus> {
        return inner.status(side);
      },
      async powerOn(side: PodSide): Promise<PodStatus> {
        return inner.powerOn(side);
      },
      async powerOff(side: PodSide): Promise<PodStatus> {
        return inner.powerOff(side);
      },
      async setTemp(level: number, side: PodSide): Promise<PodStatus> {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 35));
        const res = await inner.setTemp(level, side);
        inFlight -= 1;
        return res;
      },
    };

    const config = testConfig(dir);
    const runtime = testRuntime(db, config, slowAdapter);

    // Fire a manual command and a scheduler tick simultaneously.
    await Promise.all([
      runtime.pod.setTemp(10, "solo", "api"),
      runtime.scheduler.tick(new Date("2026-12-02T23:15:00")),
    ]);

    expect(maxInFlight).toBe(1);
    const statusFile = JSON.parse(fs.readFileSync(path.join(dir, "status.json"), "utf8")) as {
      level: number;
      checklist?: { total: number };
      scheduledSide?: string;
    };
    expect(statusFile.level).toBe(-35);
    expect(statusFile.scheduledSide).toBe("solo");
    expect(statusFile.checklist?.total).toBeGreaterThan(0);
    db.close();
  });
});
