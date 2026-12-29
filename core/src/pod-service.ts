import type { PodSide, VitalctlConfig } from "./config.js";
import { assertSide, boundLevel, clampLevel, type PodAdapter, type PodStatus } from "./adapters/types.js";
import {
  acknowledgeAlert,
  acknowledgeAllAlerts,
  listAlerts,
  raiseAlert,
  resolveAlerts,
  type AlertDispatchHooks,
  type PodAlert,
} from "./alerts.js";
import type { HealthDb } from "./db/client.js";
import {
  activeScheduledSides,
  applyWinterWarmup,
  assertMode,
  getPoints,
  getSchedule,
  getScheduleState,
  getZoneState,
  isAwayActive,
  markApplied,
  profileFor,
  replaceProfilePoints,
  resolveActivePoint,
  resolveDefaultScheduleSide,
  resolveNextPoint,
  setActiveSide,
  setAwayUntil,
  setEnabled,
  setPaused,
  setScheduledSide,
  setScheduleMode,
  type ProfileId,
  type ScheduleMode,
} from "./db/schedule.js";
import { getDayChecklist, todayLocal } from "./db/checklist.js";
import { getSleepSummary } from "./db/whoop-query.js";
import { logPodAction, recentPodLogs } from "./log.js";
import { writeStatusAtomic, type StatusFile } from "./status.js";

const STATUS_CACHE_TTL_MS = 25_000;
const STAGE_VERIFY_TOLERANCE = 1;

export interface PodServiceDeps {
  config: VitalctlConfig;
  db: HealthDb;
  adapter: PodAdapter;
  alertHooks?: AlertDispatchHooks;
}

export interface ScheduledStageRequest {
  profile: ProfileId;
  point: { time: string; level: number; label?: string | null };
  side: PodSide;
  date: Date;
}

export class PodService {
  private mutationChain: Promise<unknown> = Promise.resolve();
  private lastStatus: PodStatus | null = null;
  private lastRefreshAt = 0;

  constructor(private readonly deps: PodServiceDeps) {}

  serialize<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.mutationChain.then(fn, fn);
    this.mutationChain = next.catch(() => undefined);
    return next;
  }

  async getStatus(force = false, sideOverride?: string): Promise<PodStatus> {
    const side = assertSide(sideOverride ?? getScheduleState(this.deps.db).activeSide);
    if (
      !force &&
      this.lastStatus &&
      this.lastStatus.side === side &&
      Date.now() - this.lastRefreshAt < STATUS_CACHE_TTL_MS
    ) {
      return this.lastStatus;
    }
    return this.refreshStatus(side);
  }

  refreshStatus(sideOverride?: string): Promise<PodStatus> {
    return this.serialize(() => this.refreshStatusUnlocked(sideOverride));
  }

  private async refreshStatusUnlocked(sideOverride?: string): Promise<PodStatus> {
    const activeSide = getScheduleState(this.deps.db).activeSide;
    const side = assertSide(sideOverride ?? activeSide);
    try {
      const status = await this.deps.adapter.status(side);
      resolveAlerts(this.deps.db, { kind: "pod-unreachable", side });
      if (side === activeSide) {
        this.persistPod(status);
        this.lastStatus = status;
        this.lastRefreshAt = Date.now();
        this.writeStatus(status);
      }
      return status;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      raiseAlert(
        this.deps.db,
        {
          kind: "pod-unreachable",
          severity: "error",
          side,
          dedupeKey: `pod-unreachable:${side}`,
          title: `Pod unreachable (${side})`,
          detail: message,
        },
        this.deps.config,
        this.deps.alertHooks,
      );
      const fallback = this.cachedStatus(message, side);
      if (side === activeSide) {
        this.lastStatus = fallback;
        this.lastRefreshAt = Date.now();
        this.writeStatus(fallback);
      }
      return fallback;
    }
  }

  setPower(on: boolean, side?: string, source = "api"): Promise<PodStatus> {
    return this.serialize(() => this.setPowerUnlocked(on, side, source));
  }

  private async setPowerUnlocked(on: boolean, side?: string, source = "api"): Promise<PodStatus> {
    const scheduleState = getScheduleState(this.deps.db);
    const useSide = assertSide(side ?? scheduleState.activeSide);
    try {
      const status = on
        ? await this.deps.adapter.powerOn(useSide)
        : await this.deps.adapter.powerOff(useSide);
      this.recordStatusForCommand(status, useSide, scheduleState.activeSide);
      if (!on && activeScheduledSides(scheduleState).includes(useSide)) {
        // Suppress re-applying the currently active overnight stage ONLY for the side that was manually powered off.
        const now = new Date();
        const profile = profileFor(now);
        const active = resolveActivePoint(getPoints(this.deps.db, profile, useSide), now);
        if (active) {
          markApplied(this.deps.db, profile, active.time, active.level, now.toISOString(), useSide);
        }
      }
      logPodAction(this.deps.db, {
        action: on ? "on" : "off",
        side: useSide,
        source,
        ok: true,
      });
      return status;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      logPodAction(this.deps.db, {
        action: on ? "on" : "off",
        side: useSide,
        source,
        ok: false,
        detail,
      });
      throw error;
    }
  }

  setTemp(level: number, side?: string, source = "api"): Promise<PodStatus> {
    return this.serialize(() => this.setTempUnlocked(level, side, source));
  }

  private async setTempUnlocked(level: number, side?: string, source = "api"): Promise<PodStatus> {
    const scheduleState = getScheduleState(this.deps.db);
    const useSide = assertSide(side ?? scheduleState.activeSide);
    const next = clampLevel(level);
    try {
      const status = await this.deps.adapter.setTemp(next, useSide);
      this.recordStatusForCommand(status, useSide, scheduleState.activeSide);
      logPodAction(this.deps.db, {
        action: "temp",
        side: useSide,
        level: next,
        source,
        ok: true,
      });
      return status;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      logPodAction(this.deps.db, {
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

  applyScheduledStage(req: ScheduledStageRequest): Promise<PodStatus> {
    return this.serialize(async () => {
      const scheduleState = getScheduleState(this.deps.db);
      const useSide = assertSide(req.side);
      const next = clampLevel(req.point.level);
      const stageTag = `${req.profile} ${req.point.time} ${req.point.label ?? ""}`.trim();
      const dedupeKey = `stage:${useSide}:${req.profile}:${req.point.time}`;
      try {
        await this.deps.adapter.setTemp(next, useSide);
        const confirmed = await this.deps.adapter.status(useSide);
        const levelDiff = Math.abs(confirmed.level - next);
        const verified =
          !confirmed.error && confirmed.powered && levelDiff <= STAGE_VERIFY_TOLERANCE;

        if (!verified) {
          const mismatch = confirmed.error
            ? `Pod reported error during post-stage verification: ${confirmed.error}`
            : `Expected powered=true level=${next}, confirmed powered=${confirmed.powered} level=${confirmed.level}`;
          logPodAction(this.deps.db, {
            action: "schedule-temp",
            side: useSide,
            level: next,
            source: "scheduler",
            ok: false,
            detail: `${stageTag} — verification failed: ${mismatch}`,
          });
          raiseAlert(
            this.deps.db,
            {
              kind: "stage-verify-failed",
              severity: "error",
              side: useSide,
              dedupeKey,
              title: `Overnight stage did not stick (${useSide})`,
              detail: `${stageTag}: ${mismatch}`,
              at: req.date,
            },
            this.deps.config,
            this.deps.alertHooks,
          );
          this.recordStatusForCommand(confirmed, useSide, scheduleState.activeSide, req.date);
          throw new Error(mismatch);
        }

        markApplied(
          this.deps.db,
          req.profile,
          req.point.time,
          next,
          req.date.toISOString(),
          useSide,
        );
        resolveAlerts(this.deps.db, { kind: "stage-verify-failed", side: useSide }, req.date);
        resolveAlerts(this.deps.db, { kind: "stage-command-failed", side: useSide }, req.date);
        resolveAlerts(this.deps.db, { kind: "pod-unreachable", side: useSide }, req.date);
        this.recordStatusForCommand(confirmed, useSide, scheduleState.activeSide, req.date);
        logPodAction(this.deps.db, {
          action: "schedule-temp",
          side: useSide,
          level: next,
          source: "scheduler",
          ok: true,
          detail: `${stageTag} [verified]`,
        });
        return confirmed;
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        const alreadyMismatch = /Expected powered=true|post-stage verification/.test(detail);
        if (!alreadyMismatch) {
          logPodAction(this.deps.db, {
            action: "schedule-temp",
            side: useSide,
            level: next,
            source: "scheduler",
            ok: false,
            detail: `${stageTag} — ${detail}`,
          });
          raiseAlert(
            this.deps.db,
            {
              kind: "stage-command-failed",
              severity: "error",
              side: useSide,
              dedupeKey,
              title: `Overnight stage failed (${useSide})`,
              detail: `${stageTag}: ${detail}`,
              at: req.date,
            },
            this.deps.config,
            this.deps.alertHooks,
          );
          this.syncStatusFile();
        }
        throw error;
      }
    });
  }

  nudge(delta: number, source = "api", side?: string): Promise<PodStatus> {
    if (!Number.isFinite(delta)) {
      return Promise.reject(new Error("Temperature delta must be a number"));
    }
    return this.serialize(async () => {
      const current = await this.refreshStatusUnlocked(side);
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
    const state = setActiveSide(this.deps.db, valid);
    this.syncStatusFile();
    return state;
  }

  setMode(mode: string, source = "api") {
    const valid: ScheduleMode = assertMode(mode);
    const state = setScheduleMode(this.deps.db, valid);
    logPodAction(this.deps.db, {
      action: "schedule-mode",
      source,
      ok: true,
      detail: `Mode set to ${valid}`,
    });
    this.syncStatusFile();
    return state;
  }

  setScheduledSide(side: string, source = "api") {
    const valid = assertSide(side);
    const state = setScheduledSide(this.deps.db, valid);
    logPodAction(this.deps.db, {
      action: "schedule-side",
      side: valid,
      source,
      ok: true,
    });
    this.syncStatusFile();
    return state;
  }

  updateZone(
    side: string,
    patch: { enabled?: boolean; paused?: boolean },
    source = "api",
  ) {
    const valid = assertSide(side);
    if (typeof patch.enabled === "boolean") {
      setEnabled(this.deps.db, patch.enabled, valid);
    }
    if (typeof patch.paused === "boolean") {
      setPaused(this.deps.db, patch.paused, valid);
    }
    logPodAction(this.deps.db, {
      action: "schedule-zone",
      side: valid,
      source,
      ok: true,
      detail: JSON.stringify(patch),
    });
    this.syncStatusFile();
    return getScheduleState(this.deps.db);
  }

  setAway(
    until: string | null,
    options: { powerOff?: boolean; source?: string; side?: PodSide | "all" } = {},
  ): Promise<ReturnType<typeof getScheduleState>> {
    const source = options.source ?? "api";
    return this.serialize(async () => {
      const target = options.side ?? resolveDefaultScheduleSide(this.deps.db);
      const state = setAwayUntil(this.deps.db, until, target);
      const affectedSides: PodSide[] =
        target === "all" ? activeScheduledSides(state) : [assertSide(target)];
      for (const s of affectedSides) {
        const z = getZoneState(this.deps.db, s);
        logPodAction(this.deps.db, {
          action: z.awayUntil ? "schedule-away" : "schedule-away-clear",
          side: s,
          source,
          ok: true,
          detail: z.awayUntil ? `Until ${z.awayUntil}` : "Away mode cleared",
        });
        if (z.awayUntil && options.powerOff !== false) {
          try {
            await this.setPowerUnlocked(false, s, source);
          } catch {
            // Keep away mode saved even if the Pod is temporarily unreachable.
          }
        }
      }
      this.syncStatusFile();
      return getScheduleState(this.deps.db);
    });
  }

  alerts(activeOnly = false, limit = 30): PodAlert[] {
    return listAlerts(this.deps.db, { activeOnly, limit });
  }

  ackAlert(id: number): PodAlert | null {
    const updated = acknowledgeAlert(this.deps.db, id);
    this.syncStatusFile();
    return updated;
  }

  ackAllAlerts(): number {
    const count = acknowledgeAllAlerts(this.deps.db);
    this.syncStatusFile();
    return count;
  }

  syncStatusFile(): void {
    this.writeStatus(this.lastStatus ?? this.cachedStatus());
  }

  pauseSchedule(paused: boolean, source = "api", side?: string) {
    const target = side ? assertSide(side) : resolveDefaultScheduleSide(this.deps.db);
    const state = setPaused(this.deps.db, paused, target);
    logPodAction(this.deps.db, {
      action: paused ? "schedule-pause" : "schedule-resume",
      side: target,
      source,
      ok: true,
    });
    this.writeStatus(this.lastStatus ?? this.cachedStatus());
    return state;
  }

  toggleSchedule(source = "api", side?: string) {
    const target = side ? assertSide(side) : resolveDefaultScheduleSide(this.deps.db);
    const zone = getZoneState(this.deps.db, target);
    return this.pauseSchedule(!zone.paused, source, target);
  }

  getSchedule(side?: string) {
    const now = new Date();
    const profile = profileFor(now);
    const schedule = getSchedule(this.deps.db, side);
    const activePoint = resolveActivePoint(schedule.profiles[profile], now);
    const nextPoint = resolveNextPoint(schedule.profiles[profile], now);
    const zonePreviews = {
      solo: {
        activePoint: resolveActivePoint(schedule.allProfiles.solo[profile], now),
        nextPoint: resolveNextPoint(schedule.allProfiles.solo[profile], now),
      },
      left: {
        activePoint: resolveActivePoint(schedule.allProfiles.left[profile], now),
        nextPoint: resolveNextPoint(schedule.allProfiles.left[profile], now),
      },
      right: {
        activePoint: resolveActivePoint(schedule.allProfiles.right[profile], now),
        nextPoint: resolveNextPoint(schedule.allProfiles.right[profile], now),
      },
    };
    return {
      ...schedule,
      currentProfile: profile,
      activePoint,
      nextPoint,
      zonePreviews,
    };
  }

  updateProfile(
    profileId: ProfileId,
    points: Array<{ time: string; level: number; label?: string | null }>,
    side?: string,
  ) {
    const target = side ? assertSide(side) : resolveDefaultScheduleSide(this.deps.db);
    replaceProfilePoints(this.deps.db, profileId, points, target);
    this.syncStatusFile();
    return this.getSchedule(target);
  }

  winterWarmup(side?: string) {
    const target = side ? assertSide(side) : resolveDefaultScheduleSide(this.deps.db);
    applyWinterWarmup(this.deps.db, target);
    this.syncStatusFile();
    return this.getSchedule(target);
  }

  logs(limit = 50) {
    const safeLimit = Number.isFinite(limit) ? Math.max(1, Math.min(500, Math.round(limit))) : 50;
    return recentPodLogs(this.deps.db, safeLimit);
  }

  snapshotStatus(status?: PodStatus, at = new Date()): StatusFile {
    const schedule = getScheduleState(this.deps.db);
    const viewSide = (status?.side ?? schedule.activeSide) as PodSide;
    const zoneKey: PodSide =
      schedule.mode === "solo"
        ? "solo"
        : viewSide === "left" || viewSide === "right"
          ? viewSide
          : schedule.scheduledSide;
    const zone = schedule.zones[zoneKey];
    const profile = profileFor(at);
    const points = getPoints(this.deps.db, profile, zoneKey);
    const point = resolveActivePoint(points, at);
    const nextPoint = resolveNextPoint(points, at);
    const cached = this.deps.db.get<{
      powered: number;
      side: string;
      level: number;
    }>("SELECT powered, side, level FROM pod_state WHERE id = 1");
    const level = status?.level ?? cached?.level ?? 0;
    const host = this.deps.config.host === "0.0.0.0" ? "127.0.0.1" : this.deps.config.host;
    const latestWhoop = getSleepSummary(this.deps.db, 14).latest;
    const today = todayLocal(at);
    const dayItems = getDayChecklist(this.deps.db, today);
    const completedCount = dayItems.filter((item) => item.completed).length;
    const remaining = dayItems
      .filter((item) => !item.completed)
      .slice(0, 6)
      .map((item) => ({ id: item.id, name: item.name.slice(0, 80) }));
    const activeAlerts = listAlerts(this.deps.db, { activeOnly: true, limit: 1 });
    const latestAlert = activeAlerts[0] ?? null;

    return {
      updatedAt: at.toISOString(),
      adapter: this.deps.adapter.name,
      demo: this.deps.config.demo,
      powered: status?.powered ?? Boolean(cached?.powered),
      side: status?.side ?? cached?.side ?? schedule.activeSide,
      scheduleMode: schedule.mode,
      scheduledSide: schedule.scheduledSide,
      level,
      targetLevel: status?.targetLevel ?? level,
      currentTempF: status?.currentTempF ?? null,
      scheduleEnabled: zone.enabled,
      schedulePaused: zone.paused,
      awayUntil: isAwayActive(zone, at) ? zone.awayUntil : null,
      activeAlert: latestAlert
        ? {
            id: latestAlert.id,
            severity: latestAlert.severity,
            title: latestAlert.title,
            detail: latestAlert.detail,
          }
        : null,
      profile,
      activePoint: point,
      nextPoint,
      whoop: latestWhoop
        ? {
            date: latestWhoop.date,
            recovery: latestWhoop.recovery,
            hrv: latestWhoop.hrv,
            rhr: latestWhoop.rhr,
            asleepMin: latestWhoop.asleepMin,
          }
        : null,
      checklist: {
        date: today,
        completed: completedCount,
        total: dayItems.length,
        remaining,
      },
      dashboardUrl: `http://${host}:${this.deps.config.port}/vitalctl`,
      error: status?.error,
    };
  }

  private recordStatusForCommand(
    status: PodStatus,
    commandedSide: PodSide,
    activeSide: PodSide,
    at = new Date(),
  ): void {
    if (commandedSide === activeSide) {
      this.persistPod(status, at);
      this.lastStatus = status;
      this.lastRefreshAt = Date.now();
      this.writeStatus(status, at);
    } else if (this.lastStatus) {
      this.lastStatus = {
        ...this.lastStatus,
        sides: {
          ...this.lastStatus.sides,
          ...status.sides,
          [commandedSide]: { powered: status.powered, level: status.level },
        },
      };
      this.writeStatus(this.lastStatus, at);
    }
  }

  private persistPod(status: PodStatus, at = new Date()): void {
    this.deps.db.run(
      "UPDATE pod_state SET powered = ?, side = ?, level = ?, adapter = ?, updated_at = ? WHERE id = 1",
      [
        status.powered ? 1 : 0,
        status.side,
        status.level,
        status.adapter,
        at.toISOString(),
      ],
    );
  }

  private writeStatus(status: PodStatus, at = new Date()): void {
    try {
      writeStatusAtomic(this.deps.config.statusFile, this.snapshotStatus(status, at));
    } catch {
      // keep API responsive even if status file directory is read-only
    }
  }

  private cachedStatus(error?: string, sideOverride?: PodSide): PodStatus {
    const cached = this.deps.db.get<{
      powered: number;
      side: string;
      level: number;
    }>("SELECT powered, side, level FROM pod_state WHERE id = 1");
    return {
      adapter: this.deps.adapter.name,
      powered: Boolean(cached?.powered),
      side: sideOverride ?? ((cached?.side as PodSide) || "solo"),
      level: cached?.level ?? 0,
      targetLevel: cached?.level ?? 0,
      currentTempF: null,
      targetTempF: null,
      sides: {},
      ...(error ? { error } : {}),
    };
  }
}
