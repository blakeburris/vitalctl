import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { HealthDb } from "../src/db/client.js";
import { hasColumn, migrate } from "../src/db/migrate.js";
import { getScheduleState } from "../src/db/schedule.js";
import { tempDir } from "./helpers.js";

describe("versioned database migrations", () => {
  it("backs up an existing v1 database and upgrades schedule_state with scheduled_side", () => {
    const dir = tempDir("vitalctl-migrate-");
    const dbPath = path.join(dir, "health.db");
    const legacy = new HealthDb(dbPath);

    // Simulate a pre-PR2 database that only has 001_init and lacks scheduled_side.
    legacy.exec(`
      CREATE TABLE schema_migrations (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        applied_at TEXT NOT NULL
      );
      CREATE TABLE schedule_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        enabled INTEGER NOT NULL DEFAULT 1,
        paused INTEGER NOT NULL DEFAULT 0,
        active_side TEXT NOT NULL DEFAULT 'solo',
        last_applied_at TEXT,
        last_applied_level INTEGER,
        last_applied_profile TEXT,
        last_applied_point TEXT
      );
      INSERT INTO schema_migrations (name, applied_at) VALUES ('001_init', '2026-12-01T00:00:00Z');
      INSERT INTO schedule_state (id, enabled, paused, active_side) VALUES (1, 1, 0, 'left');
    `);
    legacy.close();

    const upgraded = new HealthDb(dbPath);
    const result = migrate(upgraded);
    expect(result.applied).toEqual([
      "002_scheduled_side",
      "003_away_and_alerts",
      "004_dual_zone_schedules",
      "005_biometrics_sources",
      "006_autopilot",
      "007_experiments",
    ]);
    expect(result.backupPath).toBeTruthy();
    expect(fs.existsSync(result.backupPath!)).toBe(true);
    expect(hasColumn(upgraded, "schedule_state", "scheduled_side")).toBe(true);
    expect(hasColumn(upgraded, "schedule_state", "away_until")).toBe(true);
    expect(hasColumn(upgraded, "schedule_points", "side")).toBe(true);
    expect(hasColumn(upgraded, "physiological_cycles", "source")).toBe(true);
    expect(hasColumn(upgraded, "physiological_cycles", "experimental")).toBe(true);

    // Backfills scheduled_side from existing active_side and upgrades safely to dual mode
    // with only the previously active side ('left') enabled so the partner's side stays untouched.
    const state = getScheduleState(upgraded);
    expect(state.activeSide).toBe("left");
    expect(state.scheduledSide).toBe("left");
    expect(state.mode).toBe("dual");
    expect(state.zones.left.enabled).toBe(true);
    expect(state.zones.right.enabled).toBe(false);

    // Re-running migrate is a no-op and does not create extra backups.
    const second = migrate(upgraded);
    expect(second.applied).toEqual([]);
    expect(second.backupPath).toBeNull();
    upgraded.close();
  });
});
