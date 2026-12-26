import type { PodSide } from "./config.js";
import { assertSide, clampLevel, type PodStatus } from "./adapters/types.js";
import type { Runtime } from "./runtime.js";
import {
  applyWinterWarmup,
  getSchedule,
  getScheduleState,
  profileFor,
  replaceProfilePoints,
  resolveActivePoint,
  setActiveSide,
  setEnabled,
  setPaused,
  getPoints,
  type ProfileId,
} from "./db/schedule.js";
import { logPodAction, recentPodLogs } from "./log.js";
import { writeStatusAtomic, type StatusFile } from "./status.js";

export class PodService {
  constructor(private readonly runtime: Runtime) {}

  async refreshStatus(): Promise<PodStatus> {
    const side = getScheduleState(this.runtime.db).activeSide;
    try {
      const status = await this.runtime.adapter.status(side);
      this.persistPod(status);
      this.writeStatus(status);
      return status;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const fallback = this.cachedStatus(message);
      this.writeStatus(fallback);
      return fallback;
    }
  }

  async setPower(on: boolean, side?: string, source = "api"): Promise<PodStatus> {
    const useSide = assertSide(side ?? getScheduleState(this.runtime.db).activeSide);
    setActiveSide(this.runtime.db, useSide);
    try {
      const status = on
        ? await this.runtime.adapter.powerOn(useSide)
        : await this.runtime.adapter.powerOff(useSide);
      this.persistPod(status);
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
  }

  async setTemp(level: number, side?: string, source = "api"): Promise<PodStatus> {
    const useSide = assertSide(side ?? getScheduleState(this.runtime.db).activeSide);
    const next = clampLevel(level);
    setActiveSide(this.runtime.db, useSide);
    try {
      const status = await this.runtime.adapter.setTemp(next, useSide);
      this.persistPod(status);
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

  async nudge(delta: number, source = "api"): Promise<PodStatus> {
    const current = await this.refreshStatus();
    return this.setTemp(current.level + delta, current.side, source);
  }

  setSide(side: string) {
    return setActiveSide(this.runtime.db, assertSide(side));
  }

  pauseSchedule(paused: boolean, source = "api") {
    const state = setPaused(this.runtime.db, paused);
    logPodAction(this.runtime.db, {
      action: paused ? "schedule-pause" : "schedule-resume",
      source,
      ok: true,
    });
    void this.refreshStatus();
    return state;
  }

  toggleSchedule(source = "api") {
    const state = getScheduleState(this.runtime.db);
    return this.pauseSchedule(!state.paused, source);
  }

  setScheduleEnabled(enabled: boolean) {
    return setEnabled(this.runtime.db, enabled);
  }

  getSchedule() {
    return getSchedule(this.runtime.db);
  }

  updateProfile(
    profileId: ProfileId,
    points: Array<{ time: string; level: number; label?: string }>,
  ) {
    replaceProfilePoints(this.runtime.db, profileId, points);
    return getSchedule(this.runtime.db);
  }

  winterWarmup() {
    return applyWinterWarmup(this.runtime.db);
  }

  logs(limit = 50) {
    return recentPodLogs(this.runtime.db, limit);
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
      dashboardUrl: `http://${this.runtime.config.host}:${this.runtime.config.port}/`,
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
    writeStatusAtomic(this.runtime.config.statusFile, this.snapshotStatus(status));
  }

  private cachedStatus(error: string): PodStatus {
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
      error,
    };
  }
}
