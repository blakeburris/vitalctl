import { useCallback, useEffect, useMemo, useState, type ReactElement } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Check, Dumbbell, HeartPulse, Moon, Sparkles, Upload } from "lucide-react";
import {
  api,
  formatMinutes,
  type CorrelationRow,
  type SleepSummary,
  type TrendPoint,
  type WorkoutPoint,
} from "../api";
import ChartTooltip from "../charts/ChartTooltip";
import CorrelationCard from "../ui/CorrelationCard";
import { compactIcon } from "../ui/iconProps";

const RANGES = [14, 30, 90] as const;
type DayRange = (typeof RANGES)[number];

const tooltipProps = {
  content: <ChartTooltip />,
  allowEscapeViewBox: { x: true, y: true },
  wrapperStyle: { zIndex: 40, outline: "none", pointerEvents: "none" as const },
  offset: 16,
  isAnimationActive: false,
  cursor: { stroke: "rgba(248, 250, 252, 0.18)", strokeWidth: 1 },
};

const chartAnim = { isAnimationActive: false };
const tickStyle = { fill: "var(--muted)", fontSize: 12 };

function roundHours(min: number | null): number | null {
  if (min === null || !Number.isFinite(min)) return null;
  return Math.round((min / 60) * 100) / 100;
}

export default function BiometricsView() {
  const [days, setDays] = useState<DayRange>(() =>
    typeof window !== "undefined" && window.innerWidth <= 640 ? 30 : 90,
  );
  const [trends, setTrends] = useState<TrendPoint[]>([]);
  const [workouts, setWorkouts] = useState<WorkoutPoint[]>([]);
  const [summary, setSummary] = useState<SleepSummary | null>(null);
  const [correlations, setCorrelations] = useState<CorrelationRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);
  const [importNote, setImportNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async (range: DayRange, signal?: AbortSignal) => {
    setError(null);
    const [whoop, corr] = await Promise.all([api.trends(range, signal), api.correlations(signal)]);
    if (signal?.aborted) return;
    setTrends(whoop.trends);
    setWorkouts(whoop.workouts);
    setSummary(whoop.summary);
    setCorrelations(corr);
    setLoading(false);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    loadData(days, controller.signal).catch((err: Error) => {
      if (err.name === "AbortError") return;
      setLoading(false);
      setError(err.message);
    });
    return () => controller.abort();
  }, [days, loadData]);

  async function handleImport() {
    setImporting(true);
    setError(null);
    setImportNote(null);
    try {
      const result = await api.importWhoop();
      await loadData(days);
      if (result.files.length === 0) {
        setImportNote(`No WHOOP CSV files found in ${result.dir}`);
      } else {
        setImportNote(
          `Imported ${result.totals.physiological_cycles} nights from ${result.files.length} files`,
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setImporting(false);
    }
  }

  const trendSeries = useMemo(
    () =>
      trends.map((point) => ({
        ...point,
        shortDate: point.date.slice(5),
      })),
    [trends],
  );

  const sleepStages = useMemo(
    () =>
      trends.map((point) => ({
        shortDate: point.date.slice(5),
        deep: roundHours(point.deepMin),
        rem: roundHours(point.remMin),
        light: roundHours(point.lightMin),
        awake: roundHours(point.awakeMin),
      })),
    [trends],
  );

  const isEmpty = !loading && trends.length === 0;

  return (
    <div className="stack">
      <section className="card">
        <div className="card-head">
          <h1>Biometrics and WHOOP history</h1>
          <div className="biometrics-controls">
            <div className="segmented range-segmented" role="tablist" aria-label="History window">
              {RANGES.map((option) => (
                <button
                  key={option}
                  type="button"
                  role="tab"
                  aria-selected={days === option}
                  className={days === option ? "active" : ""}
                  onClick={() => setDays(option)}
                >
                  {option}d
                </button>
              ))}
            </div>
            <button
              type="button"
              className="btn compact"
              disabled={importing}
              onClick={() => void handleImport()}
            >
              <Upload {...compactIcon} />
              {importing ? "Importing…" : "Import CSVs"}
            </button>
          </div>
        </div>

        {error ? (
          <p className="alert-error" role="alert">
            {error}
          </p>
        ) : null}

        {importNote ? (
          <p className="feedback-pill" role="status">
            <Check {...compactIcon} />
            {importNote}
          </p>
        ) : null}

        <p className="muted section-lead">
          Local SQLite archive from imported WHOOP CSV exports. Demo mode uses synthetic nights only.
        </p>

        {!isEmpty ? (
          <div className="kpi-grid" aria-label="Recent averages">
            <div className="stat-tile">
              <strong>
                {loading || summary?.avgRecovery == null
                  ? "—"
                  : `${Math.round(summary.avgRecovery)}%`}
              </strong>
              <span>Avg recovery</span>
            </div>
            <div className="stat-tile">
              <strong>
                {loading || summary?.avgHrv == null ? "—" : `${Math.round(summary.avgHrv)} ms`}
              </strong>
              <span>Avg HRV</span>
            </div>
            <div className="stat-tile">
              <strong>
                {loading || summary?.avgRhr == null ? "—" : `${Math.round(summary.avgRhr)} bpm`}
              </strong>
              <span>Avg RHR</span>
            </div>
            <div className="stat-tile">
              <strong>{loading ? "—" : formatMinutes(summary?.avgAsleepMin)}</strong>
              <span>Avg sleep</span>
            </div>
          </div>
        ) : null}
      </section>

      {isEmpty ? (
        <section className="card">
          <div className="empty-state">
            <h2>No WHOOP history imported yet</h2>
            <p>
              Export your WHOOP data (physiological_cycles.csv, sleeps.csv, workouts.csv, journal_entries.csv) into ~/Health/strap/whoop-export/ and click Import CSVs above.
            </p>
            <button
              type="button"
              className="btn primary"
              disabled={importing}
              onClick={() => void handleImport()}
            >
              <Upload {...compactIcon} />
              {importing ? "Importing…" : "Import WHOOP CSVs"}
            </button>
          </div>
        </section>
      ) : (
        <>
          <section className="card chart-card">
            <h2 className="heading-with-icon">
              <HeartPulse {...compactIcon} />
              HRV and resting heart rate
            </h2>
            <ChartFrame>
              <LineChart data={trendSeries} margin={{ top: 12, right: 8, left: 0, bottom: 4 }}>
                <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" />
                <XAxis dataKey="shortDate" tick={tickStyle} minTickGap={24} />
                <YAxis
                  yAxisId="hrv"
                  tick={tickStyle}
                  domain={["dataMin - 4", "dataMax + 4"]}
                  width={42}
                  tickFormatter={(v) => `${Math.round(Number(v))}`}
                />
                <YAxis
                  yAxisId="rhr"
                  orientation="right"
                  tick={tickStyle}
                  domain={["dataMin - 3", "dataMax + 3"]}
                  width={42}
                  tickFormatter={(v) => `${Math.round(Number(v))}`}
                />
                <Tooltip {...tooltipProps} />
                <Legend />
                <Line
                  yAxisId="hrv"
                  type="monotone"
                  dataKey="hrv"
                  name="HRV"
                  unit=" ms"
                  stroke="var(--cool-2)"
                  dot={false}
                  strokeWidth={2.2}
                  {...chartAnim}
                />
                <Line
                  yAxisId="rhr"
                  type="monotone"
                  dataKey="rhr"
                  name="RHR"
                  unit=" bpm"
                  stroke="var(--heat)"
                  dot={false}
                  strokeWidth={2.2}
                  {...chartAnim}
                />
              </LineChart>
            </ChartFrame>
          </section>

          <section className="card chart-card">
            <h2 className="heading-with-icon">
              <Moon {...compactIcon} />
              Sleep duration and stages
            </h2>
            <ChartFrame>
              <BarChart data={sleepStages} margin={{ top: 12, right: 8, left: 0, bottom: 4 }}>
                <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" />
                <XAxis dataKey="shortDate" tick={tickStyle} minTickGap={24} />
                <YAxis
                  tick={tickStyle}
                  width={42}
                  tickFormatter={(v) => `${Number(v)}h`}
                />
                <Tooltip {...tooltipProps} />
                <Legend />
                <Bar dataKey="deep" stackId="sleep" fill="var(--violet)" name="Deep" unit=" h" {...chartAnim} />
                <Bar dataKey="rem" stackId="sleep" fill="var(--cool-2)" name="REM" unit=" h" {...chartAnim} />
                <Bar dataKey="light" stackId="sleep" fill="#475569" name="Light" unit=" h" {...chartAnim} />
                <Bar dataKey="awake" stackId="sleep" fill="var(--heat)" name="Awake" unit=" h" {...chartAnim} />
              </BarChart>
            </ChartFrame>
          </section>

          <section className="card chart-card">
            <h2 className="heading-with-icon">
              <Dumbbell {...compactIcon} />
              Workouts and strain
            </h2>
            <ChartFrame>
              <LineChart data={trendSeries} margin={{ top: 12, right: 8, left: 0, bottom: 4 }}>
                <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" />
                <XAxis dataKey="shortDate" tick={tickStyle} minTickGap={24} />
                <YAxis
                  yAxisId="recovery"
                  tick={tickStyle}
                  domain={[0, 100]}
                  width={42}
                  tickFormatter={(v) => `${v}%`}
                />
                <YAxis
                  yAxisId="strain"
                  orientation="right"
                  tick={tickStyle}
                  domain={[0, 21]}
                  width={36}
                />
                <Tooltip {...tooltipProps} />
                <Legend />
                <Line
                  yAxisId="recovery"
                  type="monotone"
                  dataKey="recovery"
                  name="Recovery"
                  unit="%"
                  stroke="var(--ok)"
                  dot={false}
                  strokeWidth={2.2}
                  {...chartAnim}
                />
                <Line
                  yAxisId="strain"
                  type="monotone"
                  dataKey="strain"
                  name="Day strain"
                  stroke="var(--heat)"
                  dot={false}
                  strokeWidth={2.2}
                  {...chartAnim}
                />
              </LineChart>
            </ChartFrame>
            {workouts.length === 0 ? (
              <p className="muted" style={{ marginTop: "var(--space-4)" }}>
                No workouts logged in this window.
              </p>
            ) : (
              <ul className="workout-list">
                {workouts
                  .slice(-8)
                  .reverse()
                  .map((workout, index) => (
                    <li key={`${workout.start}-${workout.activity ?? index}`}>
                      <strong>{workout.activity ?? "Workout"}</strong>
                      <span>{workout.start}</span>
                      <span>
                        {workout.durationMin ?? "—"} min · strain {workout.strain ?? "—"}
                      </span>
                    </li>
                  ))}
              </ul>
            )}
          </section>

          <section className="card">
            <h2 className="heading-with-icon">
              <Sparkles {...compactIcon} />
              Checklist impact
            </h2>
            {correlations.every((row) => row.daysOn === 0 && row.daysOff === 0) ? (
              <div className="empty-state">
                <p>Log daily habits on the Checklist tab to see next-morning recovery and HRV impact.</p>
              </div>
            ) : (
              <div className="corr-list">
                {correlations.map((row) => (
                  <CorrelationCard key={row.itemId} row={row} />
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function ChartFrame({ children }: { children: ReactElement }) {
  return (
    <div className="chart-frame">
      <ResponsiveContainer width="100%" height={280}>
        {children}
      </ResponsiveContainer>
    </div>
  );
}
