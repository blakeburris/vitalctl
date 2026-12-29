import type { PodSide, VitalctlConfig } from "./config.js";
import { boundLevel, type PodAdapter } from "./adapters/types.js";
import {
  evaluateAutopilot,
  getAutopilotConfig,
  logAutopilotDecision,
} from "./autopilot.js";
import { HealthDb } from "./db/client.js";
import {
  activeScheduledSides,
  getPoints,
  getScheduleState,
  getZoneState,
  isAwayActive,
  profileFor,
  resolveActivePoint,
  setAwayUntil,
  type ProfileId,
} from "./db/schedule.js";
import { logPodAction } from "./log.js";
import { PodService } from "./pod-service.js";

export interface SchedulerOptions {
  db: HealthDb;
  adapter: PodAdapter;
  config: VitalctlConfig;
  pod?: PodService;
  intervalMs?: number;
  now?: () => Date;
}

export interface ZoneTickResult {
  skipped: boolean;
  reason?: string;
  side: PodSide;
  profile?: ProfileId;
  point?: { time: string; level: number; label?: string | null } | null;
  applied?: boolean;
  verified?: boolean;
}

export interface TickResult {
  skipped: boolean;
  reason?: string;
  side?: PodSide;
  profile?: ProfileId;
  point?: { time: string; level: number; label?: string | null } | null;
  applied?: boolean;
  verified?: boolean;
  zones?: Partial<Record<PodSide, ZoneTickResult>>;
}

export class CurveScheduler {
  private timer: NodeJS.Timeout | null = null;
  private readonly db: HealthDb;
  private readonly pod: PodService;
  private readonly intervalMs: number;
  private readonly now: () => Date;
  lastTick: TickResult | null = null;

  constructor(options: SchedulerOptions) {
    this.db = options.db;
    this.pod =
      options.pod ??
      new PodService({
        db: options.db,
        adapter: options.adapter,
        config: options.config,
      });
    this.intervalMs = options.intervalMs ?? 15 * 60 * 1000;
    this.now = options.now ?? (() => new Date());
  }

  start(): void {
    if (this.timer) return;
    void this.tick();
    this.timer = setInterval(() => {
      void this.tick();
    }, this.intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(at?: Date): Promise<TickResult> {
    const date = at ?? this.now();
    const state = getScheduleState(this.db);
    const sides = activeScheduledSides(state);
    const results: Partial<Record<PodSide, ZoneTickResult>> = {};

    for (const side of sides) {
      results[side] = await this.tickZone(side, date);
    }

    const ordered = sides.map((side) => results[side]!);
    const appliedOne = ordered.find((r) => r.applied);
    const failedOne = ordered.find((r) => !r.skipped && r.applied === false);
    const summarySource =
      appliedOne ??
      failedOne ??
      results[state.scheduledSide] ??
      ordered[0];

    this.lastTick = {
      ...summarySource,
      zones: results,
    };
    return this.lastTick;
  }

  private async tickZone(side: PodSide, date: Date): Promise<ZoneTickResult> {
    let zone = getZoneState(this.db, side);
    if (!zone.enabled) {
      return { skipped: true, reason: "disabled", side };
    }

    if (zone.awayUntil) {
      if (isAwayActive(zone, date)) {
        return { skipped: true, reason: "away", side };
      }
      setAwayUntil(this.db, null, side);
      zone = getZoneState(this.db, side);
      logPodAction(this.db, {
        action: "schedule-away-expired",
        side,
        source: "scheduler",
        ok: true,
        detail: "Away window ended; schedule resumed",
      });
      this.pod.syncStatusFile();
    }

    if (zone.paused) {
      return { skipped: true, reason: "paused", side };
    }

    const profile = profileFor(date);
    const points = getPoints(this.db, profile, side);
    const point = resolveActivePoint(points, date);
    if (!point) {
      return { skipped: true, reason: "no-points", side, profile };
    }

    const autopilotConfig = getAutopilotConfig(this.db, side);
    const preview = autopilotConfig.enabled ? evaluateAutopilot(this.db, side, date) : null;
    const effectiveDelta = preview ? preview.cappedDelta : 0;
    const effectiveLevel = boundLevel(point.level + effectiveDelta);
    const effectivePoint = { ...point, level: effectiveLevel };

    const already =
      zone.lastAppliedProfile === profile &&
      zone.lastAppliedPoint === point.time &&
      zone.lastAppliedLevel === effectiveLevel &&
      recentlyApplied(zone.lastAppliedAt, date);

    if (already) {
      return {
        skipped: true,
        reason: "already-applied",
        side,
        profile,
        point: effectivePoint,
      };
    }

    try {
      await this.pod.applyScheduledStage({
        profile,
        point: effectivePoint,
        side,
        date,
      });
      if (preview) {
        logAutopilotDecision(this.db, {
          at: date,
          side,
          profile,
          pointTime: point.time,
          baseLevel: point.level,
          adjustedLevel: effectiveLevel,
          delta: effectiveLevel - point.level,
          applied: true,
          reasons: preview.triggeredRules.map((r) => r.reason),
          skippedReasons: preview.skippedRules.map((r) => r.reason),
        });
      }
      return {
        skipped: false,
        side,
        profile,
        point: effectivePoint,
        applied: true,
        verified: true,
      };
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      if (preview) {
        logAutopilotDecision(this.db, {
          at: date,
          side,
          profile,
          pointTime: point.time,
          baseLevel: point.level,
          adjustedLevel: effectiveLevel,
          delta: effectiveLevel - point.level,
          applied: false,
          reasons: preview.triggeredRules.map((r) => r.reason),
          skippedReasons: [...preview.skippedRules.map((r) => r.reason), `Stage error: ${detail}`],
        });
      }
      return {
        skipped: false,
        side,
        profile,
        point: effectivePoint,
        applied: false,
        verified: false,
        reason: detail,
      };
    }
  }
}

function recentlyApplied(iso: string | null, date: Date): boolean {
  if (!iso) return false;
  const prev = Date.parse(iso);
  if (Number.isNaN(prev)) return false;
  return date.getTime() - prev < 18 * 60 * 60 * 1000;
}
