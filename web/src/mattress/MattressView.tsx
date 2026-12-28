import { useEffect, useMemo, useState } from "react";
import { Flame, Pause, Play, Plus, Power, PowerOff, Save, Trash2, Zap } from "lucide-react";
import { api, levelToF, type PodSide, type PodStatus, type SchedulePoint, type ScheduleSnapshot } from "../api";
import { compactIcon, controlIcon } from "../ui/iconProps";

const SIDES: PodSide[] = ["left", "right", "solo"];

export default function MattressView({
  onPodChange,
}: {
  onPodChange?: (status: PodStatus | null, liveLevel?: number) => void;
}) {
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
    onPodChange?.(pod);
  }

  useEffect(() => {
    refresh().catch((err: Error) => setError(err.message));
  }, []);

  useEffect(() => {
    if (schedule) setDraft(schedule.profiles[profile]);
  }, [profile, schedule]);

  const tempLabel = useMemo(() => `${level > 0 ? "+" : ""}${level}`, [level]);
  const tempF = useMemo(() => `${levelToF(level)}°F`, [level]);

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
          <span className={status?.powered ? "state on" : "state"}>
            <Zap {...compactIcon} />
            {status?.powered ? "On" : "Off"}
          </span>
        </div>
        {error ? <p className="alert-error" role="alert">{error}</p> : null}
        {status?.error ? <p className="alert-error" role="alert">{status.error}</p> : null}

        <div className="control-section">
          <p className="field-label" id="pod-side-label">Pod side</p>
          <div className="segmented" role="tablist" aria-labelledby="pod-side-label">
            {SIDES.map((option) => (
              <button
                key={option}
                type="button"
                role="tab"
                aria-selected={side === option}
                className={side === option ? "active" : ""}
                disabled={busy}
                onClick={() => run(async () => { setSide(option); await api.podSide(option); })}
              >
                {option}
              </button>
            ))}
          </div>
        </div>

        <div className="live-metric" aria-live="polite" aria-atomic="true">
          <p className="temp-kicker">Cover level</p>
          <div className="temp-level">{tempLabel} · {tempF}</div>
          <p>Eight Sleep level, mapped to approximate cover temperature.</p>
        </div>

        <div className="control-section">
          <p className="field-label" id="temp-slider-label">Adjust temperature</p>
          <input
            className="slider"
            type="range"
            min={-100}
            max={100}
            value={level}
            aria-labelledby="temp-slider-label"
            disabled={busy}
            onChange={(event) => {
              const next = Number(event.target.value);
              setLevel(next);
              onPodChange?.(status, next);
            }}
            onMouseUp={() => run(() => api.podTemp(level, side))}
            onTouchEnd={() => run(() => api.podTemp(level, side))}
          />
          <div className="slider-scale">
            <span>Cool −100</span>
            <span>Neutral 0</span>
            <span>Warm +100</span>
          </div>
          <div className="step-grid">
            {[-10, -2, 2, 10].map((delta) => (
              <button
                key={delta}
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => run(() => api.podTemp(level + delta, side))}
              >
                {delta > 0 ? `+${delta}` : delta}
              </button>
            ))}
          </div>
        </div>

        <div className="action-toolbar">
          <button type="button" className="btn primary" disabled={busy} onClick={() => run(() => api.podOn(side))}>
            <Power {...controlIcon} />
            Power On
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => run(() => api.podOff(side))}>
            <PowerOff {...controlIcon} />
            Power Off
          </button>
          <button type="button" className="btn warm" disabled={busy} onClick={() => run(() => api.warmup())}>
            <Flame {...controlIcon} />
            Winter Warm-Up
          </button>
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <h2>Overnight curve</h2>
          <button
            type="button"
            className="btn compact"
            onClick={() => run(() => (schedule?.state.paused ? api.resumeSchedule() : api.pauseSchedule()))}
          >
            {schedule?.state.paused ? <Play {...compactIcon} /> : <Pause {...compactIcon} />}
            {schedule?.state.paused ? "Resume schedule" : "Pause schedule"}
          </button>
        </div>
        <div className="control-section">
          <p className="field-label" id="schedule-profile-label">Profile</p>
          <div className="segmented" role="tablist" aria-labelledby="schedule-profile-label">
            <button type="button" role="tab" aria-selected={profile === "weekday"} className={profile === "weekday" ? "active" : ""} onClick={() => setProfile("weekday")}>Weekday</button>
            <button type="button" role="tab" aria-selected={profile === "weekend"} className={profile === "weekend" ? "active" : ""} onClick={() => setProfile("weekend")}>Weekend</button>
          </div>
        </div>
        <CurveChart points={draft} />
        <div className="curve-editor">
          {draft.map((point, index) => (
            <div className="curve-row" key={`${point.time}-${index}`}>
              <input
                type="time"
                value={point.time}
                aria-label={`Stage ${index + 1} time`}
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
                aria-label={`Stage ${index + 1} level`}
                onChange={(event) => {
                  const next = [...draft];
                  next[index] = { ...point, level: Number(event.target.value) };
                  setDraft(next);
                }}
              />
              <input
                className="stage-label"
                type="text"
                value={point.label ?? ""}
                placeholder="Label"
                aria-label={`Stage ${index + 1} label`}
                onChange={(event) => {
                  const next = [...draft];
                  next[index] = { ...point, label: event.target.value };
                  setDraft(next);
                }}
              />
              <button type="button" className="btn ghost compact remove-stage" onClick={() => setDraft(draft.filter((_, i) => i !== index))}>
                <Trash2 {...compactIcon} />
                Remove
              </button>
            </div>
          ))}
        </div>
        <div className="action-row curve-actions">
          <button type="button" className="btn" onClick={() => setDraft([...draft, { time: "22:00", level: 0, label: "Stage" }])}>
            <Plus {...controlIcon} />
            Add stage
          </button>
          <button type="button" className="btn primary" disabled={busy} onClick={() => run(() => api.saveProfile(profile, draft))}>
            <Save {...controlIcon} />
            Save curve
          </button>
        </div>
      </section>
    </div>
  );
}

function curvePointColor(level: number): string {
  if (level <= -8) return "#22d3ee";
  if (level >= 8) return "#fb7185";
  return "#818cf8";
}

function formatClock(time: string): string {
  const [hours, minutes] = time.split(":").map(Number);
  const suffix = hours >= 12 ? "PM" : "AM";
  const hour12 = hours % 12 || 12;
  return `${hour12}:${String(minutes).padStart(2, "0")} ${suffix}`;
}

function CurveChart({ points }: { points: SchedulePoint[] }) {
  const width = 560;
  const height = 210;
  const [active, setActive] = useState<number | null>(null);
  const overnightMinutes = (time: string) => {
    const [h, m] = time.split(":").map(Number);
    const minutes = h * 60 + m;
    return minutes < 12 * 60 ? minutes + 24 * 60 : minutes;
  };
  const sorted = [...points].sort((a, b) => overnightMinutes(a.time) - overnightMinutes(b.time));
  const windowStart = 18 * 60;
  const windowEnd = 36 * 60;
  const plot = { left: 42, right: width - 18, top: 22, bottom: height - 28 };
  const coords = sorted.map((point) => {
    const minutes = overnightMinutes(point.time);
    const x = plot.left + ((minutes - windowStart) / (windowEnd - windowStart)) * (plot.right - plot.left);
    const y = plot.top + ((100 - point.level) / 200) * (plot.bottom - plot.top);
    return { x, y, point };
  });
  const line = coords.map((c, i) => `${i === 0 ? "M" : "L"}${c.x},${c.y}`).join(" ");
  const area = coords.length
    ? `${line} L${coords[coords.length - 1].x},${(plot.top + plot.bottom) / 2} L${coords[0].x},${(plot.top + plot.bottom) / 2} Z`
    : "";
  const zeroY = (plot.top + plot.bottom) / 2;
  const hover = active !== null ? coords[active] : null;

  return (
    <svg
      className="curve-chart"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label="Overnight temperature curve"
      onMouseLeave={() => setActive(null)}
    >
      <defs>
        <linearGradient id="curve-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#fb7185" stopOpacity="0.28" />
          <stop offset="50%" stopColor="#818cf8" stopOpacity="0.12" />
          <stop offset="100%" stopColor="#22d3ee" stopOpacity="0.08" />
        </linearGradient>
        <linearGradient id="curve-stroke" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#fb7185" />
          <stop offset="50%" stopColor="#818cf8" />
          <stop offset="100%" stopColor="#22d3ee" />
        </linearGradient>
      </defs>
      {[100, 0, -100].map((level) => {
        const y = plot.top + ((100 - level) / 200) * (plot.bottom - plot.top);
        return (
          <g key={level}>
            <line x1={plot.left} y1={y} x2={plot.right} y2={y} stroke={level === 0 ? "#334155" : "#1e293b"} />
            <text x={8} y={y + 4} fill="#94a3b8" fontSize="11">{level > 0 ? `+${level}` : level}</text>
          </g>
        );
      })}
      <line x1={plot.left} y1={zeroY} x2={plot.right} y2={zeroY} stroke="#475569" strokeDasharray="4 5" />
      {area ? <path d={area} fill="url(#curve-fill)" /> : null}
      {line ? <path d={line} fill="none" stroke="url(#curve-stroke)" strokeWidth="3.2" strokeLinejoin="round" /> : null}
      {coords.map((c, index) => (
        <g
          key={`${c.point.time}-${c.point.level}-${index}`}
          onMouseEnter={() => setActive(index)}
        >
          <circle cx={c.x} cy={c.y} r={active === index ? 8 : 5.5} fill="#0d1117" stroke={curvePointColor(c.point.level)} strokeWidth="2.4" />
          <text
            x={c.x}
            y={c.point.level < 0 ? Math.min(height - 10, c.y + 20) : Math.max(14, c.y - 14)}
            textAnchor="middle"
            fill="#e2e8f0"
            fontSize="11"
          >
            {formatClock(c.point.time)}
          </text>
        </g>
      ))}
      {hover ? (
        <g>
          <rect x={Math.min(width - 132, Math.max(8, hover.x - 58))} y={Math.max(8, hover.y - 46)} width="116" height="28" rx="8" fill="#131922" stroke="rgba(255,255,255,0.14)" />
          <text x={Math.min(width - 74, Math.max(66, hover.x))} y={Math.max(26, hover.y - 27)} textAnchor="middle" fill="#f8fafc" fontSize="11">
            {formatClock(hover.point.time)} · {hover.point.level > 0 ? `+${hover.point.level}` : hover.point.level}
          </text>
        </g>
      ) : null}
    </svg>
  );
}
