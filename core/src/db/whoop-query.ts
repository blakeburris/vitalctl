import { HealthDb } from "./client.js";
import { dateFromStamp } from "./checklist.js";

export interface TrendPoint {
  date: string;
  recovery: number | null;
  hrv: number | null;
  rhr: number | null;
  strain: number | null;
  asleepMin: number | null;
  lightMin: number | null;
  deepMin: number | null;
  remMin: number | null;
  awakeMin: number | null;
  efficiency: number | null;
}

export interface SleepSummary {
  nights: number;
  avgRecovery: number | null;
  avgHrv: number | null;
  avgRhr: number | null;
  avgAsleepMin: number | null;
  avgDeepMin: number | null;
  avgRemMin: number | null;
  latest: TrendPoint | null;
}

export interface WorkoutPoint {
  start: string;
  activity: string | null;
  durationMin: number | null;
  strain: number | null;
  avgHr: number | null;
}

export function getTrends(db: HealthDb, days = 90): TrendPoint[] {
  const rows = db.all<{
    cycle_end: string | null;
    wake_onset: string | null;
    recovery_score: number | null;
    hrv_ms: number | null;
    resting_hr: number | null;
    day_strain: number | null;
    asleep_min: number | null;
    light_min: number | null;
    deep_min: number | null;
    rem_min: number | null;
    awake_min: number | null;
    sleep_efficiency: number | null;
  }>(
    `SELECT cycle_end, wake_onset, recovery_score, hrv_ms, resting_hr, day_strain,
            asleep_min, light_min, deep_min, rem_min, awake_min, sleep_efficiency
     FROM physiological_cycles
     ORDER BY COALESCE(wake_onset, cycle_end, cycle_start) ASC`,
  );

  const points = rows
    .map((row) => {
      const date = dateFromStamp(row.wake_onset || row.cycle_end);
      if (!date) return null;
      return {
        date,
        recovery: row.recovery_score,
        hrv: row.hrv_ms,
        rhr: row.resting_hr,
        strain: row.day_strain,
        asleepMin: row.asleep_min,
        lightMin: row.light_min,
        deepMin: row.deep_min,
        remMin: row.rem_min,
        awakeMin: row.awake_min,
        efficiency: row.sleep_efficiency,
      } satisfies TrendPoint;
    })
    .filter((point): point is TrendPoint => point !== null);

  if (!Number.isFinite(days) || days <= 0) return points;
  return points.slice(-Math.floor(days));
}

export function getSleepSummary(db: HealthDb, days = 14): SleepSummary {
  const trends = getTrends(db, days);
  return {
    nights: trends.length,
    avgRecovery: avg(trends.map((point) => point.recovery)),
    avgHrv: avg(trends.map((point) => point.hrv)),
    avgRhr: avg(trends.map((point) => point.rhr)),
    avgAsleepMin: avg(trends.map((point) => point.asleepMin)),
    avgDeepMin: avg(trends.map((point) => point.deepMin)),
    avgRemMin: avg(trends.map((point) => point.remMin)),
    latest: trends.at(-1) ?? null,
  };
}

export function getWorkouts(db: HealthDb, days = 90): WorkoutPoint[] {
  const rows = db.all<{
    workout_start: string;
    activity_name: string | null;
    duration_min: number | null;
    activity_strain: number | null;
    avg_hr: number | null;
  }>(
    `SELECT workout_start, activity_name, duration_min, activity_strain, avg_hr
     FROM workouts ORDER BY workout_start ASC`,
  );
  const points = rows.map((row) => ({
    start: row.workout_start,
    activity: row.activity_name,
    durationMin: row.duration_min,
    strain: row.activity_strain,
    avgHr: row.avg_hr,
  }));
  if (!Number.isFinite(days) || days <= 0) return points;
  const stamps = points
    .map((point) => Date.parse(point.start.replace(" ", "T")))
    .filter((stamp) => !Number.isNaN(stamp));
  if (stamps.length === 0) return points;
  // Anchor the workout window to the latest record in the archive (not wall clock)
  // so historical WHOOP exports and demo datasets align with trend charts.
  const latestMs = Math.max(...stamps);
  const cutoffMs = latestMs - Math.floor(days) * 24 * 60 * 60 * 1000;
  return points.filter((point) => {
    const stamp = Date.parse(point.start.replace(" ", "T"));
    return Number.isNaN(stamp) ? true : stamp >= cutoffMs;
  });
}

function avg(values: Array<number | null>): number | null {
  const nums = values.filter((value): value is number => value !== null && Number.isFinite(value));
  if (nums.length === 0) return null;
  return nums.reduce((sum, value) => sum + value, 0) / nums.length;
}
