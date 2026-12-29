import fs from "node:fs";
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
      "INSERT INTO schedule_state (id, enabled, paused, active_side, scheduled_side) VALUES (1, 1, 0, 'solo', 'solo')",
    );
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
    "INSERT OR IGNORE INTO schedule_state (id, enabled, paused, active_side, scheduled_side) VALUES (1, 1, 0, 'solo', 'solo')",
  );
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
  insertPoints(db, "weekday", WINTER_WARMUP_WEEKDAY);
  insertPoints(db, "weekend", WINTER_WARMUP_WEEKEND);
}

function insertPoints(
  db: HealthDb,
  profileId: string,
  points: { time: string; level: number; label: string }[],
): void {
  points.forEach((point, index) => {
    db.run(
      "INSERT INTO schedule_points (profile_id, time, level, label, sort_order) VALUES (?, ?, ?, ?, ?)",
      [profileId, point.time, point.level, point.label, index],
    );
  });
}

export const winterWarmupPreset = {
  weekday: WINTER_WARMUP_WEEKDAY,
  weekend: WINTER_WARMUP_WEEKEND,
};
