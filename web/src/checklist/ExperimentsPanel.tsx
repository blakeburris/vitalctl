import { useCallback, useEffect, useState } from "react";
import { Check, FlaskConical, Plus, Trash2, X } from "lucide-react";
import { api, type ExperimentView } from "../api";
import { compactIcon } from "../ui/iconProps";
import { useToast } from "../ui/ToastProvider";

const METRIC_LABELS: Record<string, string> = {
  hrv: "HRV (ms)",
  recovery: "Recovery (%)",
  rhr: "Resting HR (bpm)",
  asleep_min: "Sleep duration (min)",
};

export default function ExperimentsPanel() {
  const { pushToast } = useToast();
  const [experiments, setExperiments] = useState<ExperimentView[]>([]);
  const [showNew, setShowNew] = useState(false);
  const [name, setName] = useState("");
  const [metric, setMetric] = useState<"hrv" | "recovery" | "rhr" | "asleep_min">("hrv");
  const [blockDays, setBlockDays] = useState(2);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const list = await api.experiments(false);
    setExperiments(list);
  }, []);

  useEffect(() => {
    void load().catch(() => undefined);
  }, [load]);

  async function handleCreate() {
    if (!name.trim()) return;
    setBusy(true);
    try {
      await api.createExperiment({
        name: name.trim(),
        design: "alternating",
        metric,
        blockDays,
        targetDays: 14,
      });
      setName("");
      setShowNew(false);
      await load();
      pushToast("Alternating N=1 experiment created", "ok");
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <div className="card-head">
        <div className="heading-with-icon">
          <FlaskConical {...compactIcon} />
          <h2>N=1 experiments (alternating)</h2>
        </div>
        <button
          type="button"
          className="btn ghost compact"
          onClick={() => setShowNew((v) => !v)}
        >
          <Plus {...compactIcon} />
          {showNew ? "Close" : "New trial"}
        </button>
      </div>

      <p className="muted section-lead">
        Alternating treatment/control blocks (A-B-A-B) reduce week-to-week confounding and allow an honest <strong>inconclusive</strong> verdict when noise dominates.
      </p>

      {showNew ? (
        <div className="away-panel" style={{ marginBottom: "var(--space-4)" }}>
          <div className="away-controls">
            <input
              type="text"
              placeholder="e.g. No caffeine after 1 PM"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={busy}
              style={{ flex: 1, minWidth: 200 }}
            />
            <select
              aria-label="Target metric"
              value={metric}
              onChange={(e) => setMetric(e.target.value as typeof metric)}
              disabled={busy}
            >
              <option value="hrv">HRV (ms)</option>
              <option value="recovery">Recovery (%)</option>
              <option value="rhr">Resting HR (bpm)</option>
              <option value="asleep_min">Sleep duration</option>
            </select>
            <select
              aria-label="Alternating block length"
              value={blockDays}
              onChange={(e) => setBlockDays(Number(e.target.value))}
              disabled={busy}
            >
              <option value={1}>Alternate daily (1d)</option>
              <option value={2}>2-day blocks (A-A-B-B)</option>
              <option value={3}>3-day blocks</option>
            </select>
            <button
              type="button"
              className="btn primary compact"
              disabled={busy || !name.trim()}
              onClick={() => void handleCreate()}
            >
              Start trial
            </button>
          </div>
        </div>
      ) : null}

      {experiments.length === 0 ? (
        <div className="empty-state">
          <p>
            No active trials yet. Start an alternating experiment to test a single habit or temperature tweak cleanly.
          </p>
        </div>
      ) : (
        <div className="stack" style={{ gap: "var(--space-3)" }}>
          {experiments.map((exp) => {
            const verdictClass =
              exp.analysis.verdict === "positive"
                ? "cool"
                : exp.analysis.verdict === "negative"
                  ? "warm"
                  : "";
            return (
              <div key={exp.id} className="stat-tile" style={{ textAlign: "left" }}>
                <div className="away-head">
                  <strong>{exp.name}</strong>
                  <div className="away-controls">
                    <span className={`state ${exp.todayCondition === "treatment" ? "cool" : ""}`}>
                      Tonight: {exp.todayCondition === "treatment" ? "Treatment" : "Control"}
                    </span>
                    <span className={`state ${verdictClass}`}>
                      Verdict: {exp.analysis.verdict}
                    </span>
                  </div>
                </div>
                <p className="muted" style={{ margin: "6px 0", fontSize: "var(--text-xs)" }}>
                  {METRIC_LABELS[exp.metric] ?? exp.metric} · {exp.blockDays}d alternating · Matched nights:{" "}
                  {exp.analysis.treatmentN} treatment vs {exp.analysis.controlN} control
                  {exp.analysis.delta !== null
                    ? ` · Δ ${exp.analysis.delta > 0 ? "+" : ""}${exp.analysis.delta}${
                        exp.analysis.ci95HalfWidth !== null ? ` ± ${exp.analysis.ci95HalfWidth}` : ""
                      }`
                    : ""}
                </p>
                <p className="muted" style={{ margin: "0 0 8px", fontSize: "var(--text-xs)" }}>
                  {exp.analysis.verdictReason}
                </p>
                <div className="away-head">
                  <div className="away-controls">
                    <button
                      type="button"
                      className={`btn compact ${exp.todayLogged?.adhered ? "primary" : "ghost"}`}
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          await api.logExperimentDay(exp.id, true);
                          await load();
                          pushToast(`Logged tonight (${exp.todayCondition}) followed`, "ok");
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      <Check {...compactIcon} />
                      Followed tonight
                    </button>
                    <button
                      type="button"
                      className={`btn compact ${exp.todayLogged && !exp.todayLogged.adhered ? "warm" : "ghost"}`}
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          await api.logExperimentDay(exp.id, false);
                          await load();
                          pushToast("Logged tonight skipped (excluded from analysis)", "info");
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      <X {...compactIcon} />
                      Skipped
                    </button>
                  </div>
                  <button
                    type="button"
                    className="btn ghost compact"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      try {
                        await api.deleteExperiment(exp.id);
                        await load();
                        pushToast("Experiment deleted", "info");
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    <Trash2 {...compactIcon} />
                    Remove
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
