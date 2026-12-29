-- vitalctl local health database

CREATE TABLE IF NOT EXISTS schema_migrations (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS physiological_cycles (
  cycle_start TEXT PRIMARY KEY,
  cycle_end TEXT,
  timezone TEXT,
  recovery_score REAL,
  resting_hr REAL,
  hrv_ms REAL,
  skin_temp_c REAL,
  spo2 REAL,
  day_strain REAL,
  energy_cal REAL,
  max_hr REAL,
  avg_hr REAL,
  sleep_onset TEXT,
  wake_onset TEXT,
  sleep_performance REAL,
  respiratory_rate REAL,
  asleep_min REAL,
  in_bed_min REAL,
  light_min REAL,
  deep_min REAL,
  rem_min REAL,
  awake_min REAL,
  sleep_need_min REAL,
  sleep_debt_min REAL,
  sleep_efficiency REAL,
  sleep_consistency REAL,
  source TEXT NOT NULL DEFAULT 'whoop',
  experimental INTEGER NOT NULL DEFAULT 0,
  imported_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sleeps (
  id TEXT PRIMARY KEY,
  cycle_start TEXT,
  cycle_end TEXT,
  timezone TEXT,
  sleep_onset TEXT,
  wake_onset TEXT,
  sleep_performance REAL,
  respiratory_rate REAL,
  asleep_min REAL,
  in_bed_min REAL,
  light_min REAL,
  deep_min REAL,
  rem_min REAL,
  awake_min REAL,
  sleep_need_min REAL,
  sleep_debt_min REAL,
  sleep_efficiency REAL,
  sleep_consistency REAL,
  nap INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'whoop',
  experimental INTEGER NOT NULL DEFAULT 0,
  imported_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS workouts (
  id TEXT PRIMARY KEY,
  cycle_start TEXT,
  cycle_end TEXT,
  timezone TEXT,
  workout_start TEXT,
  workout_end TEXT,
  duration_min REAL,
  activity_name TEXT,
  activity_strain REAL,
  energy_cal REAL,
  max_hr REAL,
  avg_hr REAL,
  hr_zone_1 REAL,
  hr_zone_2 REAL,
  hr_zone_3 REAL,
  hr_zone_4 REAL,
  hr_zone_5 REAL,
  gps_enabled INTEGER,
  source TEXT NOT NULL DEFAULT 'whoop',
  experimental INTEGER NOT NULL DEFAULT 0,
  imported_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS journal_entries (
  id TEXT PRIMARY KEY,
  cycle_start TEXT,
  cycle_end TEXT,
  timezone TEXT,
  question_text TEXT NOT NULL,
  answered_yes INTEGER,
  notes TEXT,
  source TEXT NOT NULL DEFAULT 'whoop',
  imported_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS checklist_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS checklist_completions (
  item_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  completed INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (item_id, date),
  FOREIGN KEY (item_id) REFERENCES checklist_items(id)
);

CREATE TABLE IF NOT EXISTS schedule_profiles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS schedule_points (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  side TEXT NOT NULL DEFAULT 'solo',
  profile_id TEXT NOT NULL,
  time TEXT NOT NULL,
  level INTEGER NOT NULL,
  label TEXT,
  sort_order INTEGER NOT NULL,
  FOREIGN KEY (profile_id) REFERENCES schedule_profiles(id)
);

CREATE TABLE IF NOT EXISTS schedule_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  mode TEXT NOT NULL DEFAULT 'solo',
  enabled INTEGER NOT NULL DEFAULT 1,
  paused INTEGER NOT NULL DEFAULT 0,
  active_side TEXT NOT NULL DEFAULT 'solo',
  scheduled_side TEXT NOT NULL DEFAULT 'solo',
  away_until TEXT,
  last_applied_at TEXT,
  last_applied_level INTEGER,
  last_applied_profile TEXT,
  last_applied_point TEXT
);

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

CREATE TABLE IF NOT EXISTS pod_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  powered INTEGER NOT NULL DEFAULT 0,
  side TEXT NOT NULL DEFAULT 'solo',
  level INTEGER NOT NULL DEFAULT 0,
  adapter TEXT,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS pod_action_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  action TEXT NOT NULL,
  side TEXT,
  level INTEGER,
  source TEXT,
  ok INTEGER NOT NULL,
  detail TEXT
);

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

CREATE INDEX IF NOT EXISTS idx_sleeps_cycle ON sleeps(cycle_start);
CREATE INDEX IF NOT EXISTS idx_workouts_start ON workouts(workout_start);
CREATE INDEX IF NOT EXISTS idx_journal_cycle ON journal_entries(cycle_start);
CREATE INDEX IF NOT EXISTS idx_completions_date ON checklist_completions(date);
CREATE INDEX IF NOT EXISTS idx_pod_logs_at ON pod_action_logs(at);
CREATE INDEX IF NOT EXISTS idx_pod_alerts_active ON pod_alerts(acknowledged_at, resolved_at, created_at);
CREATE INDEX IF NOT EXISTS idx_schedule_points_side_profile ON schedule_points(side, profile_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_autopilot_logs_at ON autopilot_logs(at);
CREATE INDEX IF NOT EXISTS idx_experiment_days_exp ON experiment_days(experiment_id, date);
