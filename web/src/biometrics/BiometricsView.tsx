import { useEffect, useState, type ReactElement } from "react";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  Bar,
  BarChart,
} from "recharts";
import { api, type CorrelationRow, type TrendPoint, type WorkoutPoint } from "../api";
import ChartTooltip from "../charts/ChartTooltip";

const tooltipProps = {
  content: <ChartTooltip />,
  allowEscapeViewBox: { x: true, y: true },
  wrapperStyle: { zIndex: 40, outline: "none", pointerEvents: "none" as const },
  offset: 16,
  isAnimationActive: false,
  cursor: { stroke: "rgba(232,237,245,0.18)", strokeWidth: 1 },
};

const chartAnim = { isAnimationActive: false };

export default function BiometricsView() {
  const [trends, setTrends] = useState<TrendPoint[]>([]);
  const [workouts, setWorkouts] = useState<WorkoutPoint[]>([]);
  const [correlations, setCorrelations] = useState<CorrelationRow[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([api.trends(90), api.correlations()])
      .then(([whoop, corr]) => {
        setTrends(whoop.trends);
        setWorkouts(whoop.workouts);
        setCorrelations(corr);
      })
      .catch((err: Error) => setError(err.message));
  }, []);

  const sleepStages = trends.map((point) => ({
    date: point.date.slice(5),
    light: point.lightMin,
    deep: point.deepMin,
    rem: point.remMin,
    awake: point.awakeMin,
  }));

  return (
    <div className="stack">
      <section className="card">
        <div className="card-head">
          <h1>Biometrics and WHOOP history</h1>
        </div>
        {error ? <p className="alert-error" role="alert">{error}</p> : null}
        <p className="muted section-lead">Local archive from imported WHOOP CSV exports. Demo mode uses synthetic nights only.</p>
      </section>
      <section className="card chart-card">
        <h2>HRV and resting heart rate</h2>
        <ChartFrame>
          <LineChart data={trends} margin={{ top: 12, right: 12, left: 0, bottom: 4 }}>
            <CartesianGrid stroke="#1e293b" />
            <XAxis dataKey="date" tick={{ fill: "#94a3b8", fontSize: 11 }} />
            <YAxis tick={{ fill: "#94a3b8", fontSize: 11 }} />
            <Tooltip {...tooltipProps} />
            <Legend />
            <Line type="monotone" dataKey="hrv" name="HRV ms" stroke="#22d3ee" dot={false} strokeWidth={2.2} {...chartAnim} />
            <Line type="monotone" dataKey="rhr" name="RHR bpm" stroke="#fb7185" dot={false} strokeWidth={2.2} {...chartAnim} />
          </LineChart>
        </ChartFrame>
      </section>
      <section className="card chart-card">
        <h2>Sleep duration and stages</h2>
        <ChartFrame>
          <BarChart data={sleepStages} margin={{ top: 12, right: 12, left: 0, bottom: 4 }}>
            <CartesianGrid stroke="#1e293b" />
            <XAxis dataKey="date" tick={{ fill: "#94a3b8", fontSize: 11 }} />
            <YAxis tick={{ fill: "#94a3b8", fontSize: 11 }} />
            <Tooltip {...tooltipProps} />
            <Legend />
            <Bar dataKey="deep" stackId="sleep" fill="#818cf8" name="Deep" {...chartAnim} />
            <Bar dataKey="rem" stackId="sleep" fill="#22d3ee" name="REM" {...chartAnim} />
            <Bar dataKey="light" stackId="sleep" fill="#38bdf8" name="Light" {...chartAnim} />
            <Bar dataKey="awake" stackId="sleep" fill="#fb7185" name="Awake" {...chartAnim} />
          </BarChart>
        </ChartFrame>
      </section>
      <section className="card chart-card">
        <h2>Workouts and strain</h2>
        <ChartFrame>
          <LineChart data={trends} margin={{ top: 12, right: 12, left: 0, bottom: 4 }}>
            <CartesianGrid stroke="#1e293b" />
            <XAxis dataKey="date" tick={{ fill: "#94a3b8", fontSize: 11 }} />
            <YAxis tick={{ fill: "#94a3b8", fontSize: 11 }} />
            <Tooltip {...tooltipProps} />
            <Legend />
            <Line type="monotone" dataKey="strain" name="Day strain" stroke="#fb7185" dot={false} strokeWidth={2.2} {...chartAnim} />
            <Line type="monotone" dataKey="recovery" name="Recovery %" stroke="#34d399" dot={false} strokeWidth={2.2} {...chartAnim} />
          </LineChart>
        </ChartFrame>
        <ul className="workout-list">
          {workouts.slice(-8).reverse().map((workout) => (
            <li key={workout.start}>
              <strong>{workout.activity ?? "Workout"}</strong>
              <span>{workout.start}</span>
              <span>{workout.durationMin ?? "?"} min · strain {workout.strain ?? "?"}</span>
            </li>
          ))}
        </ul>
      </section>
      <section className="card">
        <h2>Checklist impact</h2>
        <div className="corr-list">
          {correlations.map((row) => (
            <article key={row.itemId} className="corr-card">
              <h3>{row.name}</h3>
              <p>Recovery delta {row.recoveryDelta === null ? "n/a" : row.recoveryDelta.toFixed(1)}</p>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}

function ChartFrame({ children }: { children: ReactElement }) {
  return (
    <div className="chart-frame">
      <ResponsiveContainer width="100%" height={300}>
        {children}
      </ResponsiveContainer>
    </div>
  );
}
