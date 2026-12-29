import { afterEach, describe, expect, it } from "vitest";
import {
  importAppleHealthJson,
  importFreeSleepNight,
} from "../src/db/apple-health-import.js";
import {
  getPhysiologyStability,
  getTrends,
  getWorkouts,
  listBiometricSources,
  resolveBiometricSource,
} from "../src/db/whoop-query.js";
import { startServer, type StartedServer } from "../src/server.js";
import { openTestDb, testConfig, testRuntime } from "./helpers.js";

describe("source-tagged biometrics and Apple Health importer", () => {
  let started: StartedServer | undefined;
  let closeDb: (() => void) | undefined;

  afterEach(async () => {
    if (started) await started.close();
    closeDb?.();
    started = undefined;
    closeDb = undefined;
  });

  it("imports Apple Health Auto Export JSON without faking WHOOP recovery or strain", () => {
    const { db } = openTestDb();
    closeDb = () => db.close();

    const payload = {
      data: {
        metrics: [
          {
            name: "resting_heart_rate",
            units: "count/min",
            data: [
              { date: "2026-12-20 07:00:00", qty: 54 },
              { date: "2026-12-21 07:00:00", qty: 52 },
            ],
          },
          {
            name: "heart_rate_variability",
            units: "ms",
            data: [
              { date: "2026-12-20 07:00:00", qty: 68 },
              { date: "2026-12-21 07:00:00", qty: 74 },
            ],
          },
          {
            name: "sleep_analysis",
            units: "hr",
            data: [
              {
                date: "2026-12-21 07:00:00",
                asleep: 7.5,
                inBed: 8.0,
                deep: 1.5,
                rem: 1.8,
                core: 4.2,
                awake: 0.5,
              },
            ],
          },
        ],
        workouts: [
          {
            name: "Outdoor Run",
            start: "2026-12-21 08:00:00",
            end: "2026-12-21 08:40:00",
            duration: 2400,
            activeEnergyBurned: { qty: 420 },
            avgHeartRate: { qty: 151 },
          },
        ],
      },
    };

    const res = importAppleHealthJson(db, payload);
    expect(res.source).toBe("apple_health");
    expect(res.upserted.physiological_cycles).toBe(2);
    expect(res.upserted.sleeps).toBe(1);
    expect(res.upserted.workouts).toBe(1);

    const trends = getTrends(db, 30, "apple_health");
    expect(trends).toHaveLength(2);
    expect(trends[1].source).toBe("apple_health");
    expect(trends[1].experimental).toBe(false);
    expect(trends[1].hrv).toBe(74);
    expect(trends[1].asleepMin).toBe(450);
    // Never fakes WHOOP proprietary recovery or strain.
    expect(trends[1].recovery).toBeNull();
    expect(trends[1].strain).toBeNull();

    const workouts = getWorkouts(db, 30, "apple_health");
    expect(workouts).toHaveLength(1);
    expect(workouts[0].activity).toBe("Outdoor Run");
    expect(workouts[0].durationMin).toBe(40);
    expect(workouts[0].strain).toBeNull();
  });

  it("never blends HRV baselines across devices and flags Free Sleep HRV/breathing as experimental", () => {
    const { db } = openTestDb();
    closeDb = () => db.close();

    // Seed WHOOP nights with ~50 ms HRV
    const now = new Date().toISOString();
    for (const [day, hrv] of [
      ["2026-12-18", 50],
      ["2026-12-19", 52],
      ["2026-12-20", 48],
    ] as const) {
      db.run(
        `INSERT INTO physiological_cycles (cycle_start, cycle_end, wake_onset, recovery_score, resting_hr, hrv_ms, source, experimental, imported_at)
         VALUES (?, ?, ?, 78, 55, ?, 'whoop', 0, ?)`,
        [`${day} 22:00:00`, `${day} 07:00:00`, `${day} 07:00:00`, hrv, now],
      );
    }

    // Seed Apple Health nights with ~110 ms HRV (different algorithm / scale!)
    importAppleHealthJson(db, {
      data: {
        metrics: [
          {
            name: "heart_rate_variability",
            units: "ms",
            data: [
              { date: "2026-12-19 07:00:00", qty: 110 },
              { date: "2026-12-20 07:00:00", qty: 114 },
              { date: "2026-12-21 07:00:00", qty: 112 },
            ],
          },
        ],
      },
    });

    // Seed Free Sleep night (experimental HRV/breathing)
    importFreeSleepNight(db, {
      date: "2026-12-22",
      restingHr: 54,
      hrvMs: 145,
      respiratoryRate: 15.2,
      asleepMin: 430,
    });

    const whoopStability = getPhysiologyStability(db, 30, "whoop");
    const appleStability = getPhysiologyStability(db, 30, "apple_health");
    const freeSleepStability = getPhysiologyStability(db, 30, "freesleep");

    // Baselines are strictly isolated per source (WHOOP ~51, Apple ~112 — zero blending!).
    expect(whoopStability.baselines.hrvMean).toBeCloseTo(51, 0);
    expect(appleStability.baselines.hrvMean).toBeCloseTo(112, 0);
    expect(freeSleepStability.experimental).toBe(true);
    expect(freeSleepStability.experimentalMetrics).toEqual(["hrv", "respiratory_rate"]);

    // Non-experimental auto-resolution ignores freesleep even when freesleep has the newest date.
    expect(resolveBiometricSource(db, undefined, { excludeExperimental: true })).toBe(
      "apple_health",
    );

    const sources = listBiometricSources(db);
    const fsInfo = sources.find((s) => s.source === "freesleep");
    expect(fsInfo?.experimental).toBe(true);
    expect(fsInfo?.supportsRecovery).toBe(false);
  });

  it("serves /api/biometrics/sources and ingests Apple Health JSON over HTTP", async () => {
    const { db, dir } = openTestDb();
    closeDb = () => db.close();
    const config = testConfig(dir, { port: 0 });
    const runtime = testRuntime(db, config);
    started = await startServer(runtime);
    const addr = started.server.address();
    if (!addr || typeof addr === "string") throw new Error("failed to bind");
    const base = `http://127.0.0.1:${addr.port}`;

    const post = await fetch(`${base}/api/biometrics/import/apple-health`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        data: {
          metrics: [
            {
              name: "resting_heart_rate",
              units: "count/min",
              data: [{ date: "2026-12-25 07:00:00", qty: 51 }],
            },
          ],
        },
      }),
    });
    expect(post.ok).toBe(true);

    const sources = (await (await fetch(`${base}/api/biometrics/sources`)).json()) as {
      primary: string;
      sources: Array<{ source: string; nights: number }>;
    };
    expect(sources.primary).toBe("apple_health");
    expect(sources.sources.some((s) => s.source === "apple_health" && s.nights === 1)).toBe(true);
  });
});
