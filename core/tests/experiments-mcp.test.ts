import { describe, expect, it } from "vitest";
import {
  assignedConditionForDate,
  createExperiment,
  getExperiment,
  logExperimentDay,
} from "../src/db/experiments.js";
import { callMcpTool } from "../src/mcp-tools.js";
import { openTestDb, testConfig, testRuntime } from "./helpers.js";

function shift(start: string, days: number): string {
  const [y, m, d] = start.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

describe("alternating N=1 experiments and MCP analytical tools", () => {
  it("alternates treatment/control blocks and returns inconclusive when sample is too small or noisy", () => {
    expect(assignedConditionForDate("2026-12-01", "2026-12-01", "alternating", 2, 14)).toBe("treatment");
    expect(assignedConditionForDate("2026-12-01", "2026-12-02", "alternating", 2, 14)).toBe("treatment");
    expect(assignedConditionForDate("2026-12-01", "2026-12-03", "alternating", 2, 14)).toBe("control");
    expect(assignedConditionForDate("2026-12-01", "2026-12-04", "alternating", 2, 14)).toBe("control");
    expect(assignedConditionForDate("2026-12-01", "2026-12-05", "alternating", 2, 14)).toBe("treatment");

    const { db } = openTestDb();
    const exp = createExperiment(db, {
      name: "No caffeine after 1 PM",
      design: "alternating",
      metric: "hrv",
      blockDays: 2,
      targetDays: 14,
      startedAt: "2026-12-01",
    });

    // Only 3 nights per arm -> must be inconclusive.
    const now = new Date().toISOString();
    for (let i = 0; i < 6; i += 1) {
      const day = shift("2026-12-01", i);
      const nextMorning = shift(day, 1);
      const cond = assignedConditionForDate("2026-12-01", day, "alternating", 2, 14);
      logExperimentDay(db, exp.id, { date: day, adhered: true });
      db.run(
        `INSERT INTO physiological_cycles (cycle_start, cycle_end, wake_onset, hrv_ms, source, experimental, imported_at)
         VALUES (?, ?, ?, ?, 'whoop', 0, ?)`,
        [`${day} 22:00:00`, `${nextMorning} 07:00:00`, `${nextMorning} 07:00:00`, cond === "treatment" ? 80 : 50, now],
      );
    }

    const smallSample = getExperiment(db, exp.id, "2026-12-07")!;
    expect(smallSample.analysis.verdict).toBe("inconclusive");

    // Add 6 more noisy alternating nights (overlapping variance) -> still inconclusive.
    const noisyValues = [52, 78, 76, 54, 55, 75, 74, 56];
    const noisyExp = createExperiment(db, {
      name: "Noisy trial",
      design: "alternating",
      metric: "hrv",
      blockDays: 1,
      targetDays: 14,
      startedAt: "2026-11-01",
    });
    for (let i = 0; i < 12; i += 1) {
      const day = shift("2026-11-01", i);
      const nextMorning = shift(day, 1);
      logExperimentDay(db, noisyExp.id, { date: day, adhered: true });
      db.run(
        `INSERT INTO physiological_cycles (cycle_start, cycle_end, wake_onset, hrv_ms, source, experimental, imported_at)
         VALUES (?, ?, ?, ?, 'whoop', 0, ?)`,
        [`${day} 22:00:00`, `${nextMorning} 07:00:00`, `${nextMorning} 07:00:00`, noisyValues[i % noisyValues.length], now],
      );
    }
    const noisyResult = getExperiment(db, noisyExp.id, "2026-11-15")!;
    expect(noisyResult.analysis.treatmentN).toBe(6);
    expect(noisyResult.analysis.controlN).toBe(6);
    expect(noisyResult.analysis.verdict).toBe("inconclusive");
    db.close();
  });

  it("declares a positive verdict when alternating treatment consistently beats control across >=5 nights/arm", () => {
    const { db } = openTestDb();
    const exp = createExperiment(db, {
      name: "Deep cool -40",
      design: "alternating",
      metric: "hrv",
      blockDays: 2,
      targetDays: 14,
      startedAt: "2026-10-01",
    });
    const now = new Date().toISOString();
    for (let i = 0; i < 12; i += 1) {
      const day = shift("2026-10-01", i);
      const nextMorning = shift(day, 1);
      const cond = assignedConditionForDate("2026-10-01", day, "alternating", 2, 14);
      logExperimentDay(db, exp.id, { date: day, adhered: true });
      const hrv = cond === "treatment" ? 74 + (i % 2) : 58 + (i % 2);
      db.run(
        `INSERT INTO physiological_cycles (cycle_start, cycle_end, wake_onset, hrv_ms, source, experimental, imported_at)
         VALUES (?, ?, ?, ?, 'whoop', 0, ?)`,
        [`${day} 22:00:00`, `${nextMorning} 07:00:00`, `${nextMorning} 07:00:00`, hrv, now],
      );
    }
    const analyzed = getExperiment(db, exp.id, "2026-10-14")!;
    expect(analyzed.analysis.treatmentN).toBe(6);
    expect(analyzed.analysis.controlN).toBe(6);
    expect(analyzed.analysis.delta).toBeGreaterThan(10);
    expect(analyzed.analysis.verdict).toBe("positive");
    db.close();
  });

  it("exposes analytical MCP tools for correlations, anomalies, schedule reliability, and autopilot preview", async () => {
    const { db, dir } = openTestDb();
    const runtime = testRuntime(db, testConfig(dir));

    await runtime.scheduler.tick(new Date("2026-12-02T23:15:00"));

    const corr = (await callMcpTool(runtime, "get_habit_correlations", {})) as {
      correlations: unknown[];
      experiments: unknown[];
    };
    expect(Array.isArray(corr.correlations)).toBe(true);
    expect(Array.isArray(corr.experiments)).toBe(true);

    const anomalies = (await callMcpTool(runtime, "get_recovery_anomalies", { days: 30 })) as {
      flags: { status: string };
    };
    expect(["stable", "watch", "elevated"]).toContain(anomalies.flags.status);

    const reliability = (await callMcpTool(runtime, "get_schedule_reliability", {})) as {
      stageAttempts: number;
      verified: number;
      failed: number;
    };
    expect(reliability.stageAttempts).toBe(1);
    expect(reliability.verified).toBe(1);
    expect(reliability.failed).toBe(0);

    const preview = (await callMcpTool(runtime, "preview_autopilot_night", { side: "solo" })) as {
      side: string;
      enabled: boolean;
      cappedDelta: number;
    };
    expect(preview.side).toBe("solo");
    expect(preview.enabled).toBe(false);
    expect(preview.cappedDelta).toBe(0);
    db.close();
  });
});
