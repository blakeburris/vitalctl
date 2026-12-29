import { execFile } from "node:child_process";
import type { VitalctlConfig } from "./config.js";
import type { HealthDb } from "./db/client.js";

export type AlertSeverity = "info" | "warn" | "error";

export interface PodAlert {
  id: number;
  createdAt: string;
  kind: string;
  severity: AlertSeverity;
  side: string | null;
  dedupeKey: string;
  title: string;
  detail: string;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
}

export interface RaiseAlertInput {
  kind: string;
  severity: AlertSeverity;
  side?: string | null;
  dedupeKey: string;
  title: string;
  detail: string;
  at?: Date;
}

export interface AlertDispatchHooks {
  desktop?: (title: string, body: string) => void;
  webhook?: (url: string, alert: PodAlert) => Promise<void>;
}

const DEDUPE_WINDOW_MS = 30 * 60 * 1000;

interface AlertRow {
  id: number;
  created_at: string;
  kind: string;
  severity: string;
  side: string | null;
  dedupe_key: string;
  title: string;
  detail: string;
  acknowledged_at: string | null;
  resolved_at: string | null;
}

function mapAlert(row: AlertRow): PodAlert {
  return {
    id: row.id,
    createdAt: row.created_at,
    kind: row.kind,
    severity: (row.severity as AlertSeverity) || "warn",
    side: row.side,
    dedupeKey: row.dedupe_key,
    title: row.title,
    detail: row.detail,
    acknowledgedAt: row.acknowledged_at,
    resolvedAt: row.resolved_at,
  };
}

export function raiseAlert(
  db: HealthDb,
  input: RaiseAlertInput,
  config?: Pick<VitalctlConfig, "alertDesktop" | "alertWebhookUrl">,
  hooks?: AlertDispatchHooks,
): { alert: PodAlert; created: boolean } {
  const now = input.at ?? new Date();
  const iso = now.toISOString();
  const cleanTitle = input.title.trim().slice(0, 140);
  const cleanDetail = input.detail.trim().slice(0, 500);

  const open = db.get<AlertRow>(
    `SELECT * FROM pod_alerts
     WHERE dedupe_key = ? AND resolved_at IS NULL AND acknowledged_at IS NULL
     ORDER BY id DESC LIMIT 1`,
    [input.dedupeKey],
  );

  if (open) {
    const ageMs = now.getTime() - Date.parse(open.created_at);
    if (Number.isFinite(ageMs) && ageMs < DEDUPE_WINDOW_MS) {
      db.run("UPDATE pod_alerts SET detail = ?, title = ? WHERE id = ?", [
        cleanDetail,
        cleanTitle,
        open.id,
      ]);
      const updated = db.get<AlertRow>("SELECT * FROM pod_alerts WHERE id = ?", [open.id])!;
      return { alert: mapAlert(updated), created: false };
    }
  }

  const inserted = db.run(
    `INSERT INTO pod_alerts (created_at, kind, severity, side, dedupe_key, title, detail)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [iso, input.kind, input.severity, input.side ?? null, input.dedupeKey, cleanTitle, cleanDetail],
  );
  const row = db.get<AlertRow>("SELECT * FROM pod_alerts WHERE id = ?", [
    Number(inserted.lastInsertRowid),
  ])!;
  const alert = mapAlert(row);

  if (config?.alertDesktop) {
    if (hooks?.desktop) {
      hooks.desktop(alert.title, alert.detail);
    } else {
      sendDesktopNotification(alert.title, alert.detail);
    }
  }
  if (config?.alertWebhookUrl && isValidWebhookUrl(config.alertWebhookUrl)) {
    const send = hooks?.webhook ?? postAlertWebhook;
    void send(config.alertWebhookUrl, alert).catch(() => undefined);
  }

  return { alert, created: true };
}

export function resolveAlerts(
  db: HealthDb,
  filter: { kind?: string; side?: string; dedupeKey?: string },
  at = new Date(),
): number {
  const clauses: string[] = ["resolved_at IS NULL"];
  const params: Array<string> = [at.toISOString()];
  if (filter.kind) {
    clauses.push("kind = ?");
    params.push(filter.kind);
  }
  if (filter.side) {
    clauses.push("side = ?");
    params.push(filter.side);
  }
  if (filter.dedupeKey) {
    clauses.push("dedupe_key = ?");
    params.push(filter.dedupeKey);
  }
  const result = db.run(
    `UPDATE pod_alerts SET resolved_at = ? WHERE ${clauses.join(" AND ")}`,
    params,
  );
  return Number(result.changes);
}

export function listAlerts(
  db: HealthDb,
  options: { activeOnly?: boolean; limit?: number } = {},
): PodAlert[] {
  const limit = Math.max(1, Math.min(200, Math.round(options.limit ?? 30)));
  const where = options.activeOnly
    ? "WHERE acknowledged_at IS NULL AND resolved_at IS NULL"
    : "";
  const rows = db.all<AlertRow>(
    `SELECT * FROM pod_alerts ${where} ORDER BY id DESC LIMIT ?`,
    [limit],
  );
  return rows.map(mapAlert);
}

export function acknowledgeAlert(db: HealthDb, id: number, at = new Date()): PodAlert | null {
  db.run("UPDATE pod_alerts SET acknowledged_at = ? WHERE id = ?", [at.toISOString(), id]);
  const row = db.get<AlertRow>("SELECT * FROM pod_alerts WHERE id = ?", [id]);
  return row ? mapAlert(row) : null;
}

export function acknowledgeAllAlerts(db: HealthDb, at = new Date()): number {
  const result = db.run(
    "UPDATE pod_alerts SET acknowledged_at = ? WHERE acknowledged_at IS NULL",
    [at.toISOString()],
  );
  return Number(result.changes);
}

export function isValidWebhookUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function sendDesktopNotification(title: string, body: string): void {
  const safeTitle = title.replace(/[\r\n]+/g, " ");
  const safeBody = body.replace(/[\r\n]+/g, " ");
  execFile(
    "omarchy-notification-send",
    [safeTitle, safeBody],
    { timeout: 4000 },
    (err) => {
      if (!err) return;
      execFile("notify-send", ["-u", "critical", safeTitle, safeBody], { timeout: 4000 }, () => {
        // best effort
      });
    },
  );
}

async function postAlertWebhook(url: string, alert: PodAlert): Promise<void> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        source: "vitalctl",
        alert,
      }),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeout);
  }
}
