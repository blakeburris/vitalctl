import { useCallback, useEffect, useMemo, useState, type ReactElement } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceArea,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  AlertTriangle,
  CheckCircle2,
  Dumbbell,
  HeartPulse,
  Moon,
  ShieldCheck,
  Sparkles,
  Upload,
} from "lucide-react";
import {
  api,
  formatDelta,
  formatMinutes,
  type BiometricSourceInfo,
  type CorrelationRow,
  type PhysiologyStability,
  type SleepSummary,
  type TrendPoint,
  type WorkoutPoint,
} from "../api";
import ChartTooltip from "../charts/ChartTooltip";
import { compactIcon } from "../ui/iconProps";
import { useToast } from "../ui/ToastProvider";
import HabitImpactChart from "./HabitImpactChart";
import WhoopDropzone from "./WhoopDropzone";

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

function Sparkline({
  values,
  color,
}: {
  values: Array<number | null | undefined>;
  color: string;
}) {
  const nums = values.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (nums.length < 2) return null;
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  const span = Math.max(0.001, max - min);
  const w = 112;
  const h = 26;
  const pts = nums
    .map((v, i) => {
      const x = (i / (nums.length - 1)) * w;
      const y = h - 3 - ((v - min) / span) * (h - 6);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <svg className="kpi-sparkline" viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <polyline fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" points={pts} />
    </svg>
  );
}

export default function BiometricsView() {
  const { pushToast } = useToast();
  const [days, setDays] = useState<DayRange>(() =>
    typeof window !== "undefined" && window.innerWidth <= 640 ? 30 : 90,
  );
  const [source, setSource] = useState<string | undefined>(undefined);
  const [activeSource, setActiveSource] = useState<string>("whoop");
  const [sources, setSources] = useState<BiometricSourceInfo[]>([]);
  const [trends, setTrends] = useState<TrendPoint[]>([]);
  const [workouts, setWorkouts] = useState<WorkoutPoint[]>([]);
  const [summary, setSummary] = useState<SleepSummary | null>(null);
  const [physiology, setPhysiology] = useState<PhysiologyStability | null>(null);
  const [correlations, setCorrelations] = useState<CorrelationRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);
  const [showDropzone, setShowDropzone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(
    async (range: DayRange, signal?: AbortSignal, targetSource = source) => {
      setError(null);
      const [whoop, corr] = await Promise.all([
        api.trends(range, signal, targetSource),
        api.correlations(targetSource, signal),
      ]);
      if (signal?.aborted) return;
      setTrends(whoop.trends);
      setWorkouts(whoop.workouts);
      setSummary(whoop.summary);
      setPhysiology(whoop.physiology ?? null);
      setActiveSource(whoop.source ?? "whoop");
      setSources(whoop.sources ?? []);
      setCorrelations(corr);
      setLoading(false);
    },
    [source],
  );

  useEffect(() => {
    const controller = new AbortController();
    loadData(days, controller.signal, source).catch((err: Error) => {
      if (err.name === "AbortError") return;
      setLoading(false);
      setError(err.message);
    });
    return () => controller.abort();
  }, [days, source, loadData]);

  async function handleImportDir() {
    setImporting(true);
    setError(null);
    try {
      const result = await api.importWhoop();
      await loadData(days);
      if (result.files.length === 0) {
        pushToast(`No WHOOP CSVs found in ${result.dir}`, "info");
      } else {
        pushToast(
          `Synced ${result.totals.physiological_cycles} nights from ${result.files.length} files`,
          "ok",
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      pushToast(msg, "error");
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

  const recent21 = useMemo(() => trends.slice(-21), [trends]);

  const hrvBand = useMemo(() => {
    const mean = physiology?.baselines.hrvMean;
    const std = physiology?.baselines.hrvStd;
    if (mean == null || std == null) return null;
    return { low: Math.max(0, Math.round(mean - std)), high: Math.round(mean + std) };
  }, [physiology]);

  const rhrBand = useMemo(() => {
    const mean = physiology?.baselines.rhrMean;
    const std = physiology?.baselines.rhrStd;
    if (mean == null || std == null) return null;
    return { low: Math.max(0, Math.round(mean - std)), high: Math.round(mean + std) };
  }, [physiology]);

  const isEmpty = !loading && trends.length === 0;
  const latest = physiology?.latest ?? summary?.latest ?? null;
  const deltas = physiology?.deltas;
  const flags = physiology?.flags;
  const activeSourceMeta = sources.find((s) => s.source === activeSource);
  const isExperimentalSource = Boolean(activeSourceMeta?.experimental || activeSource === "freesleep");
  const sourceLabel = (src: string) =>
    src === "whoop"
      ? "WHOOP"
      : src === "apple_health"
        ? "Apple Health"
        : src === "freesleep"
          ? "Free Sleep (Experimental)"
          : src;

  return (
    <div className="stack">
      <section className="card">
        <div className="card-head">
          <h1>Biometrics history</h1>
          <div className="biometrics-controls">
            {sources.length > 1 ? (
              <div className="segmented" role="tablist" aria-label="Biometric device source">
                {sources.map((entry) => (
                  <button
                    key={entry.source}
                    type="button"
                    role="tab"
                    aria-selected={activeSource === entry.source}
                    className={activeSource === entry.source ? "active" : ""}
                    onClick={() => setSource(entry.source)}
                  >
                    {sourceLabel(entry.source)}
                  </button>
                ))}
              </div>
            ) : null}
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
              onClick={() => setShowDropzone((v) => !v)}
            >
              <Upload {...compactIcon} />
              Upload ZIP / CSV
            </button>
            <button
              type="button"
              className="btn ghost compact"
              disabled={importing}
              onClick={() => void handleImportDir()}
            >
              {importing ? "Syncing…" : "Sync folder"}
            </button>
          </div>
        </div>

        {error ? (
          <p className="alert-error" role="alert">
            {error}
          </p>
        ) : null}

        <p className="muted section-lead">
          Source: <strong>{sourceLabel(activeSource)}</strong> · 30-day baselines are isolated per device (never blended across wearables).
        </p>

        {isExperimentalSource ? (
          <div className="schedule-banner paused" role="status" style={{ marginBottom: "var(--space-4)" }}>
            <span className="heading-with-icon">
              <AlertTriangle {...compactIcon} />
              Experimental sensor data — Free Sleep heart rate is validated, but HRV and breathing rate are experimental and excluded from Autopilot.
            </span>
          </div>
        ) : null}

        {showDropzone && !isEmpty ? (
          <div style={{ marginBottom: "var(--space-4)" }}>
            <WhoopDropzone
              onImported={async () => {
                setShowDropzone(false);
                await loadData(days);
              }}
            />
          </div>
        ) : null}

        {!isEmpty ? (
          <div className="kpi-grid" aria-label="Latest vs 30-day baseline">
            <div className="stat-tile kpi-tile">
              <span className="kpi-label">Recovery</span>
              <strong>
                {loading || latest?.recovery == null ? "—" : `${Math.round(latest.recovery)}%`}
              </strong>
              <span
                className={`kpi-delta ${
                  (deltas?.recovery ?? 0) > 0
                    ? "delta-pos"
                    : (deltas?.recovery ?? 0) < 0
                      ? "delta-neg"
                      : "delta-neutral"
                }`}
              >
                {deltas?.recovery != null ? `${formatDelta(deltas.recovery, "%")} vs 30d` : `Avg ${summary?.avgRecovery != null ? `${Math.round(summary.avgRecovery)}%` : "—"}`}
              </span>
              <Sparkline values={recent21.map((p) => p.recovery)} color="var(--ok)" />
            </div>

            <div className="stat-tile kpi-tile">
              <span className="kpi-label">HRV</span>
              <strong>
                {loading || latest?.hrv == null ? "—" : `${Math.round(latest.hrv)} ms`}
              </strong>
              <span
                className={`kpi-delta ${
                  (deltas?.hrv ?? 0) > 0
                    ? "delta-pos"
                    : (deltas?.hrv ?? 0) < 0
                      ? "delta-neg"
                      : "delta-neutral"
                }`}
              >
                {deltas?.hrv != null ? `${formatDelta(deltas.hrv, " ms")} vs 30d` : `Avg ${summary?.avgHrv != null ? `${Math.round(summary.avgHrv)} ms` : "—"}`}
              </span>
              <Sparkline values={recent21.map((p) => p.hrv)} color="var(--cool-2)" />
            </div>

            <div className="stat-tile kpi-tile">
              <span className="kpi-label">Resting HR</span>
              <strong>
                {loading || latest?.rhr == null ? "—" : `${Math.round(latest.rhr)} bpm`}
              </strong>
              <span
                className={`kpi-delta ${
                  (deltas?.rhr ?? 0) < 0
                    ? "delta-pos"
                    : (deltas?.rhr ?? 0) > 0
                      ? "delta-neg"
                      : "delta-neutral"
                }`}
              >
                {deltas?.rhr != null ? `${formatDelta(deltas.rhr, " bpm")} vs 30d` : `Avg ${summary?.avgRhr != null ? `${Math.round(summary.avgRhr)} bpm` : "—"}`}
              </span>
              <Sparkline values={recent21.map((p) => p.rhr)} color="var(--heat)" />
            </div>

            <div className="stat-tile kpi-tile">
              <span className="kpi-label">Sleep</span>
              <strong>{loading ? "—" : formatMinutes(latest?.asleepMin ?? summary?.avgAsleepMin)}</strong>
              <span
                className={`kpi-delta ${
                  (deltas?.asleepMin ?? 0) > 0
                    ? "delta-pos"
                    : (deltas?.asleepMin ?? 0) < 0
                      ? "delta-neg"
                      : "delta-neutral"
                }`}
              >
                {deltas?.asleepMin != null ? `${formatDelta(deltas.asleepMin, " min")} vs 30d` : `Avg ${formatMinutes(summary?.avgAsleepMin)}`}
              </span>
              <Sparkline values={recent21.map((p) => p.asleepMin)} color="var(--violet)" />
            </div>
          </div>
        ) : null}
      </section>

      {isEmpty ? (
        <section className="card">
          <div className="empty-state">
            <h2>No WHOOP history imported yet</h2>
            <p>
              Drag and drop your WHOOP export ZIP or individual CSV files below, or place them in ~/Health/strap/whoop-export/.
            </p>
            <WhoopDropzone onImported={() => loadData(days)} />
          </div>
        </section>
      ) : (
        <>
          {/* Physiology Stability / Recovery Readiness */}
          {physiology?.latest ? (
            <section className="card">
              <div className="card-head">
                <h2 className="heading-with-icon">
                  <ShieldCheck {...compactIcon} />
                  Physiology stability &amp; recovery readiness
                </h2>
                <span
                  className={`state ${
                    flags?.status === "elevated"
                      ? "warm"
                      : flags?.status === "watch"
                        ? "paused"
                        : "on"
                  }`}
                >
                  {flags?.status === "elevated" || flags?.status === "watch" ? (
                    <AlertTriangle {...compactIcon} />
                  ) : (
                    <CheckCircle2 {...compactIcon} />
                  )}
                  {flags?.status === "elevated"
                    ? "Elevated strain — recovery watch"
                    : flags?.status === "watch"
                      ? "1 elevated marker"
                      : "Stable physiology"}
                </span>
              </div>

              {flags?.status === "elevated" ? (
                <p className="alert-error" role="alert">
                  Multiple recovery markers are elevated vs your 30-day baseline (
                  {[
                    flags.elevatedRhr ? "RHR" : null,
                    flags.elevatedSkinTemp ? "skin temp" : null,
                    flags.elevatedRespRate ? "respiratory rate" : null,
                  ]
                    .filter(Boolean)
                    .join(", ")}
                  ). Consider prioritizing sleep and cooler recovery curves tonight.
                </p>
              ) : null}

              <div className="physio-grid">
                <div className={`physio-tile ${flags?.elevatedSkinTemp ? "is-flagged" : ""}`}>
                  <span>Skin temp</span>
                  <strong>
                    {physiology.latest.skinTempC != null
                      ? `${physiology.latest.skinTempC.toFixed(1)}°C`
                      : "—"}
                  </strong>
                  <small>
                    {deltas?.skinTempC != null ? `${formatDelta(deltas.skinTempC, "°C")} vs 30d` : "30d baseline"}
                  </small>
                </div>

                <div className={`physio-tile ${flags?.elevatedRespRate ? "is-flagged" : ""}`}>
                  <span>Resp rate</span>
                  <strong>
                    {physiology.latest.respiratoryRate != null
                      ? `${physiology.latest.respiratoryRate.toFixed(1)} rpm`
                      : "—"}
                  </strong>
                  <small>
                    {deltas?.respiratoryRate != null
                      ? `${formatDelta(deltas.respiratoryRate, " rpm")} vs 30d`
                      : "30d baseline"}
                  </small>
                </div>

                <div className="physio-tile">
                  <span>SpO₂</span>
                  <strong>
                    {physiology.latest.spo2 != null ? `${physiology.latest.spo2.toFixed(1)}%` : "—"}
                  </strong>
                  <small>
                    {physiology.baselines.spo2Mean != null
                      ? `30d avg ${physiology.baselines.spo2Mean.toFixed(1)}%`
                      : "Blood oxygen"}
                  </small>
                </div>

                <div className="physio-tile">
                  <span>Sleep efficiency</span>
                  <strong>
                    {physiology.latest.sleepEfficiency != null
                      ? `${Math.round(physiology.latest.sleepEfficiency)}%`
                      : "—"}
                  </strong>
                  <small>
                    {physiology.latest.sleepConsistency != null
                      ? `Consistency ${Math.round(physiology.latest.sleepConsistency)}%`
                      : "Time asleep / in bed"}
                  </small>
                </div>

                <div className="physio-tile">
                  <span>Sleep debt</span>
                  <strong>
                    {physiology.latest.sleepDebtMin != null
                      ? `${Math.round(physiology.latest.sleepDebtMin)} min`
                      : "—"}
                  </strong>
                  <small>Carried into latest night</small>
                </div>

                <div className="physio-tile">
                  <span>Naps ({physiology.windowDays}d)</span>
                  <strong>{physiology.naps.count}</strong>
                  <small>
                    {physiology.naps.count > 0
                      ? `${formatMinutes(physiology.naps.totalMin)} total`
                      : "No naps logged"}
                  </small>
                </div>
              </div>
            </section>
          ) : null}

          <section className="card chart-card">
            <div className="card-head">
              <h2 className="heading-with-icon">
                <HeartPulse {...compactIcon} />
                HRV and resting heart rate
              </h2>
              {hrvBand && rhrBand ? (
                <span className="muted">
                  30d normal bands: HRV {hrvBand.low}–{hrvBand.high} ms · RHR {rhrBand.low}–{rhrBand.high} bpm
                </span>
              ) : null}
            </div>
            <ChartFrame>
              <LineChart data={trendSeries} syncId="whoop" margin={{ top: 12, right: 8, left: 0, bottom: 4 }}>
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
                {hrvBand ? (
                  <ReferenceArea
                    yAxisId="hrv"
                    y1={hrvBand.low}
                    y2={hrvBand.high}
                    fill="var(--cool-2)"
                    fillOpacity={0.08}
                    ifOverflow="extendDomain"
                  />
                ) : null}
                {rhrBand ? (
                  <ReferenceArea
                    yAxisId="rhr"
                    y1={rhrBand.low}
                    y2={rhrBand.high}
                    fill="var(--heat)"
                    fillOpacity={0.06}
                    ifOverflow="extendDomain"
                  />
                ) : null}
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
              <BarChart data={sleepStages} syncId="whoop" margin={{ top: 12, right: 8, left: 0, bottom: 4 }}>
                <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" />
                <XAxis dataKey="shortDate" tick={tickStyle} minTickGap={24} />
                <YAxis tick={tickStyle} width={42} tickFormatter={(v) => `${Number(v)}h`} />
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
              <LineChart data={trendSeries} syncId="whoop" margin={{ top: 12, right: 8, left: 0, bottom: 4 }}>
                <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" />
                <XAxis dataKey="shortDate" tick={tickStyle} minTickGap={24} />
                <YAxis
                  yAxisId="recovery"
                  tick={tickStyle}
                  domain={[0, 100]}
                  width={42}
                  tickFormatter={(v) => `${v}%`}
                />
                <YAxis yAxisId="strain" orientation="right" tick={tickStyle} domain={[0, 21]} width={36} />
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
              Habit impact
            </h2>
            {correlations.every((row) => row.daysOn === 0 && row.daysOff === 0) ? (
              <div className="empty-state">
                <p>Log daily habits on the Checklist tab to see next-morning recovery and HRV impact.</p>
              </div>
            ) : (
              <HabitImpactChart rows={correlations} />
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
