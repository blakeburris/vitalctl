import { describe, expect, it } from "vitest";
import {
  addItem,
  archiveItem,
  getCorrelations,
  getDayChecklist,
  getSummary,
  renameItem,
  reorderItems,
  setCompletion,
} from "../src/db/checklist.js";
import { openTestDb } from "./helpers.js";

describe("checklist CRUD and correlations", () => {
  it("seeds the default starter items", () => {
    const { db } = openTestDb();
    const items = getDayChecklist(db, "2026-12-02");
    expect(items.map((item) => item.name)).toEqual([
      "Magnesium",
      "Honey and salt",
      "Milk with sugar",
      "Late caffeine",
      "Traveling/hotel",
      "Sex",
    ]);
    db.close();
  });

  it("adds, renames, reorders, archives, and completes items", () => {
    const { db } = openTestDb();
    const created = addItem(db, "Evening walk");
    renameItem(db, created.id, "Night walk");
    const remaining = getDayChecklist(db, "2026-12-02").filter((item) => item.id !== created.id);
    reorderItems(db, [created.id, ...remaining.map((item) => item.id)]);
    expect(getDayChecklist(db, "2026-12-02")[0].name).toBe("Night walk");

    setCompletion(db, created.id, "2026-12-02", true);
    expect(getDayChecklist(db, "2026-12-02")[0].completed).toBe(true);

    archiveItem(db, created.id, true);
    expect(getDayChecklist(db, "2026-12-02").some((item) => item.id === created.id)).toBe(false);
    db.close();
  });

  it("computes a completion summary and streak", () => {
    const { db } = openTestDb();
    const items = getDayChecklist(db, "2026-12-03");
    for (const item of items) {
      setCompletion(db, item.id, "2026-12-02", true);
      setCompletion(db, item.id, "2026-12-03", true);
    }
    const summary = getSummary(db, "2026-12-03");
    expect(summary.completed).toBe(items.length);
    expect(summary.streak).toBe(2);
    db.close();
  });

  it("correlates checklist completions with next-morning recovery", () => {
    const { db } = openTestDb();
    db.run(
      `INSERT INTO physiological_cycles (
        cycle_start, cycle_end, wake_onset, recovery_score, hrv_ms, asleep_min, imported_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ["2026-12-01 22:00:00", "2026-12-02 07:00:00", "2026-12-02 06:30:00", 80, 70, 440, "now"],
    );
    db.run(
      `INSERT INTO physiological_cycles (
        cycle_start, cycle_end, wake_onset, recovery_score, hrv_ms, asleep_min, imported_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ["2026-12-02 22:00:00", "2026-12-03 07:00:00", "2026-12-03 06:30:00", 60, 50, 400, "now"],
    );
    const magnesium = getDayChecklist(db, "2026-12-01")[0];
    setCompletion(db, magnesium.id, "2026-12-01", true);
    setCompletion(db, magnesium.id, "2026-12-02", false);
    const rows = getCorrelations(db);
    const row = rows.find((entry) => entry.itemId === magnesium.id);
    expect(row?.recoveryOn).toBe(80);
    expect(row?.recoveryOff).toBe(60);
    expect(row?.recoveryDelta).toBe(20);
    db.close();
  });

  it("ignores unlogged days in correlations and rejects invalid calendar dates", () => {
    const { db } = openTestDb();
    db.run(
      `INSERT INTO physiological_cycles (
        cycle_start, cycle_end, wake_onset, recovery_score, hrv_ms, asleep_min, imported_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ["2026-12-01 22:00:00", "2026-12-02 07:00:00", "2026-12-02 06:30:00", 85, 72, 450, "now"],
    );
    db.run(
      `INSERT INTO physiological_cycles (
        cycle_start, cycle_end, wake_onset, recovery_score, hrv_ms, asleep_min, imported_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ["2026-12-02 22:00:00", "2026-12-03 07:00:00", "2026-12-03 06:30:00", 40, 35, 340, "now"],
    );
    // Only 2026-12-01 is logged; 2026-12-02 has zero checklist records and must NOT pollute daysOff.
    const magnesium = getDayChecklist(db, "2026-12-01")[0];
    setCompletion(db, magnesium.id, "2026-12-01", true);
    const rows = getCorrelations(db);
    const row = rows.find((entry) => entry.itemId === magnesium.id);
    expect(row?.daysOn).toBe(1);
    expect(row?.daysOff).toBe(0);
    expect(row?.recoveryDelta).toBeNull();

    expect(() => getDayChecklist(db, "2026-02-31")).toThrow(/valid calendar date/i);
    db.close();
  });

  it("preserves existing streak when adding a new habit today", () => {
    const { db } = openTestDb();
    // Backdate existing starter items so they existed on Dec 1..2.
    db.run("UPDATE checklist_items SET created_at = '2026-12-01T00:00:00.000Z'");
    const starter = getDayChecklist(db, "2026-12-02");
    for (const item of starter) {
      setCompletion(db, item.id, "2026-12-01", true);
      setCompletion(db, item.id, "2026-12-02", true);
    }
    const created = addItem(db, "New stretch");
    db.run("UPDATE checklist_items SET created_at = '2026-12-02T10:00:00.000Z' WHERE id = ?", [
      created.id,
    ]);
    setCompletion(db, created.id, "2026-12-02", true);
    expect(getSummary(db, "2026-12-02").streak).toBe(2);
    db.close();
  });
});
