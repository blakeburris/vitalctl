import fs from "node:fs";
import type { PodSide } from "../config.js";
import { HealthDb, schemaSqlPath } from "./client.js";

const DEFAULT_ITEMS = [
  "Magnesium",
  "Honey and salt",
  "Milk with sugar",
  "Late caffeine",
  "Traveling/hotel",
  "Sex",
];

const WINTER_WARMUP_WEEKDAY = [
  { time: "21:30", level: 25, label: "Winter pre-heat" },
  { time: "23:00", level: -35, label: "Deep-sleep cool dip" },
  { time: "06:00", level: 15, label: "Warm wake-up" },
];

const WINTER_WARMUP_WEEKEND = [
  { time: "22:00", level: 25, label: "Winter pre-heat" },
  { time: "23:30", level: -30, label: "Deep-sleep cool dip" },
  { time: "07:30", level: 15, label: "Warm wake-up" },
];

const ALL_SIDES: PodSide[] = ["solo", "left", "right"];

export interface Migration {
  name: string;
  up: (db: HealthDb) => void;
}

export interface MigrateResult {
  applied: string[];
  backupPath: string | null;
}

export function hasColumn(db: HealthDb, table: string, column: string): boolean {
  const rows = db.all<{ name: string }>(`PRAGMA table_info(${table})`);
  return rows.some((row) => row.name === column);
}

const MIGRATIONS: Migration[] = [
  {
    name: "001_init",
    up: (db) => {
      seedDefaults(db);
    },
  },
  {
    name: "002_scheduled_side",
    up: (db) => {
      if (!hasColumn(db, "schedule_state", "scheduled_side")) {
        db.exec(
          "ALTER TABLE schedule_state ADD COLUMN scheduled_side TEXT NOT NULL DEFAULT 'solo';",
        );
        db.run(
          "UPDATE schedule_state SET scheduled_side = COALESCE(NULLIF(active_side, ''), 'solo') WHERE id = 1",
        );
      }
    },
  },
  {
    name: "003_away_and_alerts",
    up: (db) => {
      if (!hasColumn(db, "schedule_state", "away_until")) {
        db.exec("ALTER TABLE schedule_state ADD COLUMN away_until TEXT;");
      }
      db.exec(`
        CREATE TABLE IF NOT EXISTS pod_alerts (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          created_at TEXT NOT NULL,
          kind TEXT NOT NULL,
          severity TEXT NOT NULL,
          side TEXT,
          dedupe_key TEXT NOT NULL,
          title TEXT NOT NULL,
          detail TEXT NOT NULL,
          acknowledged_at TEXT,
          resolved_at TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_pod_alerts_active
          ON pod_alerts(acknowledged_at, resolved_at, created_at);
      `);
    },
  },
  {
    name: "004_dual_zone_schedules",
    up: (db) => {
      if (!hasColumn(db, "schedule_state", "mode")) {
        db.exec("ALTER TABLE schedule_state ADD COLUMN mode TEXT NOT NULL DEFAULT 'solo';");
      }
      if (!hasColumn(db, "schedule_points", "side")) {
        db.exec("ALTER TABLE schedule_points ADD COLUMN side TEXT NOT NULL DEFAULT 'solo';");
      }
      db.exec(`
        CREATE TABLE IF NOT EXISTS schedule_zone_state (
          side TEXT PRIMARY KEY CHECK (side IN ('left', 'right', 'solo')),
          enabled INTEGER NOT NULL DEFAULT 1,
          paused INTEGER NOT NULL DEFAULT 0,
          away_until TEXT,
          last_applied_at TEXT,
          last_applied_level INTEGER,
          last_applied_profile TEXT,
          last_applied_point TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_schedule_points_side_profile
          ON schedule_points(side, profile_id, sort_order);
      `);

      const legacy = db.get<{
        enabled: number;
        paused: number;
        scheduled_side?: string | null;
        active_side?: string | null;
        away_until?: string | null;
        last_applied_at?: string | null;
        last_applied_level?: number | null;
        last_applied_profile?: string | null;
        last_applied_point?: string | null;
      }>("SELECT * FROM schedule_state WHERE id = 1");

      const targetSide =
        ((legacy?.scheduled_side || legacy?.active_side || "solo") as PodSide);
      const migratedMode = targetSide === "solo" ? "solo" : "dual";
      db.run("UPDATE schedule_state SET mode = ? WHERE id = 1", [migratedMode]);

      for (const side of ALL_SIDES) {
        const isPrimary = side === targetSide;
        const enabled = isPrimary
          ? (legacy?.enabled ?? 1)
          : migratedMode === "dual" && (side === "left" || side === "right")
            ? 0
            : 1;
        db.run(
          `INSERT OR IGNORE INTO schedule_zone_state
            (side, enabled, paused, away_until, last_applied_at, last_applied_level, last_applied_profile, last_applied_point)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            side,
            enabled,
            isPrimary ? (legacy?.paused ?? 0) : 0,
            isPrimary ? (legacy?.away_until ?? null) : null,
            isPrimary ? (legacy?.last_applied_at ?? null) : null,
            isPrimary ? (legacy?.last_applied_level ?? null) : null,
            isPrimary ? (legacy?.last_applied_profile ?? null) : null,
            isPrimary ? (legacy?.last_applied_point ?? null) : null,
          ],
        );
      }

      // Ensure base schedule profiles exist before inserting default per-zone points.
      db.run("INSERT OR IGNORE INTO schedule_profiles (id, name) VALUES (?, ?)", [
        "weekday",
        "Weekday",
      ]);
      db.run("INSERT OR IGNORE INTO schedule_profiles (id, name) VALUES (?, ?)", [
        "weekend",
        "Weekend",
      ]);

      // Copy existing solo points into left & right if those zones have no points yet.
      const basePoints = db.all<{
        profile_id: string;
        time: string;
        level: number;
        label: string | null;
        sort_order: number;
      }>(
        "SELECT profile_id, time, level, label, sort_order FROM schedule_points WHERE side = 'solo' ORDER BY profile_id, sort_order",
      );

      for (const side of ["left", "right"] as PodSide[]) {
        const count = db.get<{ n: number }>(
          "SELECT COUNT(*) AS n FROM schedule_points WHERE side = ?",
          [side],
        );
        if (!count || count.n === 0) {
          if (basePoints.length > 0) {
            for (const pt of basePoints) {
              db.run(
                "INSERT INTO schedule_points (side, profile_id, time, level, label, sort_order) VALUES (?, ?, ?, ?, ?, ?)",
                [side, pt.profile_id, pt.time, pt.level, pt.label, pt.sort_order],
              );
            }
          } else {
            insertPoints(db, "weekday", WINTER_WARMUP_WEEKDAY, side);
            insertPoints(db, "weekend", WINTER_WARMUP_WEEKEND, side);
          }
        }
      }
    },
  },
  {
    name: "005_biometrics_sources",
    up: (db) => {
      const addSourceCols = (table: string, withExperimental: boolean) => {
        if (!hasColumn(db, table, "source")) {
          db.exec(`ALTER TABLE ${table} ADD COLUMN source TEXT NOT NULL DEFAULT 'whoop';`);
        }
        if (withExperimental && !hasColumn(db, table, "experimental")) {
          db.exec(`ALTER TABLE ${table} ADD COLUMN experimental INTEGER NOT NULL DEFAULT 0;`);
        }
      };
      addSourceCols("physiological_cycles", true);
      addSourceCols("sleeps", true);
      addSourceCols("workouts", true);
      addSourceCols("journal_entries", false);
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_cycles_source ON physiological_cycles(source, wake_onset);
        CREATE INDEX IF NOT EXISTS idx_sleeps_source ON sleeps(source, sleep_onset);
        CREATE INDEX IF NOT EXISTS idx_workouts_source ON workouts(source, workout_start);
      `);
    },
  },
  {
    name: "006_autopilot",
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS autopilot_config (
          side TEXT PRIMARY KEY CHECK (side IN ('left', 'right', 'solo')),
          enabled INTEGER NOT NULL DEFAULT 0,
          max_nightly_delta INTEGER NOT NULL DEFAULT 10,
          stale_hours INTEGER NOT NULL DEFAULT 36,
          biometric_source TEXT NOT NULL DEFAULT 'auto',
          use_biometrics INTEGER NOT NULL DEFAULT 1,
          use_checklist INTEGER NOT NULL DEFAULT 1,
          use_presence_auto_off INTEGER NOT NULL DEFAULT 0,
          presence_absent_min INTEGER NOT NULL DEFAULT 15,
          rules_json TEXT NOT NULL DEFAULT '[]',
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS autopilot_logs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          at TEXT NOT NULL,
          side TEXT NOT NULL,
          profile TEXT NOT NULL,
          point_time TEXT NOT NULL,
          base_level INTEGER NOT NULL,
          adjusted_level INTEGER NOT NULL,
          delta INTEGER NOT NULL,
          applied INTEGER NOT NULL DEFAULT 1,
          reasons_json TEXT NOT NULL,
          skipped_reasons_json TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_autopilot_logs_at ON autopilot_logs(at);
      `);
      const now = new Date().toISOString();
      for (const side of ALL_SIDES) {
        db.run(
          `INSERT OR IGNORE INTO autopilot_config
             (side, enabled, max_nightly_delta, stale_hours, biometric_source, use_biometrics, use_checklist, use_presence_auto_off, presence_absent_min, rules_json, updated_at)
           VALUES (?, 0, 10, 36, 'auto', 1, 1, 0, 15, '[]', ?)`,
          [side, now],
        );
      }
    },
  },
  {
    name: "007_experiments",
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS experiments (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          hypothesis TEXT,
          design TEXT NOT NULL DEFAULT 'alternating',
          checklist_item_id INTEGER,
          metric TEXT NOT NULL DEFAULT 'hrv',
          source TEXT NOT NULL DEFAULT 'auto',
          block_days INTEGER NOT NULL DEFAULT 2,
          target_days INTEGER NOT NULL DEFAULT 14,
          status TEXT NOT NULL DEFAULT 'active',
          started_at TEXT NOT NULL,
          ended_at TEXT,
          created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS experiment_days (
          experiment_id INTEGER NOT NULL,
          date TEXT NOT NULL,
          condition TEXT NOT NULL CHECK (condition IN ('treatment', 'control')),
          adhered INTEGER NOT NULL DEFAULT 1,
          notes TEXT,
          PRIMARY KEY (experiment_id, date),
          FOREIGN KEY (experiment_id) REFERENCES experiments(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_experiment_days_exp ON experiment_days(experiment_id, date);
      `);
    },
  },
];

function backupBeforeMigration(db: HealthDb, firstPendingName: string): string | null {
  if (db.dbPath === ":memory:") return null;
  if (!fs.existsSync(db.dbPath)) return null;
  const stat = fs.statSync(db.dbPath);
  if (stat.size === 0) return null;

  db.checkpoint();
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const safeName = firstPendingName.replace(/[^a-zA-Z0-9_-]/g, "_");
  const backupPath = `${db.dbPath}.bak-${stamp}-pre-${safeName}`;
  fs.copyFileSync(db.dbPath, backupPath);
  return backupPath;
}

export function migrate(db: HealthDb): MigrateResult {
  const sql = fs.readFileSync(schemaSqlPath(), "utf8");
  db.exec(sql);

  const existing = new Set(
    db.all<{ name: string }>("SELECT name FROM schema_migrations").map((row) => row.name),
  );
  const pending = MIGRATIONS.filter((migration) => !existing.has(migration.name));

  let backupPath: string | null = null;
  if (pending.length > 0 && existing.size > 0) {
    backupPath = backupBeforeMigration(db, pending[0].name);
  }

  const applied: string[] = [];
  for (const migration of pending) {
    db.transaction(() => {
      migration.up(db);
      db.run("INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)", [
        migration.name,
        new Date().toISOString(),
      ]);
    });
    applied.push(migration.name);
  }

  seedIfEmpty(db);
  return { applied, backupPath };
}

function seedIfEmpty(db: HealthDb): void {
  const items = db.get<{ n: number }>("SELECT COUNT(*) AS n FROM checklist_items");
  if (!items || items.n === 0) {
    seedChecklist(db);
  }
  const profiles = db.get<{ n: number }>("SELECT COUNT(*) AS n FROM schedule_profiles");
  if (!profiles || profiles.n === 0) {
    seedSchedule(db);
  }
  const state = db.get<{ id: number }>("SELECT id FROM schedule_state WHERE id = 1");
  if (!state) {
    db.run(
      "INSERT INTO schedule_state (id, mode, enabled, paused, active_side, scheduled_side) VALUES (1, 'solo', 1, 0, 'solo', 'solo')",
    );
  }
  for (const side of ALL_SIDES) {
    db.run(
      "INSERT OR IGNORE INTO schedule_zone_state (side, enabled, paused) VALUES (?, 1, 0)",
      [side],
    );
    const ptCount = db.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM schedule_points WHERE side = ?",
      [side],
    );
    if (!ptCount || ptCount.n === 0) {
      insertPoints(db, "weekday", WINTER_WARMUP_WEEKDAY, side);
      insertPoints(db, "weekend", WINTER_WARMUP_WEEKEND, side);
    }
  }
  const pod = db.get<{ id: number }>("SELECT id FROM pod_state WHERE id = 1");
  if (!pod) {
    db.run(
      "INSERT INTO pod_state (id, powered, side, level, adapter, updated_at) VALUES (1, 0, 'solo', 0, NULL, ?)",
      [new Date().toISOString()],
    );
  }
}

function seedDefaults(db: HealthDb): void {
  seedChecklist(db);
  seedSchedule(db);
  db.run(
    "INSERT OR IGNORE INTO schedule_state (id, mode, enabled, paused, active_side, scheduled_side) VALUES (1, 'solo', 1, 0, 'solo', 'solo')",
  );
  for (const side of ALL_SIDES) {
    db.run(
      "INSERT OR IGNORE INTO schedule_zone_state (side, enabled, paused) VALUES (?, 1, 0)",
      [side],
    );
  }
  db.run(
    "INSERT OR IGNORE INTO pod_state (id, powered, side, level, adapter, updated_at) VALUES (1, 0, 'solo', 0, NULL, ?)",
    [new Date().toISOString()],
  );
}

function seedChecklist(db: HealthDb): void {
  const now = new Date().toISOString();
  DEFAULT_ITEMS.forEach((name, index) => {
    db.run(
      "INSERT INTO checklist_items (name, sort_order, archived, created_at, updated_at) VALUES (?, ?, 0, ?, ?)",
      [name, index, now, now],
    );
  });
}

function seedSchedule(db: HealthDb): void {
  db.run("INSERT OR IGNORE INTO schedule_profiles (id, name) VALUES (?, ?)", [
    "weekday",
    "Weekday",
  ]);
  db.run("INSERT OR IGNORE INTO schedule_profiles (id, name) VALUES (?, ?)", [
    "weekend",
    "Weekend",
  ]);
  for (const side of ALL_SIDES) {
    insertPoints(db, "weekday", WINTER_WARMUP_WEEKDAY, side);
    insertPoints(db, "weekend", WINTER_WARMUP_WEEKEND, side);
  }
}

function insertPoints(
  db: HealthDb,
  profileId: string,
  points: { time: string; level: number; label: string }[],
  side: PodSide = "solo",
): void {
  points.forEach((point, index) => {
    db.run(
      "INSERT INTO schedule_points (side, profile_id, time, level, label, sort_order) VALUES (?, ?, ?, ?, ?, ?)",
      [side, profileId, point.time, point.level, point.label, index],
    );
  });
}

export const winterWarmupPreset = {
  weekday: WINTER_WARMUP_WEEKDAY,
  weekend: WINTER_WARMUP_WEEKEND,
};
