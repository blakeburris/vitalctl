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
  const result = db.run(
    "INSERT INTO checklist_items (name, sort_order, archived, created_at, updated_at) VALUES (?, ?, 0, ?, ?)",
    [trimmed, (max?.n ?? -1) + 1, now, now],
  );
  const item = db.get<ChecklistItem>(
    "SELECT * FROM checklist_items WHERE id = ?",
    [Number(result.lastInsertRowid)],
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
  const now = nowIso();
  db.transaction(() => {
    ids.forEach((id, index) => {
      db.run("UPDATE checklist_items SET sort_order = ?, updated_at = ? WHERE id = ?", [
        index,
        now,
        id,
      ]);
    });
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
  const items = listItems(db);
  if (items.length === 0) return 0;

  const completedRows = db.all<{ item_id: number; date: string }>(
    "SELECT item_id, date FROM checklist_completions WHERE completed = 1 AND date <= ?",
    [date],
  );
  const byDate = new Map<string, Set<number>>();
  for (const row of completedRows) {
    let set = byDate.get(row.date);
    if (!set) {
      set = new Set<number>();
      byDate.set(row.date, set);
    }
    set.add(row.item_id);
  }

  let streak = 0;
  let cursor = date;
  for (let i = 0; i < 3650; i += 1) {
    const completedOnDay = byDate.get(cursor);
    if (!completedOnDay || completedOnDay.size === 0) break;

    const existingOnDay = items.filter((item) => item.created_at.slice(0, 10) <= cursor);
    const required = existingOnDay.length > 0 ? existingOnDay : items;
    const done = required.every((item) => completedOnDay.has(item.id));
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

  const allCompletions = db.all<{ item_id: number; date: string; completed: number }>(
    "SELECT item_id, date, completed FROM checklist_completions",
  );
  const loggedDates = new Set<string>();
  const completionByItem = new Map<number, Map<string, number>>();
  for (const row of allCompletions) {
    loggedDates.add(row.date);
    let map = completionByItem.get(row.item_id);
    if (!map) {
      map = new Map<string, number>();
      completionByItem.set(row.item_id, map);
    }
    map.set(row.date, row.completed);
  }

  return items.map((item) => {
    const itemMap = completionByItem.get(item.id);
    const on = { nights: 0, recovery: [] as number[], hrv: [] as number[], sleep: [] as number[] };
    const off = { nights: 0, recovery: [] as number[], hrv: [] as number[], sleep: [] as number[] };

    for (const [date, metrics] of metricsByDate) {
      const prior = shiftDate(date, -1);
      // Skip nights when no checklist entries were logged at all to avoid partial-history bias.
      if (!loggedDates.has(prior)) continue;
      const bucket = itemMap?.get(prior) === 1 ? on : off;
      bucket.nights += 1;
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
      daysOn: on.nights,
      daysOff: off.nights,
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
  const [year, month, day] = date.split("-").map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== day
  ) {
    throw new Error("Date must be a valid calendar date");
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
      const completed = ((dayIndex * (itemIndex + 3) + itemIndex * 2) % 5) >= 2;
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
