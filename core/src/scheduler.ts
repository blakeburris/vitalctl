import type { VitalctlConfig } from "./config.js";
import type { PodAdapter } from "./adapters/types.js";
import { HealthDb } from "./db/client.js";
import {
  getPoints,
  getScheduleState,
  markApplied,
  profileFor,
  resolveActivePoint,
  type ProfileId,
} from "./db/schedule.js";
import { logPodAction } from "./log.js";

export interface SchedulerOptions {
  db: HealthDb;
  adapter: PodAdapter;
  config: VitalctlConfig;
  intervalMs?: number;
  now?: () => Date;
}

export interface TickResult {
  skipped: boolean;
  reason?: string;
  profile?: ProfileId;
  point?: { time: string; level: number; label?: string | null } | null;
  applied?: boolean;
}

export class CurveScheduler {
  private timer: NodeJS.Timeout | null = null;
  private readonly db: HealthDb;
  private readonly adapter: PodAdapter;
  private readonly intervalMs: number;
  private readonly now: () => Date;
  lastTick: TickResult | null = null;

  constructor(options: SchedulerOptions) {
    this.db = options.db;
    this.adapter = options.adapter;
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
    if (!state.enabled) {
      this.lastTick = { skipped: true, reason: "disabled" };
      return this.lastTick;
    }
    if (state.paused) {
      this.lastTick = { skipped: true, reason: "paused" };
      return this.lastTick;
    }

    const profile = profileFor(date);
    const points = getPoints(this.db, profile);
    const point = resolveActivePoint(points, date);
    if (!point) {
      this.lastTick = { skipped: true, reason: "no-points", profile };
      return this.lastTick;
    }

    const already =
      state.lastAppliedProfile === profile &&
      state.lastAppliedPoint === point.time &&
      state.lastAppliedLevel === point.level &&
      recentlyApplied(state.lastAppliedAt, date);

    if (already) {
      this.lastTick = { skipped: true, reason: "already-applied", profile, point };
      return this.lastTick;
    }

    try {
      await this.adapter.setTemp(point.level, state.activeSide);
      markApplied(this.db, profile, point.time, point.level);
      this.db.run(
        "UPDATE pod_state SET powered = 1, level = ?, side = ?, adapter = ?, updated_at = ? WHERE id = 1",
        [point.level, state.activeSide, this.adapter.name, new Date().toISOString()],
      );
      logPodAction(this.db, {
        action: "schedule-temp",
        side: state.activeSide,
        level: point.level,
        source: "scheduler",
        ok: true,
        detail: `${profile} ${point.time} ${point.label ?? ""}`.trim(),
      });
      this.lastTick = { skipped: false, profile, point, applied: true };
      return this.lastTick;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      logPodAction(this.db, {
        action: "schedule-temp",
        side: state.activeSide,
        level: point.level,
        source: "scheduler",
        ok: false,
        detail,
      });
      this.lastTick = { skipped: false, profile, point, applied: false, reason: detail };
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
