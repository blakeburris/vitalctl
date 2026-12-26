import { HealthDb } from "./client.js";

export interface ChecklistItem {
  id: number;
  name: string;
  sort_order: number;
  archived: number;
  created_at: string;
  updated_at: string;
}

export interface ChecklistDayItem extends ChecklistItem {
  completed: boolean;
}

export interface ChecklistSummary {
  date: string;
  total: number;
  completed: number;
  rate: number;
  streak: number;
}

export interface CorrelationRow {
  itemId: number;
  name: string;
  daysOn: number;
  daysOff: number;
  recoveryOn: number | null;
  recoveryOff: number | null;
  recoveryDelta: number | null;
  hrvOn: number | null;
  hrvOff: number | null;
  hrvDelta: number | null;
  sleepMinOn: number | null;
  sleepMinOff: number | null;
  sleepMinDelta: number | null;
}

function nowIso(): string {
  return new Date().toISOString();
}

export function listItems(db: HealthDb, includeArchived = false): ChecklistItem[] {
  if (includeArchived) {
    return db.all<ChecklistItem>(
      "SELECT * FROM checklist_items ORDER BY archived ASC, sort_order ASC, id ASC",
    );
  }
  return db.all<ChecklistItem>(
    "SELECT * FROM checklist_items WHERE archived = 0 ORDER BY sort_order ASC, id ASC",
  );
}

export function addItem(db: HealthDb, name: string): ChecklistItem {
  const trimmed = name.trim();
  if (!trimmed) {
    throw new Error("Checklist item name is required");
  }
  const max = db.get<{ n: number }>(
    "SELECT COALESCE(MAX(sort_order), -1) AS n FROM checklist_items WHERE archived = 0",
  );
  const now = nowIso();
  db.run(
    "INSERT INTO checklist_items (name, sort_order, archived, created_at, updated_at) VALUES (?, ?, 0, ?, ?)",
    [trimmed, (max?.n ?? -1) + 1, now, now],
  );
  const item = db.get<ChecklistItem>(
    "SELECT * FROM checklist_items ORDER BY id DESC LIMIT 1",
  );
  if (!item) {
    throw new Error("Failed to create checklist item");
  }
  return item;
}

export function renameItem(db: HealthDb, id: number, name: string): ChecklistItem {
  const trimmed = name.trim();
  if (!trimmed) {
    throw new Error("Checklist item name is required");
  }
  db.run("UPDATE checklist_items SET name = ?, updated_at = ? WHERE id = ?", [
    trimmed,
    nowIso(),
    id,
  ]);
  const item = db.get<ChecklistItem>("SELECT * FROM checklist_items WHERE id = ?", [id]);
  if (!item) {
    throw new Error("Checklist item not found");
  }
  return item;
}

export function archiveItem(db: HealthDb, id: number, archived = true): ChecklistItem {
  db.run("UPDATE checklist_items SET archived = ?, updated_at = ? WHERE id = ?", [
    archived ? 1 : 0,
    nowIso(),
    id,
  ]);
  const item = db.get<ChecklistItem>("SELECT * FROM checklist_items WHERE id = ?", [id]);
  if (!item) {
    throw new Error("Checklist item not found");
  }
  return item;
}

export function reorderItems(db: HealthDb, ids: number[]): ChecklistItem[] {
  ids.forEach((id, index) => {
    db.run("UPDATE checklist_items SET sort_order = ?, updated_at = ? WHERE id = ?", [
      index,
      nowIso(),
      id,
    ]);
  });
  return listItems(db);
}

export function setCompletion(
  db: HealthDb,
  itemId: number,
  date: string,
  completed: boolean,
): void {
  assertDate(date);
  const item = db.get<ChecklistItem>("SELECT * FROM checklist_items WHERE id = ?", [itemId]);
  if (!item) {
    throw new Error("Checklist item not found");
  }
  db.run(
    `INSERT INTO checklist_completions (item_id, date, completed, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(item_id, date) DO UPDATE SET completed = excluded.completed, updated_at = excluded.updated_at`,
    [itemId, date, completed ? 1 : 0, nowIso()],
  );
}

export function getDayChecklist(db: HealthDb, date: string): ChecklistDayItem[] {
  assertDate(date);
  const items = listItems(db);
  return items.map((item) => {
    const row = db.get<{ completed: number }>(
      "SELECT completed FROM checklist_completions WHERE item_id = ? AND date = ?",
      [item.id, date],
    );
    return { ...item, completed: Boolean(row?.completed) };
  });
}

export function getSummary(db: HealthDb, date: string): ChecklistSummary {
  const day = getDayChecklist(db, date);
  const completed = day.filter((item) => item.completed).length;
  const total = day.length;
  return {
    date,
    total,
    completed,
    rate: total === 0 ? 0 : completed / total,
    streak: computeStreak(db, date),
  };
}

function computeStreak(db: HealthDb, date: string): number {
  let streak = 0;
  let cursor = date;
  for (let i = 0; i < 3650; i += 1) {
    const summaryItems = getDayChecklist(db, cursor);
    if (summaryItems.length === 0) break;
    const done = summaryItems.every((item) => item.completed);
    if (!done) break;
    streak += 1;
    cursor = shiftDate(cursor, -1);
  }
  return streak;
}

export function getCorrelations(db: HealthDb): CorrelationRow[] {
  const items = listItems(db);
  const cycles = db.all<{
    cycle_end: string | null;
    wake_onset: string | null;
    recovery_score: number | null;
    hrv_ms: number | null;
    asleep_min: number | null;
  }>(
    "SELECT cycle_end, wake_onset, recovery_score, hrv_ms, asleep_min FROM physiological_cycles",
  );

  const metricsByDate = new Map<
    string,
    { recovery: number | null; hrv: number | null; sleep: number | null }
  >();
  for (const cycle of cycles) {
    const date = dateFromStamp(cycle.wake_onset || cycle.cycle_end);
    if (!date) continue;
    metricsByDate.set(date, {
      recovery: cycle.recovery_score,
      hrv: cycle.hrv_ms,
      sleep: cycle.asleep_min,
    });
  }

  return items.map((item) => {
    const completions = db.all<{ date: string; completed: number }>(
      "SELECT date, completed FROM checklist_completions WHERE item_id = ?",
      [item.id],
    );
    const on = { recovery: [] as number[], hrv: [] as number[], sleep: [] as number[] };
    const off = { recovery: [] as number[], hrv: [] as number[], sleep: [] as number[] };

    for (const [date, metrics] of metricsByDate) {
      const prior = shiftDate(date, -1);
      const row = completions.find((entry) => entry.date === prior);
      const bucket = row?.completed ? on : off;
      if (metrics.recovery !== null) bucket.recovery.push(metrics.recovery);
      if (metrics.hrv !== null) bucket.hrv.push(metrics.hrv);
      if (metrics.sleep !== null) bucket.sleep.push(metrics.sleep);
    }

    const recoveryOn = avg(on.recovery);
    const recoveryOff = avg(off.recovery);
    const hrvOn = avg(on.hrv);
    const hrvOff = avg(off.hrv);
    const sleepMinOn = avg(on.sleep);
    const sleepMinOff = avg(off.sleep);

    return {
      itemId: item.id,
      name: item.name,
      daysOn: on.recovery.length || on.hrv.length || on.sleep.length,
      daysOff: off.recovery.length || off.hrv.length || off.sleep.length,
      recoveryOn,
      recoveryOff,
      recoveryDelta: delta(recoveryOn, recoveryOff),
      hrvOn,
      hrvOff,
      hrvDelta: delta(hrvOn, hrvOff),
      sleepMinOn,
      sleepMinOff,
      sleepMinDelta: delta(sleepMinOn, sleepMinOff),
    };
  });
}

function avg(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function delta(a: number | null, b: number | null): number | null {
  if (a === null || b === null) return null;
  return a - b;
}

export function assertDate(date: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error("Date must be YYYY-MM-DD");
  }
}

export function shiftDate(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day + days));
  return utc.toISOString().slice(0, 10);
}

export function dateFromStamp(stamp: string | null | undefined): string | null {
  if (!stamp) return null;
  const match = stamp.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : null;
}

export function seedDemoCompletions(db: HealthDb): void {
  const existing = db.get<{ n: number }>("SELECT COUNT(*) AS n FROM checklist_completions");
  if (existing && existing.n > 0) return;
  const items = listItems(db);
  const cycles = db.all<{ wake_onset: string | null; cycle_end: string | null }>(
    "SELECT wake_onset, cycle_end FROM physiological_cycles",
  );
  const dates = new Set<string>();
  for (const cycle of cycles) {
    const wake = dateFromStamp(cycle.wake_onset || cycle.cycle_end);
    if (wake) dates.add(shiftDate(wake, -1));
  }
  const ordered = [...dates].sort();
  ordered.forEach((date, dayIndex) => {
    items.forEach((item, itemIndex) => {
      const completed = ((dayIndex * (itemIndex + 2) + itemIndex * 3) % 4) !== 0;
      setCompletion(db, item.id, date, completed);
    });
  });
}

export function todayLocal(now = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}
