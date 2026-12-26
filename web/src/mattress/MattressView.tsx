import { useEffect, useMemo, useState } from "react";
import { api, levelToF, type PodSide, type PodStatus, type SchedulePoint, type ScheduleSnapshot } from "../api";

const SIDES: PodSide[] = ["left", "right", "solo"];

export default function MattressView() {
  const [status, setStatus] = useState<PodStatus | null>(null);
  const [schedule, setSchedule] = useState<ScheduleSnapshot | null>(null);
  const [side, setSide] = useState<PodSide>("solo");
  const [level, setLevel] = useState(0);
  const [profile, setProfile] = useState<"weekday" | "weekend">("weekday");
  const [draft, setDraft] = useState<SchedulePoint[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function refresh() {
    const [pod, curve] = await Promise.all([api.podStatus(), api.schedule()]);
    setStatus(pod);
    setSchedule(curve);
    setSide(pod.side);
    setLevel(pod.level);
    setDraft(curve.profiles[profile]);
  }

  useEffect(() => {
    refresh().catch((err: Error) => setError(err.message));
  }, []);

  useEffect(() => {
    if (schedule) setDraft(schedule.profiles[profile]);
  }, [profile, schedule]);

  const tempLabel = useMemo(() => `${level > 0 ? "+" : ""}${level} · ${levelToF(level)}°F`, [level]);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid-2">
      <section className="card">
        <div className="card-head">
          <h1>Mattress Control</h1>
          <span className={status?.powered ? "state on" : "state"}>{status?.powered ? "On" : "Off"}</span>
        </div>
        {error ? <p className="error">{error}</p> : null}
        {status?.error ? <p className="error">{status.error}</p> : null}

        <div className="side-row">
          {SIDES.map((option) => (
            <button
              key={option}
              className={side === option ? "chip active" : "chip"}
              onClick={() => run(async () => { setSide(option); await api.podSide(option); })}
            >
              {option}
            </button>
          ))}
        </div>

        <div className="temp-readout">
          <div className="temp-level">{tempLabel}</div>
          <p>Eight Sleep level, mapped to approximate cover temperature.</p>
        </div>

        <input
          className="slider"
          type="range"
          min={-100}
          max={100}
          value={level}
          onChange={(event) => setLevel(Number(event.target.value))}
          onMouseUp={() => run(() => api.podTemp(level, side))}
          onTouchEnd={() => run(() => api.podTemp(level, side))}
        />

        <div className="step-row">
          {[-10, -2, 2, 10].map((delta) => (
            <button key={delta} className="btn" disabled={busy} onClick={() => run(() => api.podTemp(level + delta, side))}>
              {delta > 0 ? `+${delta}` : delta}
            </button>
          ))}
        </div>

        <div className="action-row">
          <button className="btn primary" disabled={busy} onClick={() => run(() => api.podOn(side))}>Power On</button>
          <button className="btn" disabled={busy} onClick={() => run(() => api.podOff(side))}>Power Off</button>
          <button className="btn warm" disabled={busy} onClick={() => run(() => api.warmup())}>Winter Warm-Up</button>
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <h2>Overnight curve</h2>
          <button
            className="btn"
            onClick={() => run(() => (schedule?.state.paused ? api.resumeSchedule() : api.pauseSchedule()))}
          >
            {schedule?.state.paused ? "Resume schedule" : "Pause schedule"}
          </button>
        </div>
        <div className="side-row">
          <button className={profile === "weekday" ? "chip active" : "chip"} onClick={() => setProfile("weekday")}>Weekday</button>
          <button className={profile === "weekend" ? "chip active" : "chip"} onClick={() => setProfile("weekend")}>Weekend</button>
        </div>
        <CurveChart points={draft} />
        <div className="curve-editor">
          {draft.map((point, index) => (
            <div className="curve-row" key={`${point.time}-${index}`}>
              <input
                type="time"
                value={point.time}
                onChange={(event) => {
                  const next = [...draft];
                  next[index] = { ...point, time: event.target.value };
                  setDraft(next);
                }}
              />
              <input
                type="number"
                min={-100}
                max={100}
                value={point.level}
                onChange={(event) => {
                  const next = [...draft];
                  next[index] = { ...point, level: Number(event.target.value) };
                  setDraft(next);
                }}
              />
              <input
                type="text"
                value={point.label ?? ""}
                placeholder="Label"
                onChange={(event) => {
                  const next = [...draft];
                  next[index] = { ...point, label: event.target.value };
                  setDraft(next);
                }}
              />
              <button className="btn ghost" onClick={() => setDraft(draft.filter((_, i) => i !== index))}>Remove</button>
            </div>
          ))}
        </div>
        <div className="action-row">
          <button className="btn" onClick={() => setDraft([...draft, { time: "22:00", level: 0, label: "Stage" }])}>Add stage</button>
          <button className="btn primary" disabled={busy} onClick={() => run(() => api.saveProfile(profile, draft))}>Save curve</button>
        </div>
      </section>
    </div>
  );
}

function CurveChart({ points }: { points: SchedulePoint[] }) {
  const width = 560;
  const height = 180;
  const overnightMinutes = (time: string) => {
    const [h, m] = time.split(":").map(Number);
    const minutes = h * 60 + m;
    return minutes < 12 * 60 ? minutes + 24 * 60 : minutes;
  };
  const sorted = [...points].sort((a, b) => overnightMinutes(a.time) - overnightMinutes(b.time));
  const windowStart = 18 * 60;
  const windowEnd = 36 * 60;
  const coords = sorted.map((point) => {
    const minutes = overnightMinutes(point.time);
    const x = 24 + ((minutes - windowStart) / (windowEnd - windowStart)) * (width - 48);
    const y = 20 + ((100 - point.level) / 200) * (height - 40);
    return { x, y, point };
  });
  const path = coords.map((c, i) => `${i === 0 ? "M" : "L"}${c.x},${c.y}`).join(" ");
  return (
    <svg className="curve-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Overnight temperature curve">
      <line x1="24" y1={height / 2} x2={width - 24} y2={height / 2} stroke="#2a3140" />
      {path ? <path d={path} fill="none" stroke="#d7a15a" strokeWidth="3" /> : null}
      {coords.map((c) => (
        <g key={`${c.point.time}-${c.point.level}`}>
          <circle cx={c.x} cy={c.y} r="5" fill="#7ec8c3" />
          <text x={c.x} y={c.y - 10} textAnchor="middle" fill="#c9d0dc" fontSize="11">{c.point.time}</text>
        </g>
      ))}
    </svg>
  );
}
