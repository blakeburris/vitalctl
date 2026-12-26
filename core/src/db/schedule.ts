import { HealthDb } from "./client.js";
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
    last_applied_at: string | null;
    last_applied_level: number | null;
    last_applied_profile: string | null;
    last_applied_point: string | null;
  }>("SELECT * FROM schedule_state WHERE id = 1");
  return {
    enabled: Boolean(row?.enabled ?? 1),
    paused: Boolean(row?.paused ?? 0),
    activeSide: (row?.active_side as ScheduleState["activeSide"]) || "solo",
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

export function replaceProfilePoints(
  db: HealthDb,
  profileId: ProfileId,
  points: Array<{ time: string; level: number; label?: string }>,
): SchedulePoint[] {
  db.run("DELETE FROM schedule_points WHERE profile_id = ?", [profileId]);
  points.forEach((point, index) => {
    assertTime(point.time);
    db.run(
      "INSERT INTO schedule_points (profile_id, time, level, label, sort_order) VALUES (?, ?, ?, ?, ?)",
      [profileId, point.time, point.level, point.label ?? null, index],
    );
  });
  return getPoints(db, profileId);
}

export function applyWinterWarmup(db: HealthDb): ScheduleSnapshot {
  replaceProfilePoints(db, "weekday", winterWarmupPreset.weekday);
  replaceProfilePoints(db, "weekend", winterWarmupPreset.weekend);
  return getSchedule(db);
}

export function markApplied(
  db: HealthDb,
  profile: string,
  point: string,
  level: number,
): void {
  db.run(
    `UPDATE schedule_state
     SET last_applied_at = ?, last_applied_level = ?, last_applied_profile = ?, last_applied_point = ?
     WHERE id = 1`,
    [new Date().toISOString(), level, profile, point],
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
  const sorted = [...points].sort((a, b) => minutesOf(a.time) - minutesOf(b.time));
  const passed = sorted.filter((point) => minutesOf(point.time) <= now);
  if (passed.length > 0) {
    return passed[passed.length - 1];
  }
  return sorted[sorted.length - 1];
}
