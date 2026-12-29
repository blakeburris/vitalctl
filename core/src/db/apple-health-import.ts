import { HealthDb } from "./client.js";
import { dateFromStamp } from "./checklist.js";

export interface AppleHealthImportResult {
  source: "apple_health";
  upserted: {
    physiological_cycles: number;
    sleeps: number;
    workouts: number;
  };
  metricsSeen: string[];
}

export interface FreeSleepNightInput {
  date: string; // YYYY-MM-DD (wake date)
  sleepOnset?: string | null;
  wakeOnset?: string | null;
  restingHr?: number | null;
  hrvMs?: number | null; // experimental on Free Sleep
  respiratoryRate?: number | null; // experimental on Free Sleep
  asleepMin?: number | null;
  inBedMin?: number | null;
  deepMin?: number | null;
  remMin?: number | null;
  lightMin?: number | null;
  awakeMin?: number | null;
}

interface RawMetricEntry {
  date?: string;
  qty?: number;
  Avg?: number;
  avg?: number;
  asleep?: number;
  totalSleep?: number;
  inBed?: number;
  deep?: number;
  rem?: number;
  core?: number;
  awake?: number;
  sleepStart?: string;
  sleepEnd?: string;
}

interface RawMetric {
  name?: string;
  units?: string;
  data?: RawMetricEntry[];
}

interface RawWorkout {
  name?: string;
  start?: string;
  end?: string;
  duration?: number;
  activeEnergyBurned?: { qty?: number } | number;
  avgHeartRate?: { qty?: number } | number;
  maxHeartRate?: { qty?: number } | number;
}

interface DayBucket {
  date: string;
  rhrValues: number[];
  hrvValues: number[];
  respValues: number[];
  spo2Values: number[];
  skinTempValues: number[];
  asleepMin: number | null;
  inBedMin: number | null;
  deepMin: number | null;
  remMin: number | null;
  lightMin: number | null;
  awakeMin: number | null;
  sleepOnset: string | null;
  wakeOnset: string | null;
}

function normalizeMetricName(raw: string): string {
  return raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
}

function numOrNull(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "") {
    const parsed = Number(v);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function toMinutes(value: number | null, units: string): number | null {
  if (value === null) return null;
  const u = units.toLowerCase();
  if (u.startsWith("hr") || u.startsWith("hour")) return Math.round(value * 60 * 10) / 10;
  if (u === "s" || u.startsWith("sec")) return Math.round((value / 60) * 10) / 10;
  // Health Auto Export sleep_analysis defaults to hours when units is empty and values are <= 24.
  if (!u && value <= 24) return Math.round(value * 60 * 10) / 10;
  return Math.round(value * 10) / 10;
}

function normalizeSpo2(value: number, units: string): number {
  if (value > 0 && value <= 1 && !units.includes("%")) {
    return Math.round(value * 1000) / 10;
  }
  return Math.round(value * 10) / 10;
}

function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  return Math.round((values.reduce((s, v) => s + v, 0) / values.length) * 100) / 100;
}

function getBucket(map: Map<string, DayBucket>, date: string): DayBucket {
  let bucket = map.get(date);
  if (!bucket) {
    bucket = {
      date,
      rhrValues: [],
      hrvValues: [],
      respValues: [],
      spo2Values: [],
      skinTempValues: [],
      asleepMin: null,
      inBedMin: null,
      deepMin: null,
      remMin: null,
      lightMin: null,
      awakeMin: null,
      sleepOnset: null,
      wakeOnset: null,
    };
    map.set(date, bucket);
  }
  return bucket;
}

/**
 * Imports iOS Health Auto Export JSON payloads into vitalctl's local SQLite store.
 * Every row is tagged `source = 'apple_health'`, `experimental = 0`.
 * WHOOP-proprietary metrics (`recovery_score`, `day_strain`, `activity_strain`) are kept strictly NULL.
 */
export function importAppleHealthJson(
  db: HealthDb,
  payload: unknown,
): AppleHealthImportResult {
  if (!payload || typeof payload !== "object") {
    throw new Error("Apple Health payload must be a JSON object");
  }
  const root = payload as {
    data?: { metrics?: RawMetric[]; workouts?: RawWorkout[] };
    metrics?: RawMetric[];
    workouts?: RawWorkout[];
  };
  const metrics = root.data?.metrics ?? root.metrics ?? [];
  const workouts = root.data?.workouts ?? root.workouts ?? [];

  if (!Array.isArray(metrics) && !Array.isArray(workouts)) {
    throw new Error("Apple Health payload must contain data.metrics or data.workouts");
  }

  const buckets = new Map<string, DayBucket>();
  const metricsSeen = new Set<string>();

  for (const metric of Array.isArray(metrics) ? metrics : []) {
    if (!metric || typeof metric.name !== "string" || !Array.isArray(metric.data)) continue;
    const name = normalizeMetricName(metric.name);
    const units = String(metric.units ?? "");
    metricsSeen.add(name);

    for (const entry of metric.data) {
      if (!entry || typeof entry !== "object") continue;
      const date = dateFromStamp(entry.sleepEnd || entry.date || null);
      if (!date) continue;
      const bucket = getBucket(buckets, date);
      const val = numOrNull(entry.qty ?? entry.Avg ?? entry.avg);

      if (name === "resting_heart_rate") {
        if (val !== null) bucket.rhrValues.push(val);
      } else if (name === "heart_rate_variability" || name === "heart_rate_variability_sdnn") {
        if (val !== null) bucket.hrvValues.push(val);
      } else if (name === "respiratory_rate") {
        if (val !== null) bucket.respValues.push(val);
      } else if (name === "blood_oxygen_saturation" || name === "oxygen_saturation") {
        if (val !== null) bucket.spo2Values.push(normalizeSpo2(val, units));
      } else if (
        name === "apple_sleeping_wrist_temperature" ||
        name === "sleeping_wrist_temperature"
      ) {
        if (val !== null) {
          const celsius = units.toLowerCase().includes("f") ? ((val - 32) * 5) / 9 : val;
          bucket.skinTempValues.push(Math.round(celsius * 100) / 100);
        }
      } else if (name === "sleep_analysis") {
        const asleep = toMinutes(numOrNull(entry.asleep ?? entry.totalSleep ?? entry.qty), units);
        const inBed = toMinutes(numOrNull(entry.inBed), units);
        const deep = toMinutes(numOrNull(entry.deep), units);
        const rem = toMinutes(numOrNull(entry.rem), units);
        const core = toMinutes(numOrNull(entry.core), units);
        const awake = toMinutes(numOrNull(entry.awake), units);
        if (asleep !== null) bucket.asleepMin = asleep;
        if (inBed !== null) bucket.inBedMin = inBed;
        if (deep !== null) bucket.deepMin = deep;
        if (rem !== null) bucket.remMin = rem;
        if (core !== null) bucket.lightMin = core;
        if (awake !== null) bucket.awakeMin = awake;
        if (entry.sleepStart) bucket.sleepOnset = entry.sleepStart;
        if (entry.sleepEnd) bucket.wakeOnset = entry.sleepEnd;
      }
    }
  }

  const now = new Date().toISOString();
  let cycleCount = 0;
  let sleepCount = 0;
  let workoutCount = 0;

  db.transaction(() => {
    for (const bucket of buckets.values()) {
      const rhr = mean(bucket.rhrValues);
      const hrv = mean(bucket.hrvValues);
      const resp = mean(bucket.respValues);
      const spo2 = mean(bucket.spo2Values);
      const skinTemp = mean(bucket.skinTempValues);
      const efficiency =
        bucket.asleepMin !== null && bucket.inBedMin !== null && bucket.inBedMin > 0
          ? Math.round((bucket.asleepMin / bucket.inBedMin) * 1000) / 10
          : null;

      const cycleKey = `apple_health:${bucket.date}`;
      const wakeOnset = bucket.wakeOnset ?? `${bucket.date}T07:00:00`;

      db.run(
        `INSERT INTO physiological_cycles (
          cycle_start, cycle_end, timezone, recovery_score, resting_hr, hrv_ms, skin_temp_c, spo2,
          day_strain, energy_cal, max_hr, avg_hr, sleep_onset, wake_onset, sleep_performance,
          respiratory_rate, asleep_min, in_bed_min, light_min, deep_min, rem_min, awake_min,
          sleep_need_min, sleep_debt_min, sleep_efficiency, sleep_consistency, source, experimental, imported_at
        ) VALUES (?, ?, NULL, NULL, ?, ?, ?, ?, NULL, NULL, NULL, NULL, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, NULL, 'apple_health', 0, ?)
        ON CONFLICT(cycle_start) DO UPDATE SET
          cycle_end=excluded.cycle_end,
          resting_hr=COALESCE(excluded.resting_hr, physiological_cycles.resting_hr),
          hrv_ms=COALESCE(excluded.hrv_ms, physiological_cycles.hrv_ms),
          skin_temp_c=COALESCE(excluded.skin_temp_c, physiological_cycles.skin_temp_c),
          spo2=COALESCE(excluded.spo2, physiological_cycles.spo2),
          sleep_onset=COALESCE(excluded.sleep_onset, physiological_cycles.sleep_onset),
          wake_onset=COALESCE(excluded.wake_onset, physiological_cycles.wake_onset),
          respiratory_rate=COALESCE(excluded.respiratory_rate, physiological_cycles.respiratory_rate),
          asleep_min=COALESCE(excluded.asleep_min, physiological_cycles.asleep_min),
          in_bed_min=COALESCE(excluded.in_bed_min, physiological_cycles.in_bed_min),
          light_min=COALESCE(excluded.light_min, physiological_cycles.light_min),
          deep_min=COALESCE(excluded.deep_min, physiological_cycles.deep_min),
          rem_min=COALESCE(excluded.rem_min, physiological_cycles.rem_min),
          awake_min=COALESCE(excluded.awake_min, physiological_cycles.awake_min),
          sleep_efficiency=COALESCE(excluded.sleep_efficiency, physiological_cycles.sleep_efficiency),
          source='apple_health',
          experimental=0,
          imported_at=excluded.imported_at`,
        [
          cycleKey,
          wakeOnset,
          rhr,
          hrv,
          skinTemp,
          spo2,
          bucket.sleepOnset,
          wakeOnset,
          resp,
          bucket.asleepMin,
          bucket.inBedMin,
          bucket.lightMin,
          bucket.deepMin,
          bucket.remMin,
          bucket.awakeMin,
          efficiency,
          now,
        ],
      );
      cycleCount += 1;

      if (bucket.asleepMin !== null || bucket.inBedMin !== null) {
        db.run(
          `INSERT INTO sleeps (
            id, cycle_start, cycle_end, timezone, sleep_onset, wake_onset, sleep_performance,
            respiratory_rate, asleep_min, in_bed_min, light_min, deep_min, rem_min, awake_min,
            sleep_need_min, sleep_debt_min, sleep_efficiency, sleep_consistency, nap, source, experimental, imported_at
          ) VALUES (?, ?, ?, NULL, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, NULL, 0, 'apple_health', 0, ?)
          ON CONFLICT(id) DO UPDATE SET
            sleep_onset=excluded.sleep_onset, wake_onset=excluded.wake_onset,
            respiratory_rate=excluded.respiratory_rate, asleep_min=excluded.asleep_min,
            in_bed_min=excluded.in_bed_min, light_min=excluded.light_min, deep_min=excluded.deep_min,
            rem_min=excluded.rem_min, awake_min=excluded.awake_min, sleep_efficiency=excluded.sleep_efficiency,
            source='apple_health', experimental=0, imported_at=excluded.imported_at`,
          [
            `apple_health:sleep:${bucket.date}`,
            cycleKey,
            wakeOnset,
            bucket.sleepOnset ?? `${bucket.date}T00:00:00`,
            wakeOnset,
            resp,
            bucket.asleepMin,
            bucket.inBedMin,
            bucket.lightMin,
            bucket.deepMin,
            bucket.remMin,
            bucket.awakeMin,
            efficiency,
            now,
          ],
        );
        sleepCount += 1;
      }
    }

    for (const workout of Array.isArray(workouts) ? workouts : []) {
      if (!workout || typeof workout.start !== "string" || !workout.start.trim()) continue;
      const start = workout.start.trim();
      const end = typeof workout.end === "string" ? workout.end.trim() : null;
      const rawDuration = numOrNull(workout.duration);
      const durationMin =
        rawDuration !== null
          ? rawDuration > 300
            ? Math.round((rawDuration / 60) * 10) / 10
            : Math.round(rawDuration * 10) / 10
          : null;
      const energy =
        typeof workout.activeEnergyBurned === "object" && workout.activeEnergyBurned !== null
          ? numOrNull(workout.activeEnergyBurned.qty)
          : numOrNull(workout.activeEnergyBurned);
      const avgHr =
        typeof workout.avgHeartRate === "object" && workout.avgHeartRate !== null
          ? numOrNull(workout.avgHeartRate.qty)
          : numOrNull(workout.avgHeartRate);
      const maxHr =
        typeof workout.maxHeartRate === "object" && workout.maxHeartRate !== null
          ? numOrNull(workout.maxHeartRate.qty)
          : numOrNull(workout.maxHeartRate);
      const activity = typeof workout.name === "string" ? workout.name.trim() : "Workout";
      const date = dateFromStamp(start);
      const workoutId = `apple_health:workout:${start}|${activity}`;

      db.run(
        `INSERT INTO workouts (
          id, cycle_start, cycle_end, timezone, workout_start, workout_end, duration_min,
          activity_name, activity_strain, energy_cal, max_hr, avg_hr,
          hr_zone_1, hr_zone_2, hr_zone_3, hr_zone_4, hr_zone_5, gps_enabled, source, experimental, imported_at
        ) VALUES (?, ?, NULL, NULL, ?, ?, ?, ?, NULL, ?, ?, ?, NULL, NULL, NULL, NULL, NULL, NULL, 'apple_health', 0, ?)
        ON CONFLICT(id) DO UPDATE SET
          workout_end=excluded.workout_end, duration_min=excluded.duration_min,
          activity_name=excluded.activity_name, energy_cal=excluded.energy_cal,
          max_hr=excluded.max_hr, avg_hr=excluded.avg_hr,
          source='apple_health', experimental=0, imported_at=excluded.imported_at`,
        [
          workoutId,
          date ? `apple_health:${date}` : null,
          start,
          end,
          durationMin,
          activity,
          energy,
          maxHr,
          avgHr,
          now,
        ],
      );
      workoutCount += 1;
    }
  });

  return {
    source: "apple_health",
    upserted: {
      physiological_cycles: cycleCount,
      sleeps: sleepCount,
      workouts: workoutCount,
    },
    metricsSeen: Array.from(metricsSeen).sort(),
  };
}

/**
 * Ingests a local Free Sleep Pod sensor night.
 * Free Sleep validates heart rate only; HRV and breathing rate are experimental and explicitly marked
 * `experimental = 1` so they are labeled in UI and excluded from Autopilot and non-experimental baselines.
 */
export function importFreeSleepNight(db: HealthDb, night: FreeSleepNightInput): { cycleKey: string } {
  const date = dateFromStamp(night.date);
  if (!date) {
    throw new Error("Free Sleep night date must be YYYY-MM-DD");
  }
  const now = new Date().toISOString();
  const cycleKey = `freesleep:${date}`;
  const wakeOnset = night.wakeOnset ?? `${date}T07:00:00`;
  const efficiency =
    night.asleepMin != null && night.inBedMin != null && night.inBedMin > 0
      ? Math.round((night.asleepMin / night.inBedMin) * 1000) / 10
      : null;

  db.run(
    `INSERT INTO physiological_cycles (
      cycle_start, cycle_end, timezone, recovery_score, resting_hr, hrv_ms, skin_temp_c, spo2,
      day_strain, energy_cal, max_hr, avg_hr, sleep_onset, wake_onset, sleep_performance,
      respiratory_rate, asleep_min, in_bed_min, light_min, deep_min, rem_min, awake_min,
      sleep_need_min, sleep_debt_min, sleep_efficiency, sleep_consistency, source, experimental, imported_at
    ) VALUES (?, ?, NULL, NULL, ?, ?, NULL, NULL, NULL, NULL, NULL, NULL, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, NULL, 'freesleep', 1, ?)
    ON CONFLICT(cycle_start) DO UPDATE SET
      cycle_end=excluded.cycle_end,
      resting_hr=excluded.resting_hr,
      hrv_ms=excluded.hrv_ms,
      sleep_onset=excluded.sleep_onset,
      wake_onset=excluded.wake_onset,
      respiratory_rate=excluded.respiratory_rate,
      asleep_min=excluded.asleep_min,
      in_bed_min=excluded.in_bed_min,
      light_min=excluded.light_min,
      deep_min=excluded.deep_min,
      rem_min=excluded.rem_min,
      awake_min=excluded.awake_min,
      sleep_efficiency=excluded.sleep_efficiency,
      source='freesleep',
      experimental=1,
      imported_at=excluded.imported_at`,
    [
      cycleKey,
      wakeOnset,
      night.restingHr ?? null,
      night.hrvMs ?? null,
      night.sleepOnset ?? null,
      wakeOnset,
      night.respiratoryRate ?? null,
      night.asleepMin ?? null,
      night.inBedMin ?? null,
      night.lightMin ?? null,
      night.deepMin ?? null,
      night.remMin ?? null,
      night.awakeMin ?? null,
      efficiency,
      now,
    ],
  );
  return { cycleKey };
}
