import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, History, RefreshCw } from "lucide-react";
import { api, formatLevel, type PodLogEntry } from "../api";
import { compactIcon } from "../ui/iconProps";

function formatTimestamp(iso: string): string {
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  return new Date(parsed).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function actionLabel(entry: PodLogEntry): string {
  switch (entry.action) {
    case "schedule-temp":
      return `Scheduled stage ${entry.level !== null ? formatLevel(entry.level) : ""}`.trim();
    case "temp":
      return `Set target ${entry.level !== null ? formatLevel(entry.level) : ""}`.trim();
    case "on":
      return "Power on";
    case "off":
      return "Power off";
    case "schedule-pause":
      return "Schedule paused";
    case "schedule-resume":
      return "Schedule resumed";
    default:
      return entry.action;
  }
}

export default function PodActivityDrawer({ refreshKey }: { refreshKey: number }) {
  const [open, setOpen] = useState(false);
  const [logs, setLogs] = useState<PodLogEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadLogs = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const rows = await api.podLogs(30, signal);
      if (!signal?.aborted) setLogs(rows);
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadLogs(controller.signal);
    return () => controller.abort();
  }, [loadLogs, refreshKey]);

  const missedStages = logs.filter((entry) => entry.source === "scheduler" && !entry.ok);
  const failedActions = logs.filter((entry) => !entry.ok);

  return (
    <section className="card activity-drawer">
      <div className="activity-header">
        <button
          type="button"
          className="activity-toggle"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <span className="heading-with-icon">
            <History {...compactIcon} />
            <strong>Recent Pod activity</strong>
          </span>
          <span className="badge-group">
            {missedStages.length > 0 ? (
              <span className="state warm">
                <AlertTriangle {...compactIcon} />
                {missedStages.length} missed {missedStages.length === 1 ? "stage" : "stages"}
              </span>
            ) : failedActions.length > 0 ? (
              <span className="state warm">
                <AlertTriangle {...compactIcon} />
                {failedActions.length} failed
              </span>
            ) : logs.length > 0 ? (
              <span className="state on">
                <CheckCircle2 {...compactIcon} />
                {logs.length} logged · healthy
              </span>
            ) : (
              <span className="muted">No events yet</span>
            )}
            {open ? <ChevronUp {...compactIcon} /> : <ChevronDown {...compactIcon} />}
          </span>
        </button>
        {open ? (
          <button
            type="button"
            className="btn ghost compact"
            disabled={loading}
            onClick={() => void loadLogs()}
          >
            <RefreshCw {...compactIcon} />
            Refresh
          </button>
        ) : null}
      </div>

      {missedStages.length > 0 && !open ? (
        <p className="alert-error activity-summary-alert" role="alert">
          Last missed scheduled stage ({formatTimestamp(missedStages[0].at)}):{" "}
          {missedStages[0].detail || "Pod unreachable"}. Expand activity to inspect.
        </p>
      ) : null}

      {open ? (
        <div className="activity-body">
          {error ? (
            <p className="alert-error" role="alert">
              {error}
            </p>
          ) : null}
          {logs.length === 0 ? (
            <div className="empty-state">
              <p>No Pod actions or scheduled stage transitions have been logged yet.</p>
            </div>
          ) : (
            <ul className="activity-list">
              {logs.map((entry) => {
                const isMissedStage = entry.source === "scheduler" && !entry.ok;
                return (
                  <li key={entry.id} className={entry.ok ? "" : "is-failed"}>
                    <div className="activity-row-main">
                      <span className="activity-icon" aria-hidden="true">
                        {entry.ok ? <CheckCircle2 {...compactIcon} /> : <AlertTriangle {...compactIcon} />}
                      </span>
                      <div className="activity-row-text">
                        <strong>
                          {actionLabel(entry)}
                          {isMissedStage ? " — missed scheduled stage" : !entry.ok ? " — failed" : ""}
                        </strong>
                        <span className="muted">
                          {entry.source ?? "system"}
                          {entry.side ? ` · ${entry.side}` : ""}
                          {entry.detail ? ` · ${entry.detail}` : ""}
                        </span>
                      </div>
                    </div>
                    <time className="activity-time" dateTime={entry.at}>
                      {formatTimestamp(entry.at)}
                    </time>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : null}
    </section>
  );
}
