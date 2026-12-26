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

export function migrate(db: HealthDb): void {
  const sql = fs.readFileSync(schemaSqlPath(), "utf8");
  db.exec(sql);

  const applied = db.get<{ name: string }>(
    "SELECT name FROM schema_migrations WHERE name = ?",
    ["001_init"],
  );
  if (!applied) {
    seedDefaults(db);
    db.run(
      "INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)",
      ["001_init", new Date().toISOString()],
    );
  } else {
    seedIfEmpty(db);
  }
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
      "INSERT INTO schedule_state (id, enabled, paused, active_side) VALUES (1, 1, 0, 'solo')",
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
    "INSERT OR IGNORE INTO schedule_state (id, enabled, paused, active_side) VALUES (1, 1, 0, 'solo')",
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
