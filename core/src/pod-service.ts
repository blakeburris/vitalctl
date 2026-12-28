import type { PodSide } from "./config.js";
import { assertSide, boundLevel, clampLevel, type PodStatus } from "./adapters/types.js";
import type { Runtime } from "./runtime.js";
import {
  applyWinterWarmup,
  getSchedule,
  getScheduleState,
  markApplied,
  profileFor,
  replaceProfilePoints,
  resolveActivePoint,
  setActiveSide,
  setPaused,
  getPoints,
  type ProfileId,
} from "./db/schedule.js";
import { logPodAction, recentPodLogs } from "./log.js";
import { writeStatusAtomic, type StatusFile } from "./status.js";

const STATUS_CACHE_TTL_MS = 25_000;

export class PodService {
  private mutationChain: Promise<unknown> = Promise.resolve();
  private lastStatus: PodStatus | null = null;
  private lastRefreshAt = 0;

  constructor(private readonly runtime: Runtime) {}

  private serialize<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.mutationChain.then(fn, fn);
    this.mutationChain = next.catch(() => undefined);
    return next;
  }

  async getStatus(force = false): Promise<PodStatus> {
    const side = getScheduleState(this.runtime.db).activeSide;
    if (
      !force &&
      this.lastStatus &&
      this.lastStatus.side === side &&
      Date.now() - this.lastRefreshAt < STATUS_CACHE_TTL_MS
    ) {
      return this.lastStatus;
    }
    return this.refreshStatus();
  }

  async refreshStatus(): Promise<PodStatus> {
    const side = getScheduleState(this.runtime.db).activeSide;
    try {
      const status = await this.runtime.adapter.status(side);
      this.persistPod(status);
      this.lastStatus = status;
      this.lastRefreshAt = Date.now();
      this.writeStatus(status);
      return status;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const fallback = this.cachedStatus(message);
      this.lastStatus = fallback;
      this.lastRefreshAt = Date.now();
      this.writeStatus(fallback);
      return fallback;
    }
  }

  setPower(on: boolean, side?: string, source = "api"): Promise<PodStatus> {
    return this.serialize(async () => {
      const useSide = assertSide(side ?? getScheduleState(this.runtime.db).activeSide);
      setActiveSide(this.runtime.db, useSide);
      try {
        const status = on
          ? await this.runtime.adapter.powerOn(useSide)
          : await this.runtime.adapter.powerOff(useSide);
        this.persistPod(status);
        this.lastStatus = status;
        this.lastRefreshAt = Date.now();
        if (!on) {
          // Suppress re-applying the currently active overnight stage after manual Power Off.
          const now = new Date();
          const profile = profileFor(now);
          const active = resolveActivePoint(getPoints(this.runtime.db, profile), now);
          if (active) {
            markApplied(this.runtime.db, profile, active.time, active.level, now.toISOString());
          }
        }
        logPodAction(this.runtime.db, {
          action: on ? "on" : "off",
          side: useSide,
          source,
          ok: true,
        });
        this.writeStatus(status);
        return status;
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        logPodAction(this.runtime.db, {
          action: on ? "on" : "off",
          side: useSide,
          source,
          ok: false,
          detail,
        });
        throw error;
      }
    });
  }

  setTemp(level: number, side?: string, source = "api"): Promise<PodStatus> {
    return this.serialize(() => this.setTempUnlocked(level, side, source));
  }

  private async setTempUnlocked(level: number, side?: string, source = "api"): Promise<PodStatus> {
    const useSide = assertSide(side ?? getScheduleState(this.runtime.db).activeSide);
    const next = clampLevel(level);
    setActiveSide(this.runtime.db, useSide);
    try {
      const status = await this.runtime.adapter.setTemp(next, useSide);
      this.persistPod(status);
      this.lastStatus = status;
      this.lastRefreshAt = Date.now();
      logPodAction(this.runtime.db, {
        action: "temp",
        side: useSide,
        level: next,
        source,
        ok: true,
      });
      this.writeStatus(status);
      return status;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      logPodAction(this.runtime.db, {
        action: "temp",
        side: useSide,
        level: next,
        source,
        ok: false,
        detail,
      });
      throw error;
    }
  }

  nudge(delta: number, source = "api"): Promise<PodStatus> {
    if (!Number.isFinite(delta)) {
      return Promise.reject(new Error("Temperature delta must be a number"));
    }
    return this.serialize(async () => {
      const current = await this.refreshStatus();
      if (current.error) {
        throw new Error(`Cannot nudge while Pod is unreachable: ${current.error}`);
      }
      const next = boundLevel(current.level + delta);
      return this.setTempUnlocked(next, current.side, source);
    });
  }

  setSide(side: string) {
    const valid = assertSide(side);
    this.lastRefreshAt = 0;
    return setActiveSide(this.runtime.db, valid);
  }

  pauseSchedule(paused: boolean, source = "api") {
    const state = setPaused(this.runtime.db, paused);
    logPodAction(this.runtime.db, {
      action: paused ? "schedule-pause" : "schedule-resume",
      source,
      ok: true,
    });
    this.writeStatus(this.lastStatus ?? this.cachedStatus());
    return state;
  }

  toggleSchedule(source = "api") {
    const state = getScheduleState(this.runtime.db);
    return this.pauseSchedule(!state.paused, source);
  }

  getSchedule() {
    const now = new Date();
    const profile = profileFor(now);
    const schedule = getSchedule(this.runtime.db);
    const activePoint = resolveActivePoint(schedule.profiles[profile], now);
    return {
      ...schedule,
      currentProfile: profile,
      activePoint,
    };
  }

  updateProfile(
    profileId: ProfileId,
    points: Array<{ time: string; level: number; label?: string | null }>,
  ) {
    replaceProfilePoints(this.runtime.db, profileId, points);
    return this.getSchedule();
  }

  winterWarmup() {
    applyWinterWarmup(this.runtime.db);
    return this.getSchedule();
  }

  logs(limit = 50) {
    const safeLimit = Number.isFinite(limit) ? Math.max(1, Math.min(500, Math.round(limit))) : 50;
    return recentPodLogs(this.runtime.db, safeLimit);
  }

  snapshotStatus(status?: PodStatus): StatusFile {
    const schedule = getScheduleState(this.runtime.db);
    const now = new Date();
    const profile = profileFor(now);
    const point = resolveActivePoint(getPoints(this.runtime.db, profile), now);
    const cached = this.runtime.db.get<{
      powered: number;
      side: string;
      level: number;
    }>("SELECT powered, side, level FROM pod_state WHERE id = 1");
    const level = status?.level ?? cached?.level ?? 0;
    const host = this.runtime.config.host === "0.0.0.0" ? "127.0.0.1" : this.runtime.config.host;
    return {
      updatedAt: new Date().toISOString(),
      adapter: this.runtime.adapter.name,
      demo: this.runtime.config.demo,
      powered: status?.powered ?? Boolean(cached?.powered),
      side: status?.side ?? cached?.side ?? schedule.activeSide,
      level,
      targetLevel: status?.targetLevel ?? level,
      currentTempF: status?.currentTempF ?? null,
      scheduleEnabled: schedule.enabled,
      schedulePaused: schedule.paused,
      profile,
      activePoint: point,
      dashboardUrl: `http://${host}:${this.runtime.config.port}/vitalctl`,
      error: status?.error,
    };
  }

  private persistPod(status: PodStatus): void {
    this.runtime.db.run(
      "UPDATE pod_state SET powered = ?, side = ?, level = ?, adapter = ?, updated_at = ? WHERE id = 1",
      [
        status.powered ? 1 : 0,
        status.side,
        status.level,
        status.adapter,
        new Date().toISOString(),
      ],
    );
  }

  private writeStatus(status: PodStatus): void {
    try {
      writeStatusAtomic(this.runtime.config.statusFile, this.snapshotStatus(status));
    } catch {
      // keep API responsive even if status file directory is read-only
    }
  }

  private cachedStatus(error?: string): PodStatus {
    const cached = this.runtime.db.get<{
      powered: number;
      side: string;
      level: number;
    }>("SELECT powered, side, level FROM pod_state WHERE id = 1");
    return {
      adapter: this.runtime.adapter.name,
      powered: Boolean(cached?.powered),
      side: (cached?.side as PodSide) || "solo",
      level: cached?.level ?? 0,
      targetLevel: cached?.level ?? 0,
      currentTempF: null,
      targetTempF: null,
      sides: {},
      ...(error ? { error } : {}),
    };
  }
}
