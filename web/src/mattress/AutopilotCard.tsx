import { useCallback, useEffect, useState } from "react";
import { ChevronDown, ChevronUp, Plus, Sliders, Sparkles, Trash2 } from "lucide-react";
import {
  api,
  formatLevel,
  type AutopilotConfig,
  type AutopilotLogEntry,
  type AutopilotPreview,
  type ChecklistItem,
  type PodSide,
} from "../api";
import { compactIcon } from "../ui/iconProps";
import { useToast } from "../ui/ToastProvider";

export default function AutopilotCard({ side }: { side: PodSide }) {
  const { pushToast } = useToast();
  const [open, setOpen] = useState(false);
  const [config, setConfig] = useState<AutopilotConfig | null>(null);
  const [preview, setPreview] = useState<AutopilotPreview | null>(null);
  const [logs, setLogs] = useState<AutopilotLogEntry[]>([]);
  const [items, setItems] = useState<ChecklistItem[]>([]);
  const [newItemId, setNewItemId] = useState<string>("");
  const [newDelta, setNewDelta] = useState<number>(-4);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const today = new Date().toISOString().slice(0, 10);
    const [cfg, prev, recentLogs, checklist] = await Promise.all([
      api.autopilotConfig(side),
      api.autopilotPreview(side),
      api.autopilotLogs(10),
      api.checklist(today, false).catch(() => null),
    ]);
    setConfig(cfg);
    setPreview(prev);
    setLogs(recentLogs);
    if (checklist) {
      setItems(checklist.items);
      if (!newItemId && checklist.items.length > 0) {
        setNewItemId(String(checklist.items[0].id));
      }
    }
  }, [side, newItemId]);

  useEffect(() => {
    void load().catch(() => undefined);
  }, [load]);

  async function patchConfig(patch: Partial<Omit<AutopilotConfig, "side" | "updatedAt">>, toast?: string) {
    setSaving(true);
    try {
      const updated = await api.saveAutopilotConfig(side, patch);
      setConfig(updated);
      const nextPreview = await api.autopilotPreview(side);
      setPreview(nextPreview);
      if (toast) pushToast(toast, "ok");
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="card">
      <div className="card-head">
        <div className="heading-with-icon">
          <Sparkles {...compactIcon} />
          <h2>Local Autopilot ({side})</h2>
          <span className={`state ${config?.enabled ? "cool" : ""}`}>
            {config?.enabled ? "Opt-in active" : "Off by default"}
          </span>
        </div>
        <button
          type="button"
          className="btn ghost compact"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
        >
          {open ? <ChevronUp {...compactIcon} /> : <ChevronDown {...compactIcon} />}
          {open ? "Hide" : "Configure & preview"}
        </button>
      </div>

      {!open ? (
        <p className="muted">
          {config?.enabled
            ? `Active with ±${config.maxNightlyDelta} nightly cap · Tonight's preview delta: ${formatLevel(preview?.cappedDelta ?? 0)}.`
            : "Off by default. Preview capped biometric & checklist adjustments before turning on."}
        </p>
      ) : null}

      {open && config && preview ? (
        <div className="stack" style={{ marginTop: "var(--space-3)" }}>
          <div className="away-head">
            <label className="heading-with-icon" style={{ cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={config.enabled}
                disabled={saving}
                onChange={(e) =>
                  void patchConfig(
                    { enabled: e.target.checked },
                    e.target.checked ? `Autopilot enabled for ${side}` : `Autopilot paused for ${side}`,
                  )
                }
              />
              <span>Enable capped local Autopilot for {side}</span>
            </label>
            <div className="away-controls">
              <label className="muted" style={{ fontSize: "var(--text-xs)" }}>
                Max nightly delta (±):{" "}
                <input
                  type="number"
                  min={1}
                  max={25}
                  value={config.maxNightlyDelta}
                  disabled={saving}
                  style={{ width: 64 }}
                  onChange={(e) => {
                    const val = Math.max(1, Math.min(25, Number(e.target.value) || 10));
                    void patchConfig({ maxNightlyDelta: val });
                  }}
                />
              </label>
              <label className="muted" style={{ fontSize: "var(--text-xs)" }}>
                Stale cutoff (hrs):{" "}
                <input
                  type="number"
                  min={6}
                  max={168}
                  value={config.staleHours}
                  disabled={saving}
                  style={{ width: 68 }}
                  onChange={(e) => {
                    const val = Math.max(6, Math.min(168, Number(e.target.value) || 36));
                    void patchConfig({ staleHours: val });
                  }}
                />
              </label>
            </div>
          </div>

          <div className="schedule-banner">
            <span className="heading-with-icon">
              <Sliders {...compactIcon} />
              Tonight ({preview.profile}): delta {formatLevel(preview.cappedDelta)}
              {preview.capped ? ` (capped from ${formatLevel(preview.rawDelta)})` : ""} · Biometrics (
              {preview.biometricSource}):{" "}
              {preview.biometricsFresh
                ? `fresh (${preview.biometricsAgeHours}h)`
                : "stale / missing — biometric rules skipped"}
            </span>
          </div>

          {preview.triggeredRules.length > 0 ? (
            <div className="stack" style={{ gap: "var(--space-1)" }}>
              <p className="field-label">Triggered rules</p>
              {preview.triggeredRules.map((r) => (
                <p key={r.ruleId} className="muted" style={{ margin: 0 }}>
                  • {r.reason}
                </p>
              ))}
            </div>
          ) : null}

          {preview.skippedRules.length > 0 ? (
            <div className="stack" style={{ gap: "var(--space-1)" }}>
              <p className="field-label">Skipped guardrails</p>
              {preview.skippedRules.map((r, i) => (
                <p key={`${r.ruleId}-${i}`} className="muted" style={{ margin: 0 }}>
                  • {r.reason}
                </p>
              ))}
            </div>
          ) : null}

          <div className="stack" style={{ gap: "var(--space-2)" }}>
            <p className="field-label">Rules (checklist rules bind to item ID)</p>
            {config.rules.map((rule) => (
              <div key={rule.id} className="away-head">
                <label className="heading-with-icon" style={{ cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={rule.enabled}
                    disabled={saving}
                    onChange={(e) => {
                      const nextRules = config.rules.map((r) =>
                        r.id === rule.id ? { ...r, enabled: e.target.checked } : r,
                      );
                      void patchConfig({ rules: nextRules });
                    }}
                  />
                  <span>
                    {rule.kind === "checklist_item"
                      ? `Checklist #${rule.itemId} (${items.find((i) => i.id === rule.itemId)?.name ?? "archived item"})`
                      : rule.note || rule.kind}{" "}
                    → <strong>{formatLevel(rule.delta)}</strong>
                  </span>
                </label>
                {rule.kind === "checklist_item" ? (
                  <button
                    type="button"
                    className="btn ghost compact"
                    disabled={saving}
                    onClick={() =>
                      void patchConfig({ rules: config.rules.filter((r) => r.id !== rule.id) })
                    }
                  >
                    <Trash2 {...compactIcon} />
                    Remove
                  </button>
                ) : null}
              </div>
            ))}

            {items.length > 0 ? (
              <div className="away-controls">
                <select
                  aria-label="Checklist item for Autopilot rule"
                  value={newItemId}
                  onChange={(e) => setNewItemId(e.target.value)}
                  disabled={saving}
                >
                  {items.map((item) => (
                    <option key={item.id} value={item.id}>
                      #{item.id} · {item.name}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={-25}
                  max={25}
                  value={newDelta}
                  aria-label="Checklist rule temperature delta"
                  style={{ width: 72 }}
                  onChange={(e) => setNewDelta(Number(e.target.value) || 0)}
                />
                <button
                  type="button"
                  className="btn compact"
                  disabled={saving || !newItemId}
                  onClick={() => {
                    const id = Number(newItemId);
                    if (!Number.isInteger(id)) return;
                    const nextRules = [
                      ...config.rules,
                      {
                        id: `checklist-${id}-${Date.now()}`,
                        kind: "checklist_item" as const,
                        enabled: true,
                        itemId: id,
                        delta: Math.max(-25, Math.min(25, Math.round(newDelta))),
                      },
                    ];
                    void patchConfig({ rules: nextRules }, "Added checklist Autopilot rule");
                  }}
                >
                  <Plus {...compactIcon} />
                  Add checklist rule
                </button>
              </div>
            ) : null}
          </div>

          {logs.length > 0 ? (
            <div className="stack" style={{ gap: "var(--space-1)" }}>
              <p className="field-label">Recent Autopilot decisions</p>
              {logs.slice(0, 5).map((entry) => (
                <p key={entry.id} className="muted" style={{ margin: 0, fontSize: "var(--text-xs)" }}>
                  {entry.at.slice(0, 16).replace("T", " ")} · {entry.side} {entry.pointTime}:{" "}
                  {formatLevel(entry.baseLevel)} → {formatLevel(entry.adjustedLevel)} (
                  {entry.reasons.join("; ") || "no adjustments"})
                </p>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
