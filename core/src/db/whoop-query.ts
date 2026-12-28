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
  skinTempC: number | null;
  spo2: number | null;
  respiratoryRate: number | null;
  sleepNeedMin: number | null;
  sleepDebtMin: number | null;
  sleepConsistency: number | null;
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

export interface NapEntry {
  onset: string;
  asleepMin: number | null;
}

export interface PhysiologyStability {
  windowDays: number;
  latest: {
    date: string;
    recovery: number | null;
    hrv: number | null;
    rhr: number | null;
    asleepMin: number | null;
    skinTempC: number | null;
    spo2: number | null;
    respiratoryRate: number | null;
    sleepEfficiency: number | null;
    sleepDebtMin: number | null;
    sleepConsistency: number | null;
  } | null;
  baselines: {
    recoveryMean: number | null;
    hrvMean: number | null;
    hrvStd: number | null;
    rhrMean: number | null;
    rhrStd: number | null;
    asleepMinMean: number | null;
    skinTempMean: number | null;
    respRateMean: number | null;
    spo2Mean: number | null;
  };
  deltas: {
    recovery: number | null;
    hrv: number | null;
    rhr: number | null;
    asleepMin: number | null;
    skinTempC: number | null;
    respiratoryRate: number | null;
  };
  flags: {
    elevatedRhr: boolean;
    elevatedSkinTemp: boolean;
    elevatedRespRate: boolean;
    count: number;
    status: "stable" | "watch" | "elevated";
  };
  naps: {
    count: number;
    totalMin: number;
    recent: NapEntry[];
  };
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
    skin_temp_c: number | null;
    spo2: number | null;
    respiratory_rate: number | null;
    sleep_need_min: number | null;
    sleep_debt_min: number | null;
    sleep_consistency: number | null;
  }>(
    `SELECT cycle_end, wake_onset, recovery_score, hrv_ms, resting_hr, day_strain,
            asleep_min, light_min, deep_min, rem_min, awake_min, sleep_efficiency,
            skin_temp_c, spo2, respiratory_rate, sleep_need_min, sleep_debt_min, sleep_consistency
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
        skinTempC: row.skin_temp_c,
        spo2: row.spo2,
        respiratoryRate: row.respiratory_rate,
        sleepNeedMin: row.sleep_need_min,
        sleepDebtMin: row.sleep_debt_min,
        sleepConsistency: row.sleep_consistency,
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

export function getPhysiologyStability(db: HealthDb, days = 30): PhysiologyStability {
  const windowDays = Number.isFinite(days) && days > 0 ? Math.floor(days) : 30;
  const trends = getTrends(db, windowDays);
  const latestPoint = trends.at(-1) ?? null;
  const baselineSlice = trends.length >= 2 ? trends.slice(0, -1) : trends;

  const recoveryMean = avg(baselineSlice.map((p) => p.recovery));
  const hrvMean = avg(baselineSlice.map((p) => p.hrv));
  const hrvStd = stdDev(baselineSlice.map((p) => p.hrv), hrvMean);
  const rhrMean = avg(baselineSlice.map((p) => p.rhr));
  const rhrStd = stdDev(baselineSlice.map((p) => p.rhr), rhrMean);
  const asleepMinMean = avg(baselineSlice.map((p) => p.asleepMin));
  const skinTempMean = avg(baselineSlice.map((p) => p.skinTempC));
  const respRateMean = avg(baselineSlice.map((p) => p.respiratoryRate));
  const spo2Mean = avg(baselineSlice.map((p) => p.spo2));

  const dRecovery = diff(latestPoint?.recovery ?? null, recoveryMean);
  const dHrv = diff(latestPoint?.hrv ?? null, hrvMean);
  const dRhr = diff(latestPoint?.rhr ?? null, rhrMean);
  const dAsleep = diff(latestPoint?.asleepMin ?? null, asleepMinMean);
  const dSkinTemp = diff(latestPoint?.skinTempC ?? null, skinTempMean);
  const dRespRate = diff(latestPoint?.respiratoryRate ?? null, respRateMean);

  const elevatedRhr = dRhr !== null && dRhr >= Math.max(2.5, (rhrStd ?? 2) * 1.1);
  const elevatedSkinTemp = dSkinTemp !== null && dSkinTemp >= 0.4;
  const elevatedRespRate = dRespRate !== null && dRespRate >= 0.8;
  const flagCount = Number(elevatedRhr) + Number(elevatedSkinTemp) + Number(elevatedRespRate);
  const status = flagCount >= 2 ? "elevated" : flagCount === 1 ? "watch" : "stable";

  // Gather naps within the archive-anchored window.
  const napRows = db.all<{ sleep_onset: string | null; asleep_min: number | null }>(
    `SELECT sleep_onset, asleep_min FROM sleeps WHERE nap = 1 ORDER BY sleep_onset ASC`,
  );
  const validNaps = napRows.filter((row) => Boolean(row.sleep_onset));
  let filteredNaps = validNaps;
  if (latestPoint) {
    const latestMs = Date.parse(`${latestPoint.date}T23:59:59`);
    if (!Number.isNaN(latestMs)) {
      const cutoffMs = latestMs - windowDays * 24 * 60 * 60 * 1000;
      filteredNaps = validNaps.filter((row) => {
        const ts = Date.parse(String(row.sleep_onset).replace(" ", "T"));
        return Number.isNaN(ts) ? true : ts >= cutoffMs;
      });
    }
  }
  const totalNapMin = Math.round(
    filteredNaps.reduce((sum, row) => sum + (row.asleep_min ?? 0), 0),
  );

  return {
    windowDays,
    latest: latestPoint
      ? {
          date: latestPoint.date,
          recovery: latestPoint.recovery,
          hrv: latestPoint.hrv,
          rhr: latestPoint.rhr,
          asleepMin: latestPoint.asleepMin,
          skinTempC: latestPoint.skinTempC,
          spo2: latestPoint.spo2,
          respiratoryRate: latestPoint.respiratoryRate,
          sleepEfficiency: latestPoint.efficiency,
          sleepDebtMin: latestPoint.sleepDebtMin,
          sleepConsistency: latestPoint.sleepConsistency,
        }
      : null,
    baselines: {
      recoveryMean,
      hrvMean,
      hrvStd,
      rhrMean,
      rhrStd,
      asleepMinMean,
      skinTempMean,
      respRateMean,
      spo2Mean,
    },
    deltas: {
      recovery: dRecovery,
      hrv: dHrv,
      rhr: dRhr,
      asleepMin: dAsleep,
      skinTempC: dSkinTemp,
      respiratoryRate: dRespRate,
    },
    flags: {
      elevatedRhr,
      elevatedSkinTemp,
      elevatedRespRate,
      count: flagCount,
      status,
    },
    naps: {
      count: filteredNaps.length,
      totalMin: totalNapMin,
      recent: filteredNaps.slice(-4).reverse().map((row) => ({
        onset: row.sleep_onset ?? "",
        asleepMin: row.asleep_min,
      })),
    },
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

function stdDev(values: Array<number | null>, mean: number | null): number | null {
  if (mean === null) return null;
  const nums = values.filter((value): value is number => value !== null && Number.isFinite(value));
  if (nums.length < 2) return null;
  const variance = nums.reduce((sum, v) => sum + (v - mean) ** 2, 0) / nums.length;
  return Math.sqrt(variance);
}

function diff(a: number | null, b: number | null): number | null {
  if (a === null || b === null) return null;
  return Math.round((a - b) * 100) / 100;
}
