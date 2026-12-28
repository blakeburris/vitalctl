import { useEffect, useMemo, useRef, useState } from "react";
import {
  Clock,
  Flame,
  Pause,
  Play,
  Plus,
  Power,
  PowerOff,
  RotateCcw,
  Save,
  Snowflake,
  Trash2,
} from "lucide-react";
import {
  api,
  clampLevel,
  formatLevel,
  levelToF,
  type PodSide,
  type PodStatus,
  type SchedulePoint,
  type ScheduleSnapshot,
} from "../api";
import type { ConnectionState } from "../App";
import { thermalMode } from "../thermal";
import { compactIcon, controlIcon } from "../ui/iconProps";
import { useToast } from "../ui/ToastProvider";
import PodActivityDrawer from "./PodActivityDrawer";

const SIDES: PodSide[] = ["left", "right", "solo"];
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function pointsEqual(a: SchedulePoint[], b: SchedulePoint[]): boolean {
  if (a.length !== b.length) return false;
  return a.every(
    (p, i) =>
      p.time === b[i].time &&
      Number(p.level) === Number(b[i].level) &&
      (p.label ?? "") === (b[i].label ?? ""),
  );
}

function isPointValid(point: SchedulePoint): boolean {
  return (
    TIME_RE.test(point.time) &&
    Number.isFinite(point.level) &&
    point.level >= -100 &&
    point.level <= 100
  );
}

export default function MattressView({
  sharedPod,
  connection,
  onPodChange,
}: {
  sharedPod: PodStatus | null;
  connection: ConnectionState;
  onPodChange?: (status: PodStatus | null, liveLevel?: number) => void;
}) {
  const { pushToast } = useToast();
  const [status, setStatus] = useState<PodStatus | null>(sharedPod);
  const [schedule, setSchedule] = useState<ScheduleSnapshot | null>(null);
  const [side, setSide] = useState<PodSide>(sharedPod?.side ?? "solo");
  const [level, setLevel] = useState(sharedPod?.level ?? 0);
  const [profile, setProfile] = useState<"weekday" | "weekend">("weekday");
  const [draft, setDraft] = useState<SchedulePoint[]>([]);
  const [loading, setLoading] = useState(!sharedPod);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmPreset, setConfirmPreset] = useState(false);
  const [pendingProfile, setPendingProfile] = useState<"weekday" | "weekend" | null>(null);
  const [logVersion, setLogVersion] = useState(0);

  const draggingRef = useRef(false);
  const dirtyRef = useRef(false);

  const savedPoints = schedule?.profiles[profile] ?? [];
  const isDirty = Boolean(schedule) && !pointsEqual(draft, savedPoints);
  dirtyRef.current = isDirty;

  // Sync external updates from App's visibility-aware poll without clobbering active drag.
  useEffect(() => {
    if (!sharedPod) return;
    setStatus(sharedPod);
    if (!draggingRef.current && !busy) {
      setSide(sharedPod.side);
      setLevel(sharedPod.level);
    }
    setLoading(false);
  }, [sharedPod, busy]);

  async function refresh(syncDraft = false, targetProfile = profile) {
    const [pod, curve] = await Promise.all([api.podStatus(false), api.schedule()]);
    setStatus(pod);
    setSchedule(curve);
    setSide(pod.side);
    setLevel(pod.level);
    if (syncDraft || !dirtyRef.current) {
      setDraft(curve.profiles[targetProfile]);
    }
    setLoading(false);
    onPodChange?.(pod);
  }

  useEffect(() => {
    let active = true;
    Promise.all([api.podStatus(false), api.schedule()])
      .then(([pod, curve]) => {
        if (!active) return;
        const initialProfile = curve.currentProfile ?? "weekday";
        setStatus(pod);
        setSchedule(curve);
        setSide(pod.side);
        setLevel(pod.level);
        setProfile(initialProfile);
        setDraft(curve.profiles[initialProfile]);
        setLoading(false);
        onPodChange?.(pod);
      })
      .catch((err: Error) => {
        if (!active) return;
        setLoading(false);
        setError(err.message);
      });
    return () => {
      active = false;
    };
  }, []);

  const tempLabel = useMemo(() => formatLevel(level), [level]);
  const tempF = useMemo(() => `${levelToF(level)}°F`, [level]);
  const mode = thermalMode(Boolean(status?.powered), level);
  const offline = connection === "offline";
  const controlsDisabled = busy || offline;

  const invalidCount = useMemo(
    () => draft.filter((point) => !isPointValid(point)).length,
    [draft],
  );

  async function run(
    action: () => Promise<unknown>,
    successMessage?: string,
    syncDraft = false,
    optimistic?: { powered?: boolean; level?: number; side?: PodSide },
  ) {
    const prevStatus = status;
    const prevLevel = level;
    const prevSide = side;
    if (optimistic && status) {
      const nextStatus: PodStatus = {
        ...status,
        powered: optimistic.powered ?? status.powered,
        level: optimistic.level ?? status.level,
        targetLevel: optimistic.level ?? status.targetLevel,
        side: optimistic.side ?? status.side,
      };
      setStatus(nextStatus);
      if (optimistic.level !== undefined) setLevel(optimistic.level);
      if (optimistic.side !== undefined) setSide(optimistic.side);
      onPodChange?.(nextStatus);
    }

    setBusy(true);
    setError(null);
    try {
      await action();
      await refresh(syncDraft);
      setLogVersion((v) => v + 1);
      if (successMessage) pushToast(successMessage, "ok");
    } catch (err) {
      if (optimistic) {
        setStatus(prevStatus);
        setLevel(prevLevel);
        setSide(prevSide);
        onPodChange?.(prevStatus);
      }
      const message = err instanceof Error ? err.message : String(err);
      setError(message);
      pushToast(message, "error");
    } finally {
      setBusy(false);
    }
  }

  function commitSlider(nextLevel: number) {
    draggingRef.current = false;
    const clamped = clampLevel(nextLevel);
    if (status && status.powered && status.level === clamped) return;
    void run(
      () => api.podTemp(clamped, side),
      `Target set to ${formatLevel(clamped)}`,
      false,
      { powered: true, level: clamped },
    );
  }

  function switchProfile(next: "weekday" | "weekend") {
    if (next === profile) return;
    if (isDirty) {
      setPendingProfile(next);
      return;
    }
    setProfile(next);
    if (schedule) setDraft(schedule.profiles[next]);
  }

  function confirmDiscardAndSwitch() {
    if (!pendingProfile) return;
    const next = pendingProfile;
    setPendingProfile(null);
    setProfile(next);
    if (schedule) setDraft(schedule.profiles[next]);
  }

  const combinedError = error ?? status?.error ?? null;
  const activeStageText = schedule?.activePoint
    ? `${formatClock(schedule.activePoint.time)} · ${formatLevel(schedule.activePoint.level)}${
        schedule.activePoint.label ? ` (${schedule.activePoint.label})` : ""
      }`
    : "Daytime standby (starts tonight)";

  return (
    <div className="stack">
      <div className="grid-2">
        <section className="card">
          <div className="card-head">
            <h1>Mattress control</h1>
            <div className="badge-group">
              <span
                className={`state ${
                  status?.powered ? (mode === "cool" ? "cool" : mode === "warm" ? "warm" : "on") : ""
                }`}
              >
                {!status?.powered ? (
                  <PowerOff {...compactIcon} />
                ) : mode === "cool" ? (
                  <Snowflake {...compactIcon} />
                ) : mode === "warm" ? (
                  <Flame {...compactIcon} />
                ) : (
                  <Power {...compactIcon} />
                )}
                {loading ? "Loading…" : status?.powered ? (mode === "cool" ? "Cooling" : mode === "warm" ? "Heating" : "On") : "Off"}
              </span>
            </div>
          </div>

        {combinedError ? (
          <p className="alert-error" role="alert">
            {combinedError}
          </p>
        ) : null}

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
                disabled={controlsDisabled}
                onClick={() =>
                  run(
                    async () => {
                      setSide(option);
                      await api.podSide(option);
                    },
                    `Active side: ${option}`,
                  )
                }
              >
                {option}
              </button>
            ))}
          </div>
        </div>

        <div
          className={`live-metric ${
            !status?.powered ? "is-off" : mode === "cool" ? "is-cool" : mode === "warm" ? "is-warm" : ""
          }`}
          aria-live="polite"
          aria-atomic="true"
        >
          <div className="live-metric-top">
            <p className="temp-kicker">
              {status?.powered ? "Target cover level" : "Standby target (Pod off)"}
            </p>
            {busy ? <span className="muted">Updating…</span> : null}
          </div>
          <div className="temp-level">
            {loading ? "—" : `${tempLabel} · ${tempF}`}
          </div>
          <p>
            {status?.powered
              ? "Active Eight Sleep target level mapped to approximate cover temperature."
              : "Pod is off. Power on or adjust the slider to resume thermal control."}
          </p>
        </div>

        <div className="control-section">
          <p className="field-label" id="temp-slider-label">Adjust temperature</p>
          <div className="slider-wrap">
            <input
              className="slider"
              type="range"
              min={-100}
              max={100}
              value={level}
              aria-labelledby="temp-slider-label"
              aria-valuetext={`${tempLabel}, approximately ${tempF}`}
              disabled={controlsDisabled}
              onPointerDown={() => {
                draggingRef.current = true;
              }}
              onChange={(event) => {
                const next = clampLevel(Number(event.target.value));
                setLevel(next);
                onPodChange?.(status ? { ...status, powered: true, level: next } : null, next);
              }}
              onPointerUp={(event) => commitSlider(Number(event.currentTarget.value))}
              onTouchCancel={(event) => commitSlider(Number(event.currentTarget.value))}
              onKeyUp={(event) => {
                if (
                  ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"].includes(
                    event.key,
                  )
                ) {
                  commitSlider(Number(event.currentTarget.value));
                }
              }}
            />
          </div>
          <div className="slider-scale">
            <span>Cool −100</span>
            <span>Neutral 0</span>
            <span>Warm +100</span>
          </div>
          <div className="step-grid">
            {[-10, -2, 2, 10].map((delta) => {
              const next = clampLevel(level + delta);
              const atLimit = status?.powered && next === level;
              return (
                <button
                  key={delta}
                  type="button"
                  className="btn"
                  disabled={controlsDisabled || atLimit}
                  onClick={() =>
                    run(
                      () => api.podTemp(next, side),
                      `Target set to ${formatLevel(next)}`,
                      false,
                      { powered: true, level: next },
                    )
                  }
                >
                  {delta > 0 ? `+${delta}` : delta}
                </button>
              );
            })}
          </div>
        </div>

        <div className="action-toolbar">
          {status?.powered ? (
            <button
              type="button"
              className="btn"
              disabled={controlsDisabled}
              onClick={() =>
                run(() => api.podOff(side), "Pod powered off", false, { powered: false })
              }
            >
              <PowerOff {...controlIcon} />
              Power off
            </button>
          ) : (
            <button
              type="button"
              className="btn primary"
              disabled={controlsDisabled}
              onClick={() =>
                run(() => api.podOn(side), "Pod powered on", false, { powered: true })
              }
            >
              <Power {...controlIcon} />
              Power on
            </button>
          )}
          <button
            type="button"
            className="btn warm"
            disabled={controlsDisabled}
            onClick={() =>
              run(() => api.podTemp(25, side), "Pre-heating to +25", false, {
                powered: true,
                level: 25,
              })
            }
          >
            <Flame {...controlIcon} />
            Pre-heat (+25)
          </button>
          <button
            type="button"
            className="btn cool"
            disabled={controlsDisabled}
            onClick={() =>
              run(() => api.podTemp(-35, side), "Cooling to -35", false, {
                powered: true,
                level: -35,
              })
            }
          >
            <Snowflake {...controlIcon} />
            Cool dip (−35)
          </button>
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <h2>Overnight curve</h2>
          <button
            type="button"
            className="btn compact"
            disabled={controlsDisabled}
            onClick={() =>
              run(
                () => (schedule?.state.paused ? api.resumeSchedule() : api.pauseSchedule()),
                schedule?.state.paused ? "Schedule resumed" : "Schedule paused",
              )
            }
          >
            {schedule?.state.paused ? <Play {...compactIcon} /> : <Pause {...compactIcon} />}
            {schedule?.state.paused ? "Resume schedule" : "Pause schedule"}
          </button>
        </div>

        <div className={`schedule-banner ${schedule?.state.paused ? "paused" : ""}`}>
          <span className="heading-with-icon">
            <Clock {...compactIcon} />
            {schedule?.state.paused
              ? "Schedule paused — automatic stage changes are suspended."
              : `Tonight (${schedule?.currentProfile ?? "weekday"}): ${activeStageText}`}
          </span>
          {isDirty ? <span className="dirty-pill">Unsaved changes</span> : null}
        </div>

        <div className="control-section">
          <p className="field-label" id="schedule-profile-label">Edit profile</p>
          <div className="segmented" role="tablist" aria-labelledby="schedule-profile-label">
            <button
              type="button"
              role="tab"
              aria-selected={profile === "weekday"}
              className={profile === "weekday" ? "active" : ""}
              disabled={busy}
              onClick={() => switchProfile("weekday")}
            >
              Weekday
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={profile === "weekend"}
              className={profile === "weekend" ? "active" : ""}
              disabled={busy}
              onClick={() => switchProfile("weekend")}
            >
              Weekend
            </button>
          </div>
        </div>

        {pendingProfile ? (
          <div className="confirm-bar" role="alert">
            <span>Discard unsaved {profile} edits and switch to {pendingProfile}?</span>
            <div className="confirm-actions">
              <button type="button" className="btn compact" onClick={() => setPendingProfile(null)}>
                Keep editing
              </button>
              <button type="button" className="btn warm compact" onClick={confirmDiscardAndSwitch}>
                Discard
              </button>
            </div>
          </div>
        ) : null}

        <CurveChart points={draft} />

        {invalidCount > 0 ? (
          <p className="alert-error" role="alert">
            Fix {invalidCount} invalid stage {invalidCount === 1 ? "entry" : "entries"} (valid HH:MM time and level between −100 and +100) before saving.
          </p>
        ) : null}

        <div className="curve-editor">
          {draft.length === 0 ? (
            <div className="empty-state">
              <p>No stages in this profile. Add a stage or load the Winter Warm-Up preset.</p>
            </div>
          ) : null}
          {draft.map((point, index) => {
            const valid = isPointValid(point);
            return (
              <div className={`curve-row ${valid ? "" : "invalid"}`} key={point.id ?? `draft-${index}`}>
                <input
                  type="time"
                  value={point.time}
                  aria-label={`Stage ${index + 1} time`}
                  disabled={busy}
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
                  value={Number.isFinite(point.level) ? point.level : ""}
                  aria-label={`Stage ${index + 1} level`}
                  disabled={busy}
                  onChange={(event) => {
                    const raw = event.target.value;
                    const parsed = raw === "" ? Number.NaN : Number(raw);
                    const next = [...draft];
                    next[index] = { ...point, level: parsed };
                    setDraft(next);
                  }}
                />
                <input
                  className="stage-label"
                  type="text"
                  value={point.label ?? ""}
                  placeholder="Stage label"
                  aria-label={`Stage ${index + 1} label`}
                  disabled={busy}
                  onChange={(event) => {
                    const next = [...draft];
                    next[index] = { ...point, label: event.target.value };
                    setDraft(next);
                  }}
                />
                <button
                  type="button"
                  className="btn ghost compact remove-stage"
                  disabled={busy}
                  onClick={() => setDraft(draft.filter((_, i) => i !== index))}
                >
                  <Trash2 {...compactIcon} />
                  Remove
                </button>
              </div>
            );
          })}
        </div>

        <div className="action-row curve-actions">
          <div className="curve-actions-group">
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => setDraft([...draft, { time: "22:00", level: 0, label: "New stage" }])}
            >
              <Plus {...controlIcon} />
              Add stage
            </button>
            <button
              type="button"
              className="btn ghost"
              disabled={controlsDisabled}
              onClick={() => setConfirmPreset((value) => !value)}
            >
              <RotateCcw {...compactIcon} />
              Winter Warm-Up preset
            </button>
          </div>
          <button
            type="button"
            className="btn primary"
            disabled={controlsDisabled || invalidCount > 0 || !isDirty}
            onClick={() =>
              run(
                () => api.saveProfile(profile, draft),
                `Saved ${profile} curve`,
                true,
              )
            }
          >
            <Save {...controlIcon} />
            {busy ? "Saving…" : "Save curve"}
          </button>
        </div>

        {confirmPreset ? (
          <div className="confirm-bar" role="alert">
            <span>Overwrite both Weekday and Weekend schedules with the default Winter Warm-Up preset?</span>
            <div className="confirm-actions">
              <button type="button" className="btn compact" onClick={() => setConfirmPreset(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn warm compact"
                disabled={controlsDisabled}
                onClick={() => {
                  setConfirmPreset(false);
                  void run(() => api.warmup(), "Winter Warm-Up preset loaded", true);
                }}
              >
                Reset schedules
              </button>
            </div>
          </div>
        ) : null}
      </section>
      </div>

      <PodActivityDrawer refreshKey={logVersion} />
    </div>
  );
}

function curvePointColor(level: number): string {
  if (level <= -8) return "var(--cool-2)";
  if (level >= 8) return "var(--heat)";
  return "var(--violet)";
}

function formatClock(time: string): string {
  if (!TIME_RE.test(time)) return "Invalid";
  const [hours, minutes] = time.split(":").map(Number);
  const suffix = hours >= 12 ? "PM" : "AM";
  const hour12 = hours % 12 || 12;
  return `${hour12}:${String(minutes).padStart(2, "0")} ${suffix}`;
}

function CurveChart({ points }: { points: SchedulePoint[] }) {
  const width = 560;
  const height = 220;
  const [selected, setSelected] = useState<number | null>(null);

  const validPoints = points.filter(isPointValid);
  const overnightMinutes = (time: string) => {
    const [h, m] = time.split(":").map(Number);
    const minutes = h * 60 + m;
    return minutes < 12 * 60 ? minutes + 24 * 60 : minutes;
  };
  const sorted = [...validPoints].sort((a, b) => overnightMinutes(a.time) - overnightMinutes(b.time));
  const windowStart = 18 * 60;
  const windowEnd = 36 * 60;
  const plot = { left: 48, right: width - 20, top: 24, bottom: height - 32 };
  const coords = sorted.map((point) => {
    const minutes = Math.max(windowStart, Math.min(windowEnd, overnightMinutes(point.time)));
    const x = plot.left + ((minutes - windowStart) / (windowEnd - windowStart)) * (plot.right - plot.left);
    const y = plot.top + ((100 - clampLevel(point.level)) / 200) * (plot.bottom - plot.top);
    return { x, y, point };
  });

  // Draw a step function to accurately reflect 15-minute discrete stage holds.
  let stepLine = "";
  if (coords.length > 0) {
    stepLine = `M${coords[0].x},${coords[0].y}`;
    for (let i = 1; i < coords.length; i += 1) {
      stepLine += ` H${coords[i].x} V${coords[i].y}`;
    }
    stepLine += ` H${plot.right}`;
  }
  const zeroY = (plot.top + plot.bottom) / 2;
  const area = coords.length
    ? `${stepLine} L${plot.right},${zeroY} L${coords[0].x},${zeroY} Z`
    : "";
  const activeCoord = selected !== null ? coords[selected] ?? null : coords[0] ?? null;

  if (coords.length === 0) {
    return (
      <div className="empty-state curve-chart-wrap">
        <p>Add a valid stage (HH:MM and level −100 to +100) to preview the overnight curve.</p>
      </div>
    );
  }

  return (
    <div className="curve-chart-wrap">
      <svg
        className="curve-chart"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="Overnight temperature step curve from 6 PM to noon"
      >
        <defs>
          <linearGradient id="curve-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--heat)" stopOpacity="0.24" />
            <stop offset="50%" stopColor="var(--violet)" stopOpacity="0.1" />
            <stop offset="100%" stopColor="var(--cool-2)" stopOpacity="0.1" />
          </linearGradient>
          <linearGradient id="curve-stroke" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--heat)" />
            <stop offset="50%" stopColor="var(--violet)" />
            <stop offset="100%" stopColor="var(--cool-2)" />
          </linearGradient>
        </defs>
        {[100, 0, -100].map((lvl) => {
          const y = plot.top + ((100 - lvl) / 200) * (plot.bottom - plot.top);
          return (
            <g key={lvl}>
              <line
                x1={plot.left}
                y1={y}
                x2={plot.right}
                y2={y}
                stroke={lvl === 0 ? "var(--chart-axis)" : "var(--chart-grid)"}
              />
              <text x={8} y={y + 4} fill="var(--muted)" fontSize="13">
                {lvl > 0 ? `+${lvl}` : lvl}
              </text>
            </g>
          );
        })}
        <line x1={plot.left} y1={zeroY} x2={plot.right} y2={zeroY} stroke="var(--chart-axis)" strokeDasharray="4 5" />
        {area ? <path d={area} fill="url(#curve-fill)" /> : null}
        {stepLine ? <path d={stepLine} fill="none" stroke="url(#curve-stroke)" strokeWidth="3" strokeLinejoin="round" /> : null}
        {coords.map((c, index) => {
          const isSelected = activeCoord === c;
          const prev = index > 0 ? coords[index - 1] : null;
          const crowded = prev !== null && Math.abs(c.x - prev.x) < 74;
          const labelY =
            c.point.level < 0
              ? Math.min(height - 10, c.y + (crowded ? 34 : 22))
              : Math.max(16, c.y - (crowded ? 28 : 14));
          return (
            <g
              key={`${c.point.time}-${c.point.level}-${index}`}
              tabIndex={0}
              role="button"
              aria-label={`${formatClock(c.point.time)}: ${formatLevel(c.point.level)} ${c.point.label ?? ""}`}
              style={{ cursor: "pointer" }}
              onMouseEnter={() => setSelected(index)}
              onFocus={() => setSelected(index)}
              onClick={() => setSelected(index)}
            >
              <circle cx={c.x} cy={c.y} r={18} fill="transparent" />
              <circle
                cx={c.x}
                cy={c.y}
                r={isSelected ? 8 : 6}
                fill="var(--surface)"
                stroke={curvePointColor(c.point.level)}
                strokeWidth="2.5"
              />
              <text x={c.x} y={labelY} textAnchor="middle" fill="var(--text)" fontSize="13">
                {formatClock(c.point.time)}
              </text>
            </g>
          );
        })}
      </svg>
      {activeCoord ? (
        <div className="curve-chart-detail" aria-live="polite">
          <span>
            <strong>{formatClock(activeCoord.point.time)}</strong>
            {activeCoord.point.label ? ` · ${activeCoord.point.label}` : ""}
          </span>
          <span>
            {formatLevel(activeCoord.point.level)} ({levelToF(activeCoord.point.level)}°F)
          </span>
        </div>
      ) : null}
    </div>
  );
}
