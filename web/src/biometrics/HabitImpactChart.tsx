import { useMemo, useState } from "react";
import { formatDelta, type CorrelationRow } from "../api";

type ImpactMetric = "recovery" | "hrv" | "sleep";

interface ConfidenceInfo {
  label: "Strong" | "Early signal" | "Low sample";
  tone: "strong" | "early" | "low";
}

function getConfidence(daysOn: number, daysOff: number): ConfidenceInfo {
  const minSide = Math.min(daysOn, daysOff);
  if (minSide >= 10) return { label: "Strong", tone: "strong" };
  if (minSide >= 3) return { label: "Early signal", tone: "early" };
  return { label: "Low sample", tone: "low" };
}

function valueForMetric(row: CorrelationRow, metric: ImpactMetric): number | null {
  if (metric === "recovery") return row.recoveryDelta;
  if (metric === "hrv") return row.hrvDelta;
  return row.sleepMinDelta;
}

function unitForMetric(metric: ImpactMetric): string {
  if (metric === "recovery") return "%";
  if (metric === "hrv") return " ms";
  return " min";
}

export default function HabitImpactChart({ rows }: { rows: CorrelationRow[] }) {
  const [metric, setMetric] = useState<ImpactMetric>("recovery");

  const ranked = useMemo(() => {
    return [...rows]
      .map((row) => ({
        row,
        value: valueForMetric(row, metric),
        confidence: getConfidence(row.daysOn, row.daysOff),
      }))
      .sort((a, b) => {
        if (a.value === null && b.value === null) return 0;
        if (a.value === null) return 1;
        if (b.value === null) return -1;
        return Math.abs(b.value) - Math.abs(a.value);
      });
  }, [rows, metric]);

  const maxAbs = useMemo(() => {
    const vals = ranked
      .map((entry) => (entry.value !== null ? Math.abs(entry.value) : 0))
      .filter((v) => v > 0);
    return Math.max(metric === "sleep" ? 15 : 5, ...vals);
  }, [ranked, metric]);

  const unit = unitForMetric(metric);

  return (
    <div className="habit-impact-shell">
      <div className="habit-impact-controls">
        <p className="muted">
          Ranked by effect size across matched nights (checked vs unchecked).
        </p>
        <div className="segmented range-segmented" role="tablist" aria-label="Sort impact metric">
          {(
            [
              ["recovery", "Recovery"],
              ["hrv", "HRV"],
              ["sleep", "Sleep"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={metric === key}
              className={metric === key ? "active" : ""}
              onClick={() => setMetric(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="diverging-list">
        {ranked.map(({ row, value, confidence }) => {
          const pct = value !== null ? Math.min(100, (Math.abs(value) / maxAbs) * 100) : 0;
          const isPositive = value !== null && value > 0;
          const isNegative = value !== null && value < 0;
          return (
            <div key={row.itemId} className="diverging-row">
              <div className="diverging-meta">
                <div className="diverging-title">
                  <strong>{row.name}</strong>
                  {row.source === "whoop-journal" ? (
                    <span className="source-pill">WHOOP journal</span>
                  ) : null}
                  <span className={`confidence-pill tone-${confidence.tone}`}>
                    {confidence.label}
                  </span>
                </div>
                <span className="muted">
                  {row.daysOn} on · {row.daysOff} off
                </span>
              </div>

              <div className="diverging-track" aria-hidden="true">
                <div className="diverging-half left">
                  {isNegative ? (
                    <div className="diverging-bar neg" style={{ width: `${pct}%` }} />
                  ) : null}
                </div>
                <div className="diverging-axis" />
                <div className="diverging-half right">
                  {isPositive ? (
                    <div className="diverging-bar pos" style={{ width: `${pct}%` }} />
                  ) : null}
                </div>
              </div>

              <div
                className={`diverging-value ${
                  isPositive ? "delta-pos" : isNegative ? "delta-neg" : "delta-neutral"
                }`}
              >
                {formatDelta(value, unit)}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
