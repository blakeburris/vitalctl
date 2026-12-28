import { formatDelta, type CorrelationRow } from "../api";

function deltaClass(value: number | null): string {
  if (value === null || Math.abs(value) < 0.05) return "delta-neutral";
  return value > 0 ? "delta-pos" : "delta-neg";
}

export default function CorrelationCard({ row }: { row: CorrelationRow }) {
  const lowSample = row.daysOn < 3 || row.daysOff < 3;
  const noData = row.daysOn === 0 && row.daysOff === 0;

  return (
    <article className="corr-card">
      <div className="corr-head">
        <div className="corr-title-group">
          <h3>{row.name}</h3>
          {row.source === "whoop-journal" ? (
            <span className="source-pill">WHOOP journal</span>
          ) : null}
        </div>
        <span className="corr-sample">
          {noData ? "No matched nights" : `${row.daysOn} on · ${row.daysOff} off`}
        </span>
      </div>
      <dl className="corr-metrics">
        <div>
          <dt>Recovery</dt>
          <dd className={deltaClass(row.recoveryDelta)}>{formatDelta(row.recoveryDelta, "%")}</dd>
        </div>
        <div>
          <dt>HRV</dt>
          <dd className={deltaClass(row.hrvDelta)}>{formatDelta(row.hrvDelta, " ms")}</dd>
        </div>
        <div>
          <dt>Sleep</dt>
          <dd className={deltaClass(row.sleepMinDelta)}>{formatDelta(row.sleepMinDelta, " min")}</dd>
        </div>
      </dl>
      {!noData && lowSample ? (
        <p className="corr-note">Low sample size — log at least 3 nights on and off for reliable trends.</p>
      ) : null}
    </article>
  );
}
