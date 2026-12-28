import { describe, expect, it } from "vitest";
import { MockPodAdapter } from "../src/adapters/mock.js";
import {
  profileFor,
  resolveActivePoint,
  resolveNextPoint,
  setPaused,
} from "../src/db/schedule.js";
import { CurveScheduler } from "../src/scheduler.js";
import { openTestDb, testConfig } from "./helpers.js";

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
});
