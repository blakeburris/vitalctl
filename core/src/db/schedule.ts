import { HealthDb } from "./client.js";
import { clampLevel } from "../adapters/types.js";
import { winterWarmupPreset } from "./migrate.js";

export type ProfileId = "weekday" | "weekend";

export interface SchedulePoint {
  id: number;
  profile_id: string;
  time: string;
  level: number;
  label: string | null;
  sort_order: number;
}

export interface ScheduleState {
  enabled: boolean;
  paused: boolean;
  activeSide: "left" | "right" | "solo";
  scheduledSide: "left" | "right" | "solo";
  awayUntil: string | null;
  lastAppliedAt: string | null;
  lastAppliedLevel: number | null;
  lastAppliedProfile: string | null;
  lastAppliedPoint: string | null;
}

export interface ScheduleSnapshot {
  state: ScheduleState;
  profiles: Record<ProfileId, SchedulePoint[]>;
}

export function getSchedule(db: HealthDb): ScheduleSnapshot {
  return {
    state: getScheduleState(db),
    profiles: {
      weekday: getPoints(db, "weekday"),
      weekend: getPoints(db, "weekend"),
    },
  };
}

export function getScheduleState(db: HealthDb): ScheduleState {
  const row = db.get<{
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
  const activeSide = (row?.active_side as ScheduleState["activeSide"]) || "solo";
  const scheduledSide =
    (row?.scheduled_side as ScheduleState["scheduledSide"]) || activeSide;
  return {
    enabled: Boolean(row?.enabled ?? 1),
    paused: Boolean(row?.paused ?? 0),
    activeSide,
    scheduledSide,
    awayUntil: row?.away_until ?? null,
    lastAppliedAt: row?.last_applied_at ?? null,
    lastAppliedLevel: row?.last_applied_level ?? null,
    lastAppliedProfile: row?.last_applied_profile ?? null,
    lastAppliedPoint: row?.last_applied_point ?? null,
  };
}

export function getPoints(db: HealthDb, profileId: ProfileId): SchedulePoint[] {
  return db.all<SchedulePoint>(
    "SELECT * FROM schedule_points WHERE profile_id = ? ORDER BY sort_order ASC, time ASC",
    [profileId],
  );
}

export function setPaused(db: HealthDb, paused: boolean): ScheduleState {
  db.run("UPDATE schedule_state SET paused = ? WHERE id = 1", [paused ? 1 : 0]);
  return getScheduleState(db);
}

export function setEnabled(db: HealthDb, enabled: boolean): ScheduleState {
  db.run("UPDATE schedule_state SET enabled = ? WHERE id = 1", [enabled ? 1 : 0]);
  return getScheduleState(db);
}

export function setActiveSide(
  db: HealthDb,
  side: "left" | "right" | "solo",
): ScheduleState {
  db.run("UPDATE schedule_state SET active_side = ? WHERE id = 1", [side]);
  db.run("UPDATE pod_state SET side = ? WHERE id = 1", [side]);
  return getScheduleState(db);
}

export function setScheduledSide(
  db: HealthDb,
  side: "left" | "right" | "solo",
): ScheduleState {
  db.run("UPDATE schedule_state SET scheduled_side = ? WHERE id = 1", [side]);
  return getScheduleState(db);
}

export function setAwayUntil(db: HealthDb, until: string | null): ScheduleState {
  if (until === null || until === "") {
    db.run("UPDATE schedule_state SET away_until = NULL WHERE id = 1");
    return getScheduleState(db);
  }
  const ts = Date.parse(until);
  if (Number.isNaN(ts)) {
    throw new Error("awayUntil must be a valid ISO timestamp");
  }
  const normalized = new Date(ts).toISOString();
  db.run("UPDATE schedule_state SET away_until = ? WHERE id = 1", [normalized]);
  return getScheduleState(db);
}

export function isAwayActive(
  state: Pick<ScheduleState, "awayUntil">,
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
): SchedulePoint[] {
  if (!Array.isArray(points)) {
    throw new Error("Schedule points must be an array");
  }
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
    db.run("DELETE FROM schedule_points WHERE profile_id = ?", [profileId]);
    normalized.forEach((point, index) => {
      db.run(
        "INSERT INTO schedule_points (profile_id, time, level, label, sort_order) VALUES (?, ?, ?, ?, ?)",
        [profileId, point.time, point.level, point.label, index],
      );
    });
  });

  return getPoints(db, profileId);
}

export function applyWinterWarmup(db: HealthDb): ScheduleSnapshot {
  db.transaction(() => {
    replaceProfilePoints(db, "weekday", winterWarmupPreset.weekday);
    replaceProfilePoints(db, "weekend", winterWarmupPreset.weekend);
  });
  return getSchedule(db);
}

export function markApplied(
  db: HealthDb,
  profile: string,
  point: string,
  level: number,
  appliedAt = new Date().toISOString(),
): void {
  db.run(
    `UPDATE schedule_state
     SET last_applied_at = ?, last_applied_level = ?, last_applied_profile = ?, last_applied_point = ?
     WHERE id = 1`,
    [appliedAt, level, profile, point],
  );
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
