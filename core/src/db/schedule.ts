import type { PodSide } from "../config.js";
import { HealthDb } from "./client.js";
import { assertSide, clampLevel } from "../adapters/types.js";
import { winterWarmupPreset } from "./migrate.js";

export type ProfileId = "weekday" | "weekend";
export type ScheduleMode = "solo" | "dual";

export interface SchedulePoint {
  id: number;
  side: PodSide;
  profile_id: string;
  time: string;
  level: number;
  label: string | null;
  sort_order: number;
}

export interface ZoneScheduleState {
  side: PodSide;
  enabled: boolean;
  paused: boolean;
  awayUntil: string | null;
  lastAppliedAt: string | null;
  lastAppliedLevel: number | null;
  lastAppliedProfile: string | null;
  lastAppliedPoint: string | null;
}

export interface ScheduleState {
  mode: ScheduleMode;
  enabled: boolean;
  paused: boolean;
  activeSide: PodSide;
  scheduledSide: PodSide;
  awayUntil: string | null;
  lastAppliedAt: string | null;
  lastAppliedLevel: number | null;
  lastAppliedProfile: string | null;
  lastAppliedPoint: string | null;
  zones: Record<PodSide, ZoneScheduleState>;
}

export interface ScheduleSnapshot {
  state: ScheduleState;
  mode: ScheduleMode;
  side: PodSide;
  zone: ZoneScheduleState;
  zones: Record<PodSide, ZoneScheduleState>;
  profiles: Record<ProfileId, SchedulePoint[]>;
  allProfiles: Record<PodSide, Record<ProfileId, SchedulePoint[]>>;
}

const ALL_SIDES: PodSide[] = ["solo", "left", "right"];

export function assertMode(raw: string): ScheduleMode {
  if (raw === "solo" || raw === "dual") return raw;
  throw new Error("Schedule mode must be solo or dual");
}

export function getZoneState(db: HealthDb, side: PodSide): ZoneScheduleState {
  const valid = assertSide(side);
  const row = db.get<{
    side: string;
    enabled: number;
    paused: number;
    away_until: string | null;
    last_applied_at: string | null;
    last_applied_level: number | null;
    last_applied_profile: string | null;
    last_applied_point: string | null;
  }>("SELECT * FROM schedule_zone_state WHERE side = ?", [valid]);

  return {
    side: valid,
    enabled: Boolean(row?.enabled ?? 1),
    paused: Boolean(row?.paused ?? 0),
    awayUntil: row?.away_until ?? null,
    lastAppliedAt: row?.last_applied_at ?? null,
    lastAppliedLevel: row?.last_applied_level ?? null,
    lastAppliedProfile: row?.last_applied_profile ?? null,
    lastAppliedPoint: row?.last_applied_point ?? null,
  };
}

export function getAllZoneStates(db: HealthDb): Record<PodSide, ZoneScheduleState> {
  return {
    solo: getZoneState(db, "solo"),
    left: getZoneState(db, "left"),
    right: getZoneState(db, "right"),
  };
}

export function getScheduleState(db: HealthDb): ScheduleState {
  const row = db.get<{
    mode?: string | null;
    enabled: number;
    paused: number;
    active_side: string;
    scheduled_side?: string | null;
    away_until?: string | null;
    last_applied_at: string | null;
    last_applied_level: number | null;
    last_applied_profile: string | null;
    last_applied_point: string | null;
  }>("SELECT * FROM schedule_state WHERE id = 1");

  const activeSide = (row?.active_side as PodSide) || "solo";
  const scheduledSide = (row?.scheduled_side as PodSide) || activeSide;
  const mode: ScheduleMode = row?.mode === "dual" ? "dual" : "solo";
  const zones = getAllZoneStates(db);
  const primarySide: PodSide =
    mode === "solo" ? "solo" : scheduledSide === "solo" ? "left" : scheduledSide;
  const primary = zones[primarySide];

  return {
    mode,
    enabled: primary.enabled,
    paused: primary.paused,
    activeSide,
    scheduledSide: mode === "solo" ? "solo" : primarySide,
    awayUntil: primary.awayUntil,
    lastAppliedAt: primary.lastAppliedAt,
    lastAppliedLevel: primary.lastAppliedLevel,
    lastAppliedProfile: primary.lastAppliedProfile,
    lastAppliedPoint: primary.lastAppliedPoint,
    zones,
  };
}

export function activeScheduledSides(state: Pick<ScheduleState, "mode">): PodSide[] {
  return state.mode === "dual" ? ["left", "right"] : ["solo"];
}

export function resolveDefaultScheduleSide(db: HealthDb, requestedSide?: string): PodSide {
  if (requestedSide) return assertSide(requestedSide);
  const state = getScheduleState(db);
  if (state.mode === "solo") return "solo";
  return state.scheduledSide === "right" ? "right" : "left";
}

export function getPoints(
  db: HealthDb,
  profileId: ProfileId,
  side?: PodSide,
): SchedulePoint[] {
  const targetSide = side ? assertSide(side) : resolveDefaultScheduleSide(db);
  return db.all<SchedulePoint>(
    "SELECT * FROM schedule_points WHERE side = ? AND profile_id = ? ORDER BY sort_order ASC, time ASC",
    [targetSide, profileId],
  );
}

export function getSchedule(db: HealthDb, requestedSide?: string): ScheduleSnapshot {
  const state = getScheduleState(db);
  const side = resolveDefaultScheduleSide(db, requestedSide);
  const allProfiles: Record<PodSide, Record<ProfileId, SchedulePoint[]>> = {
    solo: {
      weekday: getPoints(db, "weekday", "solo"),
      weekend: getPoints(db, "weekend", "solo"),
    },
    left: {
      weekday: getPoints(db, "weekday", "left"),
      weekend: getPoints(db, "weekend", "left"),
    },
    right: {
      weekday: getPoints(db, "weekday", "right"),
      weekend: getPoints(db, "weekend", "right"),
    },
  };
  return {
    state,
    mode: state.mode,
    side,
    zone: state.zones[side],
    zones: state.zones,
    profiles: allProfiles[side],
    allProfiles,
  };
}

function mirrorPrimaryToLegacyRow(db: HealthDb): void {
  const state = getScheduleState(db);
  const primarySide: PodSide =
    state.mode === "solo" ? "solo" : state.scheduledSide === "right" ? "right" : "left";
  const z = state.zones[primarySide];
  db.run(
    `UPDATE schedule_state
     SET enabled = ?, paused = ?, away_until = ?, last_applied_at = ?, last_applied_level = ?, last_applied_profile = ?, last_applied_point = ?
     WHERE id = 1`,
    [
      z.enabled ? 1 : 0,
      z.paused ? 1 : 0,
      z.awayUntil,
      z.lastAppliedAt,
      z.lastAppliedLevel,
      z.lastAppliedProfile,
      z.lastAppliedPoint,
    ],
  );
}

export function setScheduleMode(db: HealthDb, mode: ScheduleMode): ScheduleState {
  const valid = assertMode(mode);
  const current = getScheduleState(db);
  const nextScheduledSide: PodSide =
    valid === "solo"
      ? "solo"
      : current.scheduledSide === "right"
        ? "right"
        : "left";
  db.run("UPDATE schedule_state SET mode = ?, scheduled_side = ? WHERE id = 1", [
    valid,
    nextScheduledSide,
  ]);
  mirrorPrimaryToLegacyRow(db);
  return getScheduleState(db);
}

export function setPaused(
  db: HealthDb,
  paused: boolean,
  side?: PodSide,
): ScheduleState {
  const target = side ? assertSide(side) : resolveDefaultScheduleSide(db);
  db.run("UPDATE schedule_zone_state SET paused = ? WHERE side = ?", [paused ? 1 : 0, target]);
  mirrorPrimaryToLegacyRow(db);
  return getScheduleState(db);
}

export function setEnabled(
  db: HealthDb,
  enabled: boolean,
  side?: PodSide,
): ScheduleState {
  const target = side ? assertSide(side) : resolveDefaultScheduleSide(db);
  db.run("UPDATE schedule_zone_state SET enabled = ? WHERE side = ?", [enabled ? 1 : 0, target]);
  mirrorPrimaryToLegacyRow(db);
  return getScheduleState(db);
}

export function setActiveSide(db: HealthDb, side: PodSide): ScheduleState {
  const valid = assertSide(side);
  db.run("UPDATE schedule_state SET active_side = ? WHERE id = 1", [valid]);
  db.run("UPDATE pod_state SET side = ? WHERE id = 1", [valid]);
  return getScheduleState(db);
}

export function setScheduledSide(db: HealthDb, side: PodSide): ScheduleState {
  const valid = assertSide(side);
  if (valid === "solo") {
    db.run("UPDATE schedule_state SET mode = 'solo', scheduled_side = 'solo' WHERE id = 1");
  } else {
    const other: PodSide = valid === "left" ? "right" : "left";
    db.run("UPDATE schedule_state SET mode = 'dual', scheduled_side = ? WHERE id = 1", [valid]);
    db.run("UPDATE schedule_zone_state SET enabled = 1 WHERE side = ?", [valid]);
    db.run("UPDATE schedule_zone_state SET enabled = 0 WHERE side = ?", [other]);
  }
  mirrorPrimaryToLegacyRow(db);
  return getScheduleState(db);
}

export function setAwayUntil(
  db: HealthDb,
  until: string | null,
  side?: PodSide | "all",
): ScheduleState {
  let normalized: string | null = null;
  if (until !== null && until !== "") {
    const ts = Date.parse(until);
    if (Number.isNaN(ts)) {
      throw new Error("awayUntil must be a valid ISO timestamp");
    }
    normalized = new Date(ts).toISOString();
  }

  const targets: PodSide[] =
    side === "all"
      ? ALL_SIDES
      : [side ? assertSide(side) : resolveDefaultScheduleSide(db)];

  for (const target of targets) {
    db.run("UPDATE schedule_zone_state SET away_until = ? WHERE side = ?", [normalized, target]);
  }
  mirrorPrimaryToLegacyRow(db);
  return getScheduleState(db);
}

export function isAwayActive(
  state: Pick<ZoneScheduleState, "awayUntil">,
  at: Date = new Date(),
): boolean {
  if (!state.awayUntil) return false;
  const untilTs = Date.parse(state.awayUntil);
  if (Number.isNaN(untilTs)) return false;
  return at.getTime() < untilTs;
}

export function replaceProfilePoints(
  db: HealthDb,
  profileId: ProfileId,
  points: Array<{ time: string; level: number; label?: string | null }>,
  side?: PodSide,
): SchedulePoint[] {
  if (!Array.isArray(points)) {
    throw new Error("Schedule points must be an array");
  }
  const targetSide = side ? assertSide(side) : resolveDefaultScheduleSide(db);
  const normalized = points.map((point) => {
    if (!point || typeof point !== "object") {
      throw new Error("Each schedule stage must be an object");
    }
    const time = String(point.time ?? "").trim();
    assertTime(time);
    const level = clampLevel(Number(point.level));
    const rawLabel = typeof point.label === "string" ? point.label.trim() : "";
    const label = rawLabel ? rawLabel.slice(0, 120) : null;
    return { time, level, label };
  });

  db.transaction(() => {
    db.run("DELETE FROM schedule_points WHERE side = ? AND profile_id = ?", [
      targetSide,
      profileId,
    ]);
    normalized.forEach((point, index) => {
      db.run(
        "INSERT INTO schedule_points (side, profile_id, time, level, label, sort_order) VALUES (?, ?, ?, ?, ?, ?)",
        [targetSide, profileId, point.time, point.level, point.label, index],
      );
    });
  });

  return getPoints(db, profileId, targetSide);
}

export function applyWinterWarmup(db: HealthDb, side?: PodSide): ScheduleSnapshot {
  const targetSide = side ? assertSide(side) : resolveDefaultScheduleSide(db);
  db.transaction(() => {
    replaceProfilePoints(db, "weekday", winterWarmupPreset.weekday, targetSide);
    replaceProfilePoints(db, "weekend", winterWarmupPreset.weekend, targetSide);
  });
  return getSchedule(db, targetSide);
}

export function markApplied(
  db: HealthDb,
  profile: string,
  point: string,
  level: number,
  appliedAt = new Date().toISOString(),
  side?: PodSide,
): void {
  const targetSide = side ? assertSide(side) : resolveDefaultScheduleSide(db);
  db.run(
    `UPDATE schedule_zone_state
     SET last_applied_at = ?, last_applied_level = ?, last_applied_profile = ?, last_applied_point = ?
     WHERE side = ?`,
    [appliedAt, level, profile, point, targetSide],
  );
  mirrorPrimaryToLegacyRow(db);
}

export function assertTime(time: string): void {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
    throw new Error("Time must be HH:MM");
  }
}

export function minutesOf(time: string): number {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

export function profileFor(date: Date): ProfileId {
  const day = date.getDay();
  const minutes = date.getHours() * 60 + date.getMinutes();
  if (day === 6 || day === 0) return "weekend";
  if (day === 5 && minutes >= 18 * 60) return "weekend";
  if (day === 1 && minutes < 12 * 60) return "weekend";
  return "weekday";
}

export function resolveActivePoint(
  points: Array<{ time: string; level: number; label?: string | null }>,
  date: Date,
): { time: string; level: number; label?: string | null } | null {
  if (points.length === 0) return null;
  const now = date.getHours() * 60 + date.getMinutes();
  const noon = 12 * 60;
  const sorted = [...points].sort((a, b) => minutesOf(a.time) - minutesOf(b.time));
  const passed = sorted.filter((point) => minutesOf(point.time) <= now);
  if (passed.length > 0) {
    const candidate = passed[passed.length - 1];
    // Overnight stages end at noon unless an explicit afternoon stage (>= 12:00) has started.
    if (now >= noon && minutesOf(candidate.time) < noon) {
      return null;
    }
    return candidate;
  }
  if (now >= noon) {
    return null;
  }
  return sorted[sorted.length - 1];
}

export function resolveNextPoint(
  points: Array<{ time: string; level: number; label?: string | null }>,
  date: Date,
): { time: string; level: number; label?: string | null } | null {
  if (points.length === 0) return null;
  const now = date.getHours() * 60 + date.getMinutes();
  const sorted = [...points].sort((a, b) => minutesOf(a.time) - minutesOf(b.time));
  const upcoming = sorted.find((point) => minutesOf(point.time) > now);
  return upcoming ?? sorted[0];
}
