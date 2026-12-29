import { afterEach, describe, expect, it } from "vitest";
import {
  getScheduleState,
  getZoneState,
  replaceProfilePoints,
  setAwayUntil,
  setPaused,
  setScheduleMode,
} from "../src/db/schedule.js";
import { startServer, type StartedServer } from "../src/server.js";
import { openTestDb, testConfig, testRuntime } from "./helpers.js";

describe("dual-zone independent schedules", () => {
  let started: StartedServer | undefined;
  let closeDb: (() => void) | undefined;

  afterEach(async () => {
    if (started) await started.close();
    closeDb?.();
    started = undefined;
    closeDb = undefined;
  });

  it("runs independent curves for left and right concurrently in dual mode", async () => {
    const { db, dir } = openTestDb();
    closeDb = () => db.close();
    const runtime = testRuntime(db, testConfig(dir));

    setScheduleMode(db, "dual");
    replaceProfilePoints(
      db,
      "weekday",
      [
        { time: "21:30", level: -10, label: "Left cool start" },
        { time: "23:00", level: -40, label: "Left deep cool" },
      ],
      "left",
    );
    replaceProfilePoints(
      db,
      "weekday",
      [
        { time: "21:30", level: 20, label: "Right warm start" },
        { time: "23:00", level: 12, label: "Right cozy" },
      ],
      "right",
    );

    const tick = await runtime.scheduler.tick(new Date("2026-12-02T23:15:00"));
    expect(tick.zones?.left?.applied).toBe(true);
    expect(tick.zones?.right?.applied).toBe(true);

    const leftStatus = await runtime.adapter.status("left");
    const rightStatus = await runtime.adapter.status("right");
    expect(leftStatus.powered).toBe(true);
    expect(leftStatus.level).toBe(-40);
    expect(rightStatus.powered).toBe(true);
    expect(rightStatus.level).toBe(12);

    // Last-applied state is tracked per zone.
    expect(getZoneState(db, "left").lastAppliedLevel).toBe(-40);
    expect(getZoneState(db, "right").lastAppliedLevel).toBe(12);
    expect(getZoneState(db, "solo").lastAppliedLevel).toBeNull();
  });

  it("isolates pause and away per zone in dual mode", async () => {
    const { db, dir } = openTestDb();
    closeDb = () => db.close();
    const runtime = testRuntime(db, testConfig(dir));

    setScheduleMode(db, "dual");
    setPaused(db, true, "left");
    setAwayUntil(db, "2026-12-05T12:00:00.000Z", "right");

    const bothBlocked = await runtime.scheduler.tick(new Date("2026-12-02T23:15:00"));
    expect(bothBlocked.zones?.left?.skipped).toBe(true);
    expect(bothBlocked.zones?.left?.reason).toBe("paused");
    expect(bothBlocked.zones?.right?.skipped).toBe(true);
    expect(bothBlocked.zones?.right?.reason).toBe("away");

    // Resuming left runs left only while right remains away.
    setPaused(db, false, "left");
    const leftOnly = await runtime.scheduler.tick(new Date("2026-12-02T23:20:00"));
    expect(leftOnly.zones?.left?.applied).toBe(true);
    expect(leftOnly.zones?.right?.skipped).toBe(true);
    expect(leftOnly.zones?.right?.reason).toBe("away");
    expect((await runtime.adapter.status("left")).powered).toBe(true);
    expect((await runtime.adapter.status("right")).powered).toBe(false);
  });

  it("keeps solo mode unified and leaves left/right dormant without deleting their curves", async () => {
    const { db, dir } = openTestDb();
    closeDb = () => db.close();
    const runtime = testRuntime(db, testConfig(dir));

    replaceProfilePoints(db, "weekday", [{ time: "22:00", level: -28, label: "Solo cool" }], "solo");
    replaceProfilePoints(db, "weekday", [{ time: "22:00", level: 22, label: "Left warm" }], "left");
    setScheduleMode(db, "solo");

    const tick = await runtime.scheduler.tick(new Date("2026-12-02T23:15:00"));
    expect(Object.keys(tick.zones ?? {})).toEqual(["solo"]);
    expect(tick.zones?.solo?.applied).toBe(true);
    expect((await runtime.adapter.status("solo")).level).toBe(-28);

    // Switching back to dual preserves left's saved curve untouched.
    setScheduleMode(db, "dual");
    expect(getScheduleState(db).mode).toBe("dual");
    const dualTick = await runtime.scheduler.tick(new Date("2026-12-02T23:20:00"));
    expect(dualTick.zones?.left?.applied).toBe(true);
    expect((await runtime.adapter.status("left")).level).toBe(22);
  });

  it("supports mode, per-zone curves, pause, and away over HTTP", async () => {
    const { db, dir } = openTestDb();
    closeDb = () => db.close();
    const config = testConfig(dir, { port: 0 });
    const runtime = testRuntime(db, config);
    started = await startServer(runtime);
    const addr = started.server.address();
    if (!addr || typeof addr === "string") throw new Error("failed to bind");
    const base = `http://127.0.0.1:${addr.port}`;

    const modeRes = await fetch(`${base}/api/schedule/mode`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mode: "dual" }),
    });
    expect(modeRes.ok).toBe(true);
    expect(((await modeRes.json()) as { mode: string }).mode).toBe("dual");

    const saveRight = await fetch(`${base}/api/schedule/weekday`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        side: "right",
        points: [{ time: "22:00", level: 16, label: "Right cozy" }],
      }),
    });
    expect(saveRight.ok).toBe(true);

    const pauseLeft = await fetch(`${base}/api/schedule/pause`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ side: "left" }),
    });
    expect(pauseLeft.ok).toBe(true);

    const fetched = (await (await fetch(`${base}/api/schedule?side=right`)).json()) as {
      mode: string;
      side: string;
      profiles: { weekday: Array<{ level: number }> };
      zones: { left: { paused: boolean }; right: { paused: boolean } };
    };
    expect(fetched.mode).toBe("dual");
    expect(fetched.side).toBe("right");
    expect(fetched.profiles.weekday[0].level).toBe(16);
    expect(fetched.zones.left.paused).toBe(true);
    expect(fetched.zones.right.paused).toBe(false);
  });
});
