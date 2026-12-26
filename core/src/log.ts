import { HealthDb } from "./db/client.js";

export function logPodAction(
  db: HealthDb,
  entry: {
    action: string;
    side?: string;
    level?: number;
    source?: string;
    ok: boolean;
    detail?: string;
  },
): void {
  db.run(
    `INSERT INTO pod_action_logs (at, action, side, level, source, ok, detail)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      new Date().toISOString(),
      entry.action,
      entry.side ?? null,
      entry.level ?? null,
      entry.source ?? null,
      entry.ok ? 1 : 0,
      entry.detail ?? null,
    ],
  );
}

export function recentPodLogs(db: HealthDb, limit = 50) {
  return db.all(
    "SELECT * FROM pod_action_logs ORDER BY id DESC LIMIT ?",
    [limit],
  );
}
