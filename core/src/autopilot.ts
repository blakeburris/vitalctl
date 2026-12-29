import type { PodSide } from "./config.js";
import { assertSide, boundLevel } from "./adapters/types.js";
import type { HealthDb } from "./db/client.js";
import { getDayChecklist, listItems, todayLocal } from "./db/checklist.js";
import { getPoints, profileFor, type ProfileId } from "./db/schedule.js";
import {
  getPhysiologyStability,
  getTrends,
  resolveBiometricSource,
} from "./db/whoop-query.js";

export type AutopilotRuleKind =
  | "hrv_dip"
  | "elevated_rhr"
  | "high_strain"
  | "checklist_item";

export interface AutopilotRule {
  id: string;
  kind: AutopilotRuleKind;
  enabled: boolean;
  /** Required when kind === "checklist_item" — keyed strictly to checklist_items.id, never name. */
  itemId?: number;
  /** Threshold for biometric rules (e.g. HRV dip %, RHR +bpm, or Strain >= threshold). */
  threshold?: number;
  /** Thermal level delta to apply when triggered (e.g. -6 for extra cooling). */
  delta: number;
  /** Optional custom description. */
  note?: string;
}

export interface AutopilotConfig {
  side: PodSide;
  enabled: boolean;
  maxNightlyDelta: number;
  staleHours: number;
  biometricSource: string;
  useBiometrics: boolean;
  useChecklist: boolean;
  usePresenceAutoOff: boolean;
  presenceAbsentMin: number;
  rules: AutopilotRule[];
  updatedAt: string;
}

export interface AutopilotRuleEvaluation {
  ruleId: string;
  kind: AutopilotRuleKind;
  triggered: boolean;
  skipped: boolean;
  delta: number;
  reason: string;
}

export interface AutopilotPreview {
  side: PodSide;
  profile: ProfileId;
  enabled: boolean;
  maxNightlyDelta: number;
  staleHours: number;
  biometricSource: string;
  biometricsFresh: boolean;
  biometricsAgeHours: number | null;
  latestBiometricDate: string | null;
  rawDelta: number;
  cappedDelta: number;
  capped: boolean;
  triggeredRules: AutopilotRuleEvaluation[];
  skippedRules: AutopilotRuleEvaluation[];
  stages: Array<{
    time: string;
    label: string | null;
    baseLevel: number;
    adjustedLevel: number;
    delta: number;
  }>;
}

export interface AutopilotLogEntry {
  id: number;
  at: string;
  side: PodSide;
  profile: string;
  pointTime: string;
  baseLevel: number;
  adjustedLevel: number;
  delta: number;
  applied: boolean;
  reasons: string[];
  skippedReasons: string[];
}

export const DEFAULT_AUTOPILOT_RULES: AutopilotRule[] = [
  {
    id: "biometric-hrv-dip",
    kind: "hrv_dip",
    enabled: true,
    threshold: 10, // >= 10% below 30d same-source HRV mean
    delta: -5,
    note: "Cool deeper when HRV drops below 30d baseline",
  },
  {
    id: "biometric-elevated-rhr",
    kind: "elevated_rhr",
    enabled: true,
    threshold: 3, // >= +3 bpm above 30d same-source RHR mean
    delta: -4,
    note: "Cool deeper when resting HR is elevated",
  },
  {
    id: "biometric-high-strain",
    kind: "high_strain",
    enabled: true,
    threshold: 14, // WHOOP day strain >= 14
    delta: -4,
    note: "Cool deeper after a high-strain day",
  },
];

interface ConfigRow {
  side: string;
  enabled: number;
  max_nightly_delta: number;
  stale_hours: number;
  biometric_source: string;
  use_biometrics: number;
  use_checklist: number;
  use_presence_auto_off: number;
  presence_absent_min: number;
  rules_json: string;
  updated_at: string;
}

function parseRules(raw: string): AutopilotRule[] {
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...DEFAULT_AUTOPILOT_RULES];
    return parsed
      .filter((r): r is AutopilotRule => Boolean(r && typeof r === "object" && typeof r.kind === "string"))
      .map((r, idx) => ({
        id: typeof r.id === "string" && r.id.trim() ? r.id.trim().slice(0, 64) : `rule-${idx + 1}`,
        kind: r.kind,
        enabled: r.enabled !== false,
        ...(r.itemId !== undefined ? { itemId: Math.trunc(Number(r.itemId)) } : {}),
        ...(r.threshold !== undefined ? { threshold: Number(r.threshold) } : {}),
        delta: Math.max(-25, Math.min(25, Math.round(Number(r.delta) || 0))),
        ...(typeof r.note === "string" && r.note.trim() ? { note: r.note.trim().slice(0, 140) } : {}),
      }));
  } catch {
    return [...DEFAULT_AUTOPILOT_RULES];
  }
}

export function getAutopilotConfig(db: HealthDb, side: PodSide = "solo"): AutopilotConfig {
  const valid = assertSide(side);
  const row = db.get<ConfigRow>("SELECT * FROM autopilot_config WHERE side = ?", [valid]);
  if (!row) {
    const now = new Date().toISOString();
    db.run(
      `INSERT OR IGNORE INTO autopilot_config
         (side, enabled, max_nightly_delta, stale_hours, biometric_source, use_biometrics, use_checklist, use_presence_auto_off, presence_absent_min, rules_json, updated_at)
       VALUES (?, 0, 10, 36, 'auto', 1, 1, 0, 15, ?, ?)`,
      [valid, JSON.stringify(DEFAULT_AUTOPILOT_RULES), now],
    );
    return {
      side: valid,
      enabled: false,
      maxNightlyDelta: 10,
      staleHours: 36,
      biometricSource: "auto",
      useBiometrics: true,
      useChecklist: true,
      usePresenceAutoOff: false,
      presenceAbsentMin: 15,
      rules: [...DEFAULT_AUTOPILOT_RULES],
      updatedAt: now,
    };
  }
  const parsed = parseRules(row.rules_json);
  return {
    side: valid,
    enabled: Boolean(row.enabled),
    maxNightlyDelta: Math.max(1, Math.min(25, Math.round(row.max_nightly_delta || 10))),
    staleHours: Math.max(6, Math.min(168, Math.round(row.stale_hours || 36))),
    biometricSource: row.biometric_source || "auto",
    useBiometrics: Boolean(row.use_biometrics),
    useChecklist: Boolean(row.use_checklist),
    usePresenceAutoOff: Boolean(row.use_presence_auto_off),
    presenceAbsentMin: Math.max(15, Math.min(120, Math.round(row.presence_absent_min || 15))),
    rules: row.rules_json === "[]" ? [...DEFAULT_AUTOPILOT_RULES] : parsed,
    updatedAt: row.updated_at,
  };
}

export function updateAutopilotConfig(
  db: HealthDb,
  side: PodSide,
  patch: Partial<Omit<AutopilotConfig, "side" | "updatedAt">>,
): AutopilotConfig {
  const valid = assertSide(side);
  const current = getAutopilotConfig(db, valid);
  const maxNightlyDelta =
    patch.maxNightlyDelta !== undefined
      ? Math.max(1, Math.min(25, Math.round(Number(patch.maxNightlyDelta))))
      : current.maxNightlyDelta;
  if (!Number.isFinite(maxNightlyDelta)) {
    throw new Error("maxNightlyDelta must be a finite number");
  }
  const staleHours =
    patch.staleHours !== undefined
      ? Math.max(6, Math.min(168, Math.round(Number(patch.staleHours))))
      : current.staleHours;
  const presenceAbsentMin =
    patch.presenceAbsentMin !== undefined
      ? Math.max(15, Math.min(120, Math.round(Number(patch.presenceAbsentMin))))
      : current.presenceAbsentMin;

  let rules = current.rules;
  if (patch.rules !== undefined) {
    if (!Array.isArray(patch.rules)) {
      throw new Error("rules must be an array");
    }
    rules = patch.rules.map((rule, idx) => {
      if (!rule || typeof rule !== "object") {
        throw new Error("Each rule must be an object");
      }
      const kind = rule.kind;
      if (
        kind !== "hrv_dip" &&
        kind !== "elevated_rhr" &&
        kind !== "high_strain" &&
        kind !== "checklist_item"
      ) {
        throw new Error(`Invalid autopilot rule kind: ${String(kind)}`);
      }
      if (kind === "checklist_item") {
        const itemId = Number(rule.itemId);
        if (!Number.isInteger(itemId) || itemId <= 0) {
          throw new Error("Checklist autopilot rules must specify a positive integer itemId");
        }
      }
      const delta = Math.round(Number(rule.delta));
      if (!Number.isFinite(delta) || delta < -25 || delta > 25) {
        throw new Error("Rule delta must be between -25 and 25");
      }
      return {
        id:
          typeof rule.id === "string" && rule.id.trim()
            ? rule.id.trim().slice(0, 64)
            : `rule-${idx + 1}`,
        kind,
        enabled: rule.enabled !== false,
        ...(kind === "checklist_item" ? { itemId: Math.trunc(Number(rule.itemId)) } : {}),
        ...(rule.threshold !== undefined && Number.isFinite(Number(rule.threshold))
          ? { threshold: Number(rule.threshold) }
          : {}),
        delta,
        ...(typeof rule.note === "string" && rule.note.trim()
          ? { note: rule.note.trim().slice(0, 140) }
          : {}),
      };
    });
  }

  const next: AutopilotConfig = {
    side: valid,
    enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : current.enabled,
    maxNightlyDelta,
    staleHours,
    biometricSource:
      typeof patch.biometricSource === "string" && patch.biometricSource.trim()
        ? patch.biometricSource.trim().toLowerCase()
        : current.biometricSource,
    useBiometrics:
      patch.useBiometrics !== undefined ? Boolean(patch.useBiometrics) : current.useBiometrics,
    useChecklist:
      patch.useChecklist !== undefined ? Boolean(patch.useChecklist) : current.useChecklist,
    usePresenceAutoOff:
      patch.usePresenceAutoOff !== undefined
        ? Boolean(patch.usePresenceAutoOff)
        : current.usePresenceAutoOff,
    presenceAbsentMin,
    rules,
    updatedAt: new Date().toISOString(),
  };

  db.run(
    `INSERT INTO autopilot_config
       (side, enabled, max_nightly_delta, stale_hours, biometric_source, use_biometrics, use_checklist, use_presence_auto_off, presence_absent_min, rules_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(side) DO UPDATE SET
       enabled=excluded.enabled,
       max_nightly_delta=excluded.max_nightly_delta,
       stale_hours=excluded.stale_hours,
       biometric_source=excluded.biometric_source,
       use_biometrics=excluded.use_biometrics,
       use_checklist=excluded.use_checklist,
       use_presence_auto_off=excluded.use_presence_auto_off,
       presence_absent_min=excluded.presence_absent_min,
       rules_json=excluded.rules_json,
       updated_at=excluded.updated_at`,
    [
      next.side,
      next.enabled ? 1 : 0,
      next.maxNightlyDelta,
      next.staleHours,
      next.biometricSource,
      next.useBiometrics ? 1 : 0,
      next.useChecklist ? 1 : 0,
      next.usePresenceAutoOff ? 1 : 0,
      next.presenceAbsentMin,
      JSON.stringify(next.rules),
      next.updatedAt,
    ],
  );
  return next;
}

export function evaluateAutopilot(
  db: HealthDb,
  side: PodSide = "solo",
  at: Date = new Date(),
): AutopilotPreview {
  const validSide = assertSide(side);
  const config = getAutopilotConfig(db, validSide);
  const profile = profileFor(at);
  const points = getPoints(db, profile, validSide);

  // Never use experimental sources (like Free Sleep HRV/breathing) in Autopilot.
  const requestedSource =
    config.biometricSource === "auto" ? undefined : config.biometricSource;
  const resolvedSource = resolveBiometricSource(db, requestedSource, {
    excludeExperimental: true,
  });
  const stability = getPhysiologyStability(db, 30, resolvedSource);
  const latestTrend = getTrends(db, 30, resolvedSource).at(-1) ?? null;

  let biometricsAgeHours: number | null = null;
  let biometricsFresh = false;
  if (latestTrend && !latestTrend.experimental) {
    // Anchor end-of-day wake stamp so same-morning or previous-morning exports count accurately.
    const latestMs = Date.parse(`${latestTrend.date}T08:00:00`);
    if (!Number.isNaN(latestMs)) {
      biometricsAgeHours = Math.max(0, Math.round(((at.getTime() - latestMs) / 3600000) * 10) / 10);
      biometricsFresh = biometricsAgeHours <= config.staleHours;
    }
  }

  const today = todayLocal(at);
  const checklistToday = getDayChecklist(db, today);
  const completedItemIds = new Set(
    checklistToday.filter((item) => item.completed).map((item) => item.id),
  );
  const itemNamesById = new Map(listItems(db, true).map((item) => [item.id, item.name]));

  const triggeredRules: AutopilotRuleEvaluation[] = [];
  const skippedRules: AutopilotRuleEvaluation[] = [];

  for (const rule of config.rules) {
    if (!rule.enabled) continue;

    if (rule.kind === "checklist_item") {
      if (!config.useChecklist) {
        skippedRules.push({
          ruleId: rule.id,
          kind: rule.kind,
          triggered: false,
          skipped: true,
          delta: 0,
          reason: "Checklist rules disabled in Autopilot config",
        });
        continue;
      }
      const itemId = rule.itemId;
      if (!itemId || !Number.isInteger(itemId)) {
        skippedRules.push({
          ruleId: rule.id,
          kind: rule.kind,
          triggered: false,
          skipped: true,
          delta: 0,
          reason: "Checklist rule missing valid itemId",
        });
        continue;
      }
      const itemName = itemNamesById.get(itemId) ?? `Item #${itemId}`;
      if (completedItemIds.has(itemId)) {
        triggeredRules.push({
          ruleId: rule.id,
          kind: rule.kind,
          triggered: true,
          skipped: false,
          delta: rule.delta,
          reason: `Checklist #${itemId} (${itemName}) checked today (${rule.delta > 0 ? "+" : ""}${rule.delta})`,
        });
      }
      continue;
    }

    // Biometric rules
    if (!config.useBiometrics) {
      skippedRules.push({
        ruleId: rule.id,
        kind: rule.kind,
        triggered: false,
        skipped: true,
        delta: 0,
        reason: "Biometric rules disabled in Autopilot config",
      });
      continue;
    }

    if (stability.experimental || latestTrend?.experimental) {
      skippedRules.push({
        ruleId: rule.id,
        kind: rule.kind,
        triggered: false,
        skipped: true,
        delta: 0,
        reason: `Skipped ${rule.kind}: source '${resolvedSource}' is experimental`,
      });
      continue;
    }

    if (!biometricsFresh || !latestTrend) {
      skippedRules.push({
        ruleId: rule.id,
        kind: rule.kind,
        triggered: false,
        skipped: true,
        delta: 0,
        reason:
          biometricsAgeHours === null
            ? `Skipped ${rule.kind}: no non-experimental biometric data`
            : `Skipped ${rule.kind}: biometrics stale (${biometricsAgeHours}h > ${config.staleHours}h)`,
      });
      continue;
    }

    if (rule.kind === "hrv_dip") {
      const mean = stability.baselines.hrvMean;
      const latest = stability.latest?.hrv ?? null;
      const pctThreshold = rule.threshold ?? 10;
      if (mean !== null && mean > 0 && latest !== null) {
        const dropPct = ((mean - latest) / mean) * 100;
        if (dropPct >= pctThreshold) {
          triggeredRules.push({
            ruleId: rule.id,
            kind: rule.kind,
            triggered: true,
            skipped: false,
            delta: rule.delta,
            reason: `HRV ${Math.round(latest)} ms is ${Math.round(dropPct)}% below 30d ${resolvedSource} baseline (${Math.round(mean)} ms)`,
          });
        }
      }
    } else if (rule.kind === "elevated_rhr") {
      const dRhr = stability.deltas.rhr;
      const bpmThreshold = rule.threshold ?? 3;
      if (dRhr !== null && dRhr >= bpmThreshold) {
        triggeredRules.push({
          ruleId: rule.id,
          kind: rule.kind,
          triggered: true,
          skipped: false,
          delta: rule.delta,
          reason: `RHR is +${dRhr.toFixed(1)} bpm above 30d ${resolvedSource} baseline`,
        });
      }
    } else if (rule.kind === "high_strain") {
      const strain = latestTrend.strain;
      const threshold = rule.threshold ?? 14;
      if (strain !== null && strain >= threshold) {
        triggeredRules.push({
          ruleId: rule.id,
          kind: rule.kind,
          triggered: true,
          skipped: false,
          delta: rule.delta,
          reason: `Day strain ${strain.toFixed(1)} >= ${threshold} (${resolvedSource})`,
        });
      }
    }
  }

  const rawDelta = triggeredRules.reduce((sum, r) => sum + r.delta, 0);
  const cappedDelta = Math.max(
    -config.maxNightlyDelta,
    Math.min(config.maxNightlyDelta, rawDelta),
  );
  const capped = cappedDelta !== rawDelta;

  const stages = points.map((pt) => {
    const adjustedLevel = boundLevel(pt.level + cappedDelta);
    return {
      time: pt.time,
      label: pt.label,
      baseLevel: pt.level,
      adjustedLevel,
      delta: adjustedLevel - pt.level,
    };
  });

  return {
    side: validSide,
    profile,
    enabled: config.enabled,
    maxNightlyDelta: config.maxNightlyDelta,
    staleHours: config.staleHours,
    biometricSource: resolvedSource,
    biometricsFresh,
    biometricsAgeHours,
    latestBiometricDate: latestTrend?.date ?? null,
    rawDelta,
    cappedDelta,
    capped,
    triggeredRules,
    skippedRules,
    stages,
  };
}

export function logAutopilotDecision(
  db: HealthDb,
  entry: {
    at?: Date;
    side: PodSide;
    profile: string;
    pointTime: string;
    baseLevel: number;
    adjustedLevel: number;
    delta: number;
    applied: boolean;
    reasons: string[];
    skippedReasons: string[];
  },
): void {
  db.run(
    `INSERT INTO autopilot_logs
       (at, side, profile, point_time, base_level, adjusted_level, delta, applied, reasons_json, skipped_reasons_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      (entry.at ?? new Date()).toISOString(),
      entry.side,
      entry.profile,
      entry.pointTime,
      entry.baseLevel,
      entry.adjustedLevel,
      entry.delta,
      entry.applied ? 1 : 0,
      JSON.stringify(entry.reasons),
      JSON.stringify(entry.skippedReasons),
    ],
  );
}

export function listAutopilotLogs(db: HealthDb, limit = 30): AutopilotLogEntry[] {
  const safeLimit = Math.max(1, Math.min(200, Math.round(limit)));
  const rows = db.all<{
    id: number;
    at: string;
    side: string;
    profile: string;
    point_time: string;
    base_level: number;
    adjusted_level: number;
    delta: number;
    applied: number;
    reasons_json: string;
    skipped_reasons_json: string;
  }>("SELECT * FROM autopilot_logs ORDER BY id DESC LIMIT ?", [safeLimit]);

  return rows.map((row) => ({
    id: row.id,
    at: row.at,
    side: row.side as PodSide,
    profile: row.profile,
    pointTime: row.point_time,
    baseLevel: row.base_level,
    adjustedLevel: row.adjusted_level,
    delta: row.delta,
    applied: Boolean(row.applied),
    reasons: safeJsonStringArray(row.reasons_json),
    skippedReasons: safeJsonStringArray(row.skipped_reasons_json),
  }));
}

function safeJsonStringArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

/**
 * Debounced bed presence tracker for Free Sleep.
 * Starts in `unknown` on daemon/Pod restart so an initial `present: false` NEVER turns off the bed.
 * Auto-off triggers ONLY after observing a real `present: true -> present: false` transition
 * held continuously for at least `absentThresholdMin` minutes (minimum 15 min).
 */
export class PresenceAutoOffTracker {
  private readonly states = new Map<
    PodSide,
    {
      hasSeenPresent: boolean;
      currentlyPresent: boolean | null;
      absentSinceMs: number | null;
      triggeredForAbsence: boolean;
    }
  >();

  observe(
    side: PodSide,
    present: boolean,
    atMs = Date.now(),
    absentThresholdMin = 15,
  ): { shouldAutoOff: boolean; absentMinutes: number } {
    const minMinutes = Math.max(15, absentThresholdMin);
    let state = this.states.get(side);
    if (!state) {
      state = {
        hasSeenPresent: false,
        currentlyPresent: null,
        absentSinceMs: null,
        triggeredForAbsence: false,
      };
      this.states.set(side, state);
    }

    if (present) {
      state.hasSeenPresent = true;
      state.currentlyPresent = true;
      state.absentSinceMs = null;
      state.triggeredForAbsence = false;
      return { shouldAutoOff: false, absentMinutes: 0 };
    }

    // Ignore absent readings until we have observed a real present state after startup.
    if (!state.hasSeenPresent) {
      state.currentlyPresent = false;
      return { shouldAutoOff: false, absentMinutes: 0 };
    }

    if (state.currentlyPresent !== false || state.absentSinceMs === null) {
      state.currentlyPresent = false;
      state.absentSinceMs = atMs;
      return { shouldAutoOff: false, absentMinutes: 0 };
    }

    const absentMinutes = (atMs - state.absentSinceMs) / 60000;
    if (!state.triggeredForAbsence && absentMinutes >= minMinutes) {
      state.triggeredForAbsence = true;
      return { shouldAutoOff: true, absentMinutes };
    }

    return { shouldAutoOff: false, absentMinutes };
  }

  reset(side?: PodSide): void {
    if (side) {
      this.states.delete(side);
    } else {
      this.states.clear();
    }
  }
}
