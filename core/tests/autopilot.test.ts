import { describe, expect, it } from "vitest";
import {
  evaluateAutopilot,
  getAutopilotConfig,
  listAutopilotLogs,
  PresenceAutoOffTracker,
  updateAutopilotConfig,
} from "../src/autopilot.js";
import { importFreeSleepNight } from "../src/db/apple-health-import.js";
import { addItem, renameItem, setCompletion } from "../src/db/checklist.js";
import { openTestDb, testConfig, testRuntime } from "./helpers.js";

describe("opt-in capped local Autopilot", () => {
  it("is off by default and skips stale biometrics with explicit reasons", () => {
    const { db } = openTestDb();
    const cfg = getAutopilotConfig(db, "solo");
    expect(cfg.enabled).toBe(false);
    expect(cfg.maxNightlyDelta).toBe(10);

    // Seed an old WHOOP export (10 days stale).
    const nowIso = new Date().toISOString();
    db.run(
      `INSERT INTO physiological_cycles
         (cycle_start, cycle_end, wake_onset, recovery_score, resting_hr, hrv_ms, day_strain, source, experimental, imported_at)
       VALUES ('2026-12-01 22:00:00', '2026-12-02 07:00:00', '2026-12-02 07:00:00', 40, 62, 35, 17, 'whoop', 0, ?)`,
      [nowIso],
    );

    const preview = evaluateAutopilot(db, "solo", new Date("2026-12-12T22:00:00"));
    expect(preview.biometricsFresh).toBe(false);
    expect(preview.cappedDelta).toBe(0);
    expect(preview.skippedRules.some((r) => /stale/i.test(r.reason))).toBe(true);
    db.close();
  });

  it("caps combined nightly adjustments, excludes experimental Free Sleep metrics, and binds checklist rules to item IDs across renames", async () => {
    const { db, dir } = openTestDb();
    const runtime = testRuntime(db, testConfig(dir));

    // Seed 5 fresh WHOOP nights (baseline HRV ~65, RHR ~52, latest drops to HRV 48, RHR 57, strain 16.5).
    const nowIso = new Date().toISOString();
    const rows: Array<[string, number, number, number]> = [
      ["2026-12-16", 65, 52, 10],
      ["2026-12-17", 66, 52, 11],
      ["2026-12-18", 64, 51, 10],
      ["2026-12-19", 65, 53, 12],
      ["2026-12-20", 48, 57, 16.5],
    ];
    for (const [day, hrv, rhr, strain] of rows) {
      db.run(
        `INSERT INTO physiological_cycles
           (cycle_start, cycle_end, wake_onset, recovery_score, resting_hr, hrv_ms, day_strain, source, experimental, imported_at)
         VALUES (?, ?, ?, 70, ?, ?, ?, 'whoop', 0, ?)`,
        [`${day} 22:00:00`, `${day} 07:00:00`, `${day} 07:00:00`, rhr, hrv, strain, nowIso],
      );
    }

    // Add a newer experimental Free Sleep night — Autopilot must NOT switch to it.
    importFreeSleepNight(db, {
      date: "2026-12-21",
      restingHr: 70,
      hrvMs: 20,
      respiratoryRate: 18,
    });

    // Add a checklist item, bind rule to its numeric ID, then RENAME the item.
    const item = addItem(db, "Late alcohol");
    setCompletion(db, item.id, "2026-12-20", true);
    renameItem(db, item.id, "Evening drinks");

    updateAutopilotConfig(db, "solo", {
      enabled: true,
      maxNightlyDelta: 8,
      staleHours: 36,
      rules: [
        { id: "r1", kind: "hrv_dip", enabled: true, threshold: 10, delta: -5 },
        { id: "r2", kind: "elevated_rhr", enabled: true, threshold: 3, delta: -4 },
        { id: "r3", kind: "high_strain", enabled: true, threshold: 14, delta: -4 },
        { id: "r4", kind: "checklist_item", enabled: true, itemId: item.id, delta: -5 },
      ],
    });

    const nightTime = new Date("2026-12-20T23:45:00");
    const preview = evaluateAutopilot(db, "solo", nightTime);
    expect(preview.biometricSource).toBe("whoop");
    expect(preview.biometricsFresh).toBe(true);
    expect(preview.rawDelta).toBe(-18);
    expect(preview.cappedDelta).toBe(-8);
    expect(preview.capped).toBe(true);
    expect(
      preview.triggeredRules.some((r) => r.kind === "checklist_item" && r.reason.includes("Evening drinks")),
    ).toBe(true);

    // Sunday 23:45 uses weekend's 23:30 stage (-30) + cappedDelta (-8) = -38 and writes an explainability log.
    const tick = await runtime.scheduler.tick(nightTime);
    expect(tick.applied).toBe(true);
    expect(tick.point?.level).toBe(-38);
    expect((await runtime.adapter.status("solo")).level).toBe(-38);

    const logs = listAutopilotLogs(db, 10);
    expect(logs).toHaveLength(1);
    expect(logs[0].baseLevel).toBe(-30);
    expect(logs[0].adjustedLevel).toBe(-38);
    expect(logs[0].delta).toBe(-8);
    expect(logs[0].reasons.length).toBe(4);
    db.close();
  });

  it("Free Sleep presence tracker ignores present:false on startup and requires 15m continuous absence after present:true", () => {
    const tracker = new PresenceAutoOffTracker();
    const t0 = Date.parse("2026-12-20T22:00:00Z");

    // Immediately after restart, Free Sleep reports present: false — MUST NOT auto-off.
    expect(tracker.observe("left", false, t0).shouldAutoOff).toBe(false);
    expect(tracker.observe("left", false, t0 + 30 * 60_000).shouldAutoOff).toBe(false);

    // User gets into bed.
    expect(tracker.observe("left", true, t0 + 40 * 60_000).shouldAutoOff).toBe(false);

    // User leaves bed: 10 minutes absent is not enough.
    expect(tracker.observe("left", false, t0 + 45 * 60_000).shouldAutoOff).toBe(false);
    expect(tracker.observe("left", false, t0 + 55 * 60_000).shouldAutoOff).toBe(false);

    // Reaches 15 continuous minutes absent -> triggers once.
    expect(tracker.observe("left", false, t0 + 60 * 60_000).shouldAutoOff).toBe(true);
    // Subsequent polls while still absent do not fire repeatedly.
    expect(tracker.observe("left", false, t0 + 70 * 60_000).shouldAutoOff).toBe(false);
  });
});
