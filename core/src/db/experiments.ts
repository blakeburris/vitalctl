import { HealthDb } from "./client.js";
import { dateFromStamp, todayLocal } from "./checklist.js";
import { resolveBiometricSource } from "./whoop-query.js";

export type ExperimentDesign = "alternating" | "block";
export type ExperimentMetric = "hrv" | "recovery" | "rhr" | "asleep_min";
export type ExperimentStatus = "active" | "completed" | "archived";
export type ExperimentCondition = "treatment" | "control";
export type ExperimentVerdict = "positive" | "negative" | "inconclusive";

export interface ExperimentDayRecord {
  date: string;
  condition: ExperimentCondition;
  adhered: boolean;
  notes: string | null;
}

export interface ExperimentAnalysis {
  source: string;
  metric: ExperimentMetric;
  treatmentN: number;
  controlN: number;
  treatmentMean: number | null;
  controlMean: number | null;
  delta: number | null;
  ci95HalfWidth: number | null;
  adherenceRate: number | null;
  verdict: ExperimentVerdict;
  verdictReason: string;
}

export interface ExperimentView {
  id: number;
  name: string;
  hypothesis: string | null;
  design: ExperimentDesign;
  checklistItemId: number | null;
  metric: ExperimentMetric;
  source: string;
  blockDays: number;
  targetDays: number;
  status: ExperimentStatus;
  startedAt: string;
  endedAt: string | null;
  createdAt: string;
  todayCondition: ExperimentCondition;
  todayLogged: ExperimentDayRecord | null;
  days: ExperimentDayRecord[];
  analysis: ExperimentAnalysis;
}

export interface CreateExperimentInput {
  name: string;
  hypothesis?: string | null;
  design?: ExperimentDesign;
  checklistItemId?: number | null;
  metric?: ExperimentMetric;
  source?: string;
  blockDays?: number;
  targetDays?: number;
  startedAt?: string;
}

interface ExperimentRow {
  id: number;
  name: string;
  hypothesis: string | null;
  design: string;
  checklist_item_id: number | null;
  metric: string;
  source: string;
  block_days: number;
  target_days: number;
  status: string;
  started_at: string;
  ended_at: string | null;
  created_at: string;
}

const VALID_METRICS: ExperimentMetric[] = ["hrv", "recovery", "rhr", "asleep_min"];
const MIN_SAMPLES_PER_ARM = 5;

function assertDate(date: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error("Date must be YYYY-MM-DD");
  }
}

function daysBetween(startDate: string, targetDate: string): number {
  const a = Date.parse(`${startDate}T00:00:00Z`);
  const b = Date.parse(`${targetDate}T00:00:00Z`);
  return Math.floor((b - a) / 86_400_000);
}

function shiftDate(date: string, deltaDays: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

/**
 * Computes the assigned condition for a given date.
 * - `alternating` (default): alternates treatment/control every `blockDays` (e.g. A-A-B-B-A-A)
 *   to reduce time-trend confounding compared to naive before-vs-after designs.
 * - `block`: first half treatment, second half control (when user explicitly needs longer washout).
 */
export function assignedConditionForDate(
  startedAt: string,
  date: string,
  design: ExperimentDesign,
  blockDays: number,
  targetDays: number,
): ExperimentCondition {
  const offset = Math.max(0, daysBetween(startedAt, date));
  if (design === "block") {
    const half = Math.max(1, Math.floor(targetDays / 2));
    return offset < half ? "treatment" : "control";
  }
  const blockIndex = Math.floor(offset / Math.max(1, blockDays));
  return blockIndex % 2 === 0 ? "treatment" : "control";
}

export function createExperiment(db: HealthDb, input: CreateExperimentInput): ExperimentView {
  const name = String(input.name ?? "").trim();
  if (!name) throw new Error("Experiment name is required");
  if (name.length > 100) throw new Error("Experiment name must be 100 characters or fewer");

  const design: ExperimentDesign = input.design === "block" ? "block" : "alternating";
  const metric: ExperimentMetric = VALID_METRICS.includes(input.metric as ExperimentMetric)
    ? (input.metric as ExperimentMetric)
    : "hrv";
  const blockDays = Math.max(1, Math.min(7, Math.round(Number(input.blockDays ?? 2))));
  const targetDays = Math.max(6, Math.min(90, Math.round(Number(input.targetDays ?? 14))));
  const startedAt = input.startedAt ? String(input.startedAt).slice(0, 10) : todayLocal();
  assertDate(startedAt);

  const source =
    typeof input.source === "string" && input.source.trim()
      ? input.source.trim().toLowerCase()
      : "auto";
  const hypothesis =
    typeof input.hypothesis === "string" && input.hypothesis.trim()
      ? input.hypothesis.trim().slice(0, 240)
      : null;
  const checklistItemId =
    input.checklistItemId != null && Number.isInteger(Number(input.checklistItemId))
      ? Number(input.checklistItemId)
      : null;

  const now = new Date().toISOString();
  const res = db.run(
    `INSERT INTO experiments
       (name, hypothesis, design, checklist_item_id, metric, source, block_days, target_days, status, started_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
    [name, hypothesis, design, checklistItemId, metric, source, blockDays, targetDays, startedAt, now],
  );
  return getExperiment(db, Number(res.lastInsertRowid))!;
}

export function logExperimentDay(
  db: HealthDb,
  experimentId: number,
  input: { date?: string; adhered: boolean; condition?: ExperimentCondition; notes?: string | null },
): ExperimentView {
  const row = db.get<ExperimentRow>("SELECT * FROM experiments WHERE id = ?", [experimentId]);
  if (!row) throw new Error("Experiment not found");

  const date = input.date ? String(input.date).slice(0, 10) : todayLocal();
  assertDate(date);
  const condition: ExperimentCondition =
    input.condition === "treatment" || input.condition === "control"
      ? input.condition
      : assignedConditionForDate(
          row.started_at,
          date,
          row.design as ExperimentDesign,
          row.block_days,
          row.target_days,
        );
  const notes =
    typeof input.notes === "string" && input.notes.trim()
      ? input.notes.trim().slice(0, 240)
      : null;

  db.run(
    `INSERT INTO experiment_days (experiment_id, date, condition, adhered, notes)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(experiment_id, date) DO UPDATE SET
       condition=excluded.condition,
       adhered=excluded.adhered,
       notes=excluded.notes`,
    [experimentId, date, condition, input.adhered ? 1 : 0, notes],
  );
  return getExperiment(db, experimentId)!;
}

export function updateExperimentStatus(
  db: HealthDb,
  experimentId: number,
  status: ExperimentStatus,
): ExperimentView {
  if (status !== "active" && status !== "completed" && status !== "archived") {
    throw new Error("Status must be active, completed, or archived");
  }
  const existing = db.get<ExperimentRow>("SELECT * FROM experiments WHERE id = ?", [experimentId]);
  if (!existing) throw new Error("Experiment not found");
  const endedAt = status === "active" ? null : new Date().toISOString();
  db.run("UPDATE experiments SET status = ?, ended_at = ? WHERE id = ?", [
    status,
    endedAt,
    experimentId,
  ]);
  return getExperiment(db, experimentId)!;
}

export function deleteExperiment(db: HealthDb, experimentId: number): boolean {
  const result = db.run("DELETE FROM experiments WHERE id = ?", [experimentId]);
  return Number(result.changes) > 0;
}

export function getExperiment(
  db: HealthDb,
  experimentId: number,
  today = todayLocal(),
): ExperimentView | null {
  const row = db.get<ExperimentRow>("SELECT * FROM experiments WHERE id = ?", [experimentId]);
  if (!row) return null;
  return buildExperimentView(db, row, today);
}

export function listExperiments(
  db: HealthDb,
  includeArchived = false,
  today = todayLocal(),
): ExperimentView[] {
  const rows = db.all<ExperimentRow>(
    includeArchived
      ? "SELECT * FROM experiments ORDER BY id DESC"
      : "SELECT * FROM experiments WHERE status != 'archived' ORDER BY id DESC",
  );
  return rows.map((row) => buildExperimentView(db, row, today));
}

function buildExperimentView(
  db: HealthDb,
  row: ExperimentRow,
  today: string,
): ExperimentView {
  const dayRows = db.all<{
    date: string;
    condition: string;
    adhered: number;
    notes: string | null;
  }>("SELECT date, condition, adhered, notes FROM experiment_days WHERE experiment_id = ? ORDER BY date ASC", [
    row.id,
  ]);
  const days: ExperimentDayRecord[] = dayRows.map((d) => ({
    date: d.date,
    condition: d.condition as ExperimentCondition,
    adhered: Boolean(d.adhered),
    notes: d.notes,
  }));

  const design = (row.design === "block" ? "block" : "alternating") as ExperimentDesign;
  const metric = (VALID_METRICS.includes(row.metric as ExperimentMetric)
    ? row.metric
    : "hrv") as ExperimentMetric;

  const todayCondition = assignedConditionForDate(
    row.started_at,
    today,
    design,
    row.block_days,
    row.target_days,
  );
  const todayLogged = days.find((d) => d.date === today) ?? null;

  const requestedSource = row.source === "auto" ? undefined : row.source;
  const resolvedSource = resolveBiometricSource(db, requestedSource, {
    excludeExperimental: !requestedSource,
  });

  const cycleRows = db.all<{
    wake_onset: string | null;
    cycle_end: string | null;
    recovery_score: number | null;
    hrv_ms: number | null;
    resting_hr: number | null;
    asleep_min: number | null;
  }>(
    `SELECT wake_onset, cycle_end, recovery_score, hrv_ms, resting_hr, asleep_min
     FROM physiological_cycles
     WHERE source = ? AND experimental = 0`,
    [resolvedSource],
  );

  const metricByWakeDate = new Map<string, number>();
  for (const cycle of cycleRows) {
    const wakeDate = dateFromStamp(cycle.wake_onset || cycle.cycle_end);
    if (!wakeDate) continue;
    const val =
      metric === "recovery"
        ? cycle.recovery_score
        : metric === "hrv"
          ? cycle.hrv_ms
          : metric === "rhr"
            ? cycle.resting_hr
            : cycle.asleep_min;
    if (val !== null && Number.isFinite(val)) {
      metricByWakeDate.set(wakeDate, val);
    }
  }

  const treatmentVals: number[] = [];
  const controlVals: number[] = [];
  let adheredCount = 0;

  for (const day of days) {
    if (day.adhered) adheredCount += 1;
    if (!day.adhered) continue;
    // Evening intervention on day D is paired with next morning's wake biometric on D+1.
    const nextMorning = shiftDate(day.date, 1);
    const val = metricByWakeDate.get(nextMorning);
    if (val === undefined) continue;
    if (day.condition === "treatment") {
      treatmentVals.push(val);
    } else {
      controlVals.push(val);
    }
  }

  const treatmentMean = mean(treatmentVals);
  const controlMean = mean(controlVals);
  const delta =
    treatmentMean !== null && controlMean !== null
      ? round2(treatmentMean - controlMean)
      : null;

  const se = standardErrorOfDiff(treatmentVals, controlVals);
  const ci95HalfWidth = se !== null ? round2(1.96 * se) : null;
  const adherenceRate = days.length > 0 ? round2(adheredCount / days.length) : null;

  const { verdict, verdictReason } = evaluateVerdict(
    metric,
    treatmentVals.length,
    controlVals.length,
    delta,
    ci95HalfWidth,
  );

  return {
    id: row.id,
    name: row.name,
    hypothesis: row.hypothesis,
    design,
    checklistItemId: row.checklist_item_id,
    metric,
    source: row.source,
    blockDays: row.block_days,
    targetDays: row.target_days,
    status: row.status as ExperimentStatus,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    createdAt: row.created_at,
    todayCondition,
    todayLogged,
    days,
    analysis: {
      source: resolvedSource,
      metric,
      treatmentN: treatmentVals.length,
      controlN: controlVals.length,
      treatmentMean: treatmentMean !== null ? round2(treatmentMean) : null,
      controlMean: controlMean !== null ? round2(controlMean) : null,
      delta,
      ci95HalfWidth,
      adherenceRate,
      verdict,
      verdictReason,
    },
  };
}

function evaluateVerdict(
  metric: ExperimentMetric,
  treatmentN: number,
  controlN: number,
  delta: number | null,
  ci95HalfWidth: number | null,
): { verdict: ExperimentVerdict; verdictReason: string } {
  if (treatmentN < MIN_SAMPLES_PER_ARM || controlN < MIN_SAMPLES_PER_ARM || delta === null) {
    return {
      verdict: "inconclusive",
      verdictReason: `Need at least ${MIN_SAMPLES_PER_ARM} adhered treatment and ${MIN_SAMPLES_PER_ARM} control nights with matched biometrics (currently ${treatmentN} vs ${controlN}).`,
    };
  }

  const minEffect =
    metric === "rhr" ? 1.0 : metric === "asleep_min" ? 10 : 2.0;

  if (Math.abs(delta) < minEffect) {
    return {
      verdict: "inconclusive",
      verdictReason: `Observed difference (${delta > 0 ? "+" : ""}${delta}) is smaller than the practical threshold (±${minEffect}).`,
    };
  }

  if (ci95HalfWidth !== null && Math.abs(delta) <= ci95HalfWidth) {
    return {
      verdict: "inconclusive",
      verdictReason: `95% confidence interval (${delta > 0 ? "+" : ""}${delta} ± ${ci95HalfWidth}) crosses zero — noise cannot be ruled out.`,
    };
  }

  // For RHR, lower is better; for HRV, recovery, and sleep minutes, higher is better.
  const improved = metric === "rhr" ? delta < 0 : delta > 0;
  return {
    verdict: improved ? "positive" : "negative",
    verdictReason: improved
      ? `Consistent improvement (${delta > 0 ? "+" : ""}${delta}${ci95HalfWidth !== null ? ` ± ${ci95HalfWidth}` : ""}) across ${treatmentN} treatment vs ${controlN} control nights.`
      : `Consistent decline (${delta > 0 ? "+" : ""}${delta}${ci95HalfWidth !== null ? ` ± ${ci95HalfWidth}` : ""}) across ${treatmentN} treatment vs ${controlN} control nights.`,
  };
}

function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((s, v) => s + v, 0) / values.length;
}

function sampleVariance(values: number[]): number {
  if (values.length < 2) return 0;
  const m = mean(values)!;
  return values.reduce((s, v) => s + (v - m) ** 2, 0) / (values.length - 1);
}

function standardErrorOfDiff(a: number[], b: number[]): number | null {
  if (a.length < 2 || b.length < 2) return null;
  const va = sampleVariance(a);
  const vb = sampleVariance(b);
  return Math.sqrt(va / a.length + vb / b.length);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
