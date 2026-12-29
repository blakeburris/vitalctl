import fs from "node:fs";
import path from "node:path";
import { listAlerts } from "./alerts.js";
import { getAutopilotConfig, listAutopilotLogs } from "./autopilot.js";
import { isLoopbackHost } from "./config.js";
import type { HealthDb } from "./db/client.js";
import { getSchedule } from "./db/schedule.js";
import { listBiometricSources } from "./db/whoop-query.js";
import { recentPodLogs } from "./log.js";
import type { Runtime } from "./runtime.js";

export type CheckStatus = "ok" | "warn" | "error";

export interface DoctorCheck {
  id: string;
  label: string;
  status: CheckStatus;
  detail: string;
}

export interface DoctorReport {
  ok: boolean;
  checkedAt: string;
  checks: DoctorCheck[];
}

export interface BackupSummary {
  path: string;
  fileName: string;
  sizeBytes: number;
  createdAt: string;
  totalBackups: number;
}

export function backupsDirFor(db: HealthDb): string | null {
  if (db.dbPath === ":memory:") return null;
  return path.join(path.dirname(db.dbPath), "backups");
}

export function listDatabaseBackups(db: HealthDb): Array<{
  fileName: string;
  path: string;
  sizeBytes: number;
  mtimeIso: string;
}> {
  const dir = backupsDirFor(db);
  if (!dir || !fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".db"))
    .map((fileName) => {
      const fullPath = path.join(dir, fileName);
      const stat = fs.statSync(fullPath);
      return {
        fileName,
        path: fullPath,
        sizeBytes: stat.size,
        mtimeIso: stat.mtime.toISOString(),
      };
    })
    .sort((a, b) => b.mtimeIso.localeCompare(a.mtimeIso));
}

export function createDatabaseBackup(db: HealthDb, keep = 14): BackupSummary {
  const dir = backupsDirFor(db);
  if (!dir) {
    throw new Error("Cannot back up an in-memory database");
  }
  if (!fs.existsSync(db.dbPath)) {
    throw new Error(`Database file not found: ${db.dbPath}`);
  }
  fs.mkdirSync(dir, { recursive: true });
  db.checkpoint();

  const createdAt = new Date().toISOString();
  const stamp = createdAt.replace(/[:.]/g, "-");
  const fileName = `health-${stamp}.db`;
  const dest = path.join(dir, fileName);
  fs.copyFileSync(db.dbPath, dest);
  const sizeBytes = fs.statSync(dest).size;

  const all = listDatabaseBackups(db);
  const maxKeep = Math.max(1, Math.min(100, Math.round(keep)));
  for (const stale of all.slice(maxKeep)) {
    try {
      fs.unlinkSync(stale.path);
    } catch {
      // ignore cleanup failures
    }
  }

  return {
    path: dest,
    fileName,
    sizeBytes,
    createdAt,
    totalBackups: Math.min(all.length, maxKeep),
  };
}

export async function runDoctor(runtime: Runtime): Promise<DoctorReport> {
  const checks: DoctorCheck[] = [];

  // 1. Database integrity & migrations
  try {
    const integrity = runtime.db.get<{ quick_check: string }>("PRAGMA quick_check;");
    const migrations = runtime.db.all<{ name: string }>("SELECT name FROM schema_migrations");
    const sizeBytes =
      runtime.db.dbPath !== ":memory:" && fs.existsSync(runtime.db.dbPath)
        ? fs.statSync(runtime.db.dbPath).size
        : 0;
    const ok = integrity?.quick_check === "ok";
    checks.push({
      id: "database",
      label: "SQLite database",
      status: ok ? "ok" : "error",
      detail: ok
        ? `Healthy (${migrations.length} migrations, ${Math.round(sizeBytes / 1024)} KB)`
        : `Integrity issue: ${integrity?.quick_check ?? "unknown"}`,
    });
  } catch (err) {
    checks.push({
      id: "database",
      label: "SQLite database",
      status: "error",
      detail: err instanceof Error ? err.message : String(err),
    });
  }

  // 2. Network & auth security posture
  const loopback = isLoopbackHost(runtime.config.host);
  const hasAuth = Boolean(runtime.config.authToken);
  if (!loopback && !hasAuth) {
    checks.push({
      id: "security",
      label: "Network & auth posture",
      status: "warn",
      detail: `Bound to ${runtime.config.host} without VITALCTL_AUTH_TOKEN — set a token whenever exposing beyond loopback.`,
    });
  } else {
    checks.push({
      id: "security",
      label: "Network & auth posture",
      status: "ok",
      detail: hasAuth
        ? `Bound to ${runtime.config.host} with VITALCTL_AUTH_TOKEN enabled`
        : `Bound to loopback (${runtime.config.host})`,
    });
  }

  // 3. Pod adapter connectivity
  try {
    const status = await runtime.pod.getStatus(false);
    checks.push({
      id: "adapter",
      label: `Pod adapter (${runtime.adapter.name})`,
      status: status.error ? "error" : "ok",
      detail: status.error
        ? `Adapter error: ${status.error}`
        : `Reachable (${status.side}: ${status.powered ? `level ${status.level}` : "off"})`,
    });
  } catch (err) {
    checks.push({
      id: "adapter",
      label: `Pod adapter (${runtime.adapter.name})`,
      status: "error",
      detail: err instanceof Error ? err.message : String(err),
    });
  }

  // 4. status.json freshness
  try {
    if (!fs.existsSync(runtime.config.statusFile)) {
      checks.push({
        id: "status-file",
        label: "Omarchy status.json",
        status: "warn",
        detail: `Not yet written at ${runtime.config.statusFile}`,
      });
    } else {
      const parsed = JSON.parse(fs.readFileSync(runtime.config.statusFile, "utf8")) as {
        updatedAt?: string;
      };
      const ageSec = parsed.updatedAt
        ? Math.max(0, Math.round((Date.now() - Date.parse(parsed.updatedAt)) / 1000))
        : null;
      const fresh = ageSec !== null && ageSec <= 120;
      checks.push({
        id: "status-file",
        label: "Omarchy status.json",
        status: fresh ? "ok" : "warn",
        detail:
          ageSec === null
            ? "Missing updatedAt timestamp"
            : fresh
              ? `Fresh (${ageSec}s ago)`
              : `Stale (${ageSec}s old)`,
      });
    }
  } catch (err) {
    checks.push({
      id: "status-file",
      label: "Omarchy status.json",
      status: "warn",
      detail: err instanceof Error ? err.message : String(err),
    });
  }

  // 5. Active alerts
  const activeAlerts = listAlerts(runtime.db, { activeOnly: true, limit: 20 });
  checks.push({
    id: "alerts",
    label: "Active Pod alerts",
    status: activeAlerts.length === 0 ? "ok" : "warn",
    detail:
      activeAlerts.length === 0
        ? "No unacknowledged alerts"
        : `${activeAlerts.length} active alert(s): ${activeAlerts[0].title}`,
  });

  // 6. Backups & biometric sources
  const backups = listDatabaseBackups(runtime.db);
  const sources = listBiometricSources(runtime.db);
  checks.push({
    id: "backups",
    label: "Local backups",
    status: backups.length > 0 ? "ok" : "warn",
    detail:
      backups.length > 0
        ? `${backups.length} backup(s), latest ${backups[0].mtimeIso.slice(0, 16).replace("T", " ")}`
        : "No manual backups yet — run POST /api/system/backup or click Backup DB.",
  });
  checks.push({
    id: "biometrics",
    label: "Biometric sources",
    status: "ok",
    detail:
      sources.length === 0
        ? "No biometric records imported yet"
        : sources.map((s) => `${s.source} (${s.nights} nights)`).join(", "),
  });

  const ok = !checks.some((c) => c.status === "error");
  return {
    ok,
    checkedAt: new Date().toISOString(),
    checks,
  };
}

export function exportAllData(db: HealthDb) {
  return {
    exportedAt: new Date().toISOString(),
    schemaVersion: "vitalctl-export-v1",
    migrations: db.all("SELECT name, applied_at FROM schema_migrations ORDER BY id ASC"),
    sources: listBiometricSources(db),
    physiological_cycles: db.all("SELECT * FROM physiological_cycles ORDER BY cycle_start ASC"),
    sleeps: db.all("SELECT * FROM sleeps ORDER BY sleep_onset ASC"),
    workouts: db.all("SELECT * FROM workouts ORDER BY workout_start ASC"),
    journal_entries: db.all("SELECT * FROM journal_entries ORDER BY cycle_start ASC"),
    checklist_items: db.all("SELECT * FROM checklist_items ORDER BY sort_order ASC, id ASC"),
    checklist_completions: db.all("SELECT * FROM checklist_completions ORDER BY date ASC, item_id ASC"),
    schedule: getSchedule(db),
    autopilot: {
      solo: getAutopilotConfig(db, "solo"),
      left: getAutopilotConfig(db, "left"),
      right: getAutopilotConfig(db, "right"),
      recentLogs: listAutopilotLogs(db, 100),
    },
    alerts: listAlerts(db, { activeOnly: false, limit: 100 }),
    pod_action_logs: recentPodLogs(db, 200),
  };
}
