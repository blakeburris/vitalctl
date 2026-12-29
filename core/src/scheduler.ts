import type { PodSide, VitalctlConfig } from "./config.js";
import type { PodAdapter } from "./adapters/types.js";
import { HealthDb } from "./db/client.js";
import {
  getPoints,
  getScheduleState,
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

export interface TickResult {
  skipped: boolean;
  reason?: string;
  side?: PodSide;
  profile?: ProfileId;
  point?: { time: string; level: number; label?: string | null } | null;
  applied?: boolean;
  verified?: boolean;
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
    let state = getScheduleState(this.db);
    const targetSide = state.scheduledSide;
    if (!state.enabled) {
      this.lastTick = { skipped: true, reason: "disabled", side: targetSide };
      return this.lastTick;
    }

    if (state.awayUntil) {
      if (isAwayActive(state, date)) {
        this.lastTick = { skipped: true, reason: "away", side: targetSide };
        return this.lastTick;
      }
      // Away window ended — clear away_until and resume normal scheduling.
      state = setAwayUntil(this.db, null);
      logPodAction(this.db, {
        action: "schedule-away-expired",
        side: targetSide,
        source: "scheduler",
        ok: true,
        detail: "Away window ended; schedule resumed",
      });
      this.pod.syncStatusFile();
    }

    if (state.paused) {
      this.lastTick = { skipped: true, reason: "paused", side: targetSide };
      return this.lastTick;
    }

    const profile = profileFor(date);
    const points = getPoints(this.db, profile);
    const point = resolveActivePoint(points, date);
    if (!point) {
      this.lastTick = { skipped: true, reason: "no-points", side: targetSide, profile };
      return this.lastTick;
    }

    const already =
      state.lastAppliedProfile === profile &&
      state.lastAppliedPoint === point.time &&
      state.lastAppliedLevel === point.level &&
      recentlyApplied(state.lastAppliedAt, date);

    if (already) {
      this.lastTick = {
        skipped: true,
        reason: "already-applied",
        side: targetSide,
        profile,
        point,
      };
      return this.lastTick;
    }

    try {
      await this.pod.applyScheduledStage({
        profile,
        point,
        side: targetSide,
        date,
      });
      this.lastTick = {
        skipped: false,
        side: targetSide,
        profile,
        point,
        applied: true,
        verified: true,
      };
      return this.lastTick;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.lastTick = {
        skipped: false,
        side: targetSide,
        profile,
        point,
        applied: false,
        verified: false,
        reason: detail,
      };
      return this.lastTick;
    }
  }
}

function recentlyApplied(iso: string | null, date: Date): boolean {
  if (!iso) return false;
  const prev = Date.parse(iso);
  if (Number.isNaN(prev)) return false;
  return date.getTime() - prev < 18 * 60 * 60 * 1000;
}
