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
        <h1>Biometrics and WHOOP history</h1>
        {error ? <p className="error">{error}</p> : null}
        <p className="muted">Local archive from imported WHOOP CSV exports. Demo mode uses synthetic nights only.</p>
      </section>
      <section className="card chart-card">
        <h2>HRV and resting heart rate</h2>
        <ChartFrame>
          <LineChart data={trends}>
            <CartesianGrid stroke="#2a3140" />
            <XAxis dataKey="date" tick={{ fill: "#9aa3b2", fontSize: 11 }} />
            <YAxis tick={{ fill: "#9aa3b2", fontSize: 11 }} />
            <Tooltip />
            <Legend />
            <Line type="monotone" dataKey="hrv" name="HRV ms" stroke="#7ec8c3" dot={false} />
            <Line type="monotone" dataKey="rhr" name="RHR bpm" stroke="#d7a15a" dot={false} />
          </LineChart>
        </ChartFrame>
      </section>
      <section className="card chart-card">
        <h2>Sleep duration and stages</h2>
        <ChartFrame>
          <BarChart data={sleepStages}>
            <CartesianGrid stroke="#2a3140" />
            <XAxis dataKey="date" tick={{ fill: "#9aa3b2", fontSize: 11 }} />
            <YAxis tick={{ fill: "#9aa3b2", fontSize: 11 }} />
            <Tooltip />
            <Legend />
            <Bar dataKey="deep" stackId="sleep" fill="#6d8bff" name="Deep" />
            <Bar dataKey="rem" stackId="sleep" fill="#7ec8c3" name="REM" />
            <Bar dataKey="light" stackId="sleep" fill="#d7a15a" name="Light" />
            <Bar dataKey="awake" stackId="sleep" fill="#8b5e5e" name="Awake" />
          </BarChart>
        </ChartFrame>
      </section>
      <section className="card chart-card">
        <h2>Workouts and strain</h2>
        <ChartFrame>
          <LineChart data={trends}>
            <CartesianGrid stroke="#2a3140" />
            <XAxis dataKey="date" tick={{ fill: "#9aa3b2", fontSize: 11 }} />
            <YAxis tick={{ fill: "#9aa3b2", fontSize: 11 }} />
            <Tooltip />
            <Line type="monotone" dataKey="strain" name="Day strain" stroke="#f0c27a" dot={false} />
            <Line type="monotone" dataKey="recovery" name="Recovery %" stroke="#9ad29a" dot={false} />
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
      <ResponsiveContainer width="100%" height={280}>
        {children}
      </ResponsiveContainer>
    </div>
  );
}
