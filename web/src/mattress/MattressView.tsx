import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Clock,
  Flame,
  Pause,
  Plane,
  Play,
  Plus,
  Power,
  PowerOff,
  Save,
  Snowflake,
  Sparkles,
  Trash2,
} from "lucide-react";
import {
  api,
  clampLevel,
  formatLevel,
  levelToF,
  type PodAlert,
  type PodSide,
  type PodStatus,
  type SchedulePoint,
  type ScheduleSnapshot,
} from "../api";
import type { ConnectionState } from "../App";
import { thermalMode } from "../thermal";
import { compactIcon, controlIcon } from "../ui/iconProps";
import { useToast } from "../ui/ToastProvider";
import { CURVE_PRESETS, type CurvePreset } from "./curvePresets";
import BedtimeChecklistBridge from "./BedtimeChecklistBridge";
import AutopilotCard from "./AutopilotCard";
import OvernightCurveChart, { formatClock } from "./OvernightCurveChart";
import PodActivityDrawer from "./PodActivityDrawer";
import ThermalRail from "./ThermalRail";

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
  const [scheduleZone, setScheduleZone] = useState<PodSide>("solo");
  const [level, setLevel] = useState(sharedPod?.level ?? 0);
  const [profile, setProfile] = useState<"weekday" | "weekend">("weekday");
  const [draft, setDraft] = useState<SchedulePoint[]>([]);
  const [loading, setLoading] = useState(!sharedPod);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewPreset, setPreviewPreset] = useState<CurvePreset | null>(null);
  const [pendingProfile, setPendingProfile] = useState<"weekday" | "weekend" | null>(null);
  const [logVersion, setLogVersion] = useState(0);
  const [alerts, setAlerts] = useState<PodAlert[]>([]);
  const [awayInput, setAwayInput] = useState("");

  const draggingRef = useRef(false);
  const dirtyRef = useRef(false);

  const scheduleMode = schedule?.mode ?? schedule?.state.mode ?? "solo";
  const effectiveZone: PodSide =
    scheduleMode === "solo" ? "solo" : scheduleZone === "right" ? "right" : "left";
  const activeZoneState = schedule?.zones?.[effectiveZone] ?? schedule?.zone ?? null;
  const zoneProfiles =
    schedule?.allProfiles?.[effectiveZone] ?? schedule?.profiles ?? { weekday: [], weekend: [] };
  const savedPoints = zoneProfiles[profile] ?? [];
  const isDirty = Boolean(schedule) && !pointsEqual(draft, savedPoints);
  dirtyRef.current = isDirty;

  useEffect(() => {
    if (!sharedPod) return;
    setStatus(sharedPod);
    if (!draggingRef.current && !busy) {
      setSide(sharedPod.side);
      setLevel(sharedPod.level);
    }
    setLoading(false);
  }, [sharedPod, busy]);

  async function refresh(
    syncDraft = false,
    targetProfile = profile,
    targetZone: PodSide = effectiveZone,
  ) {
    const [pod, curve, activeAlerts] = await Promise.all([
      api.podStatus(false),
      api.schedule(targetZone),
      api.alerts(true).catch(() => [] as PodAlert[]),
    ]);
    const resolvedMode = curve.mode ?? curve.state.mode ?? "solo";
    const nextZone: PodSide =
      resolvedMode === "solo"
        ? "solo"
        : targetZone === "right"
          ? "right"
          : "left";
    setStatus(pod);
    setSchedule(curve);
    setScheduleZone(nextZone);
    setAlerts(activeAlerts);
    setSide(pod.side);
    setLevel(pod.level);
    if (syncDraft || !dirtyRef.current) {
      const nextPoints =
        curve.allProfiles?.[nextZone]?.[targetProfile] ?? curve.profiles[targetProfile];
      setDraft(nextPoints);
    }
    setLoading(false);
    onPodChange?.(pod);
  }

  useEffect(() => {
    let active = true;
    Promise.all([
      api.podStatus(false),
      api.schedule(),
      api.alerts(true).catch(() => [] as PodAlert[]),
    ])
      .then(([pod, curve, activeAlerts]) => {
        if (!active) return;
        const initialProfile = curve.currentProfile ?? "weekday";
        const initialMode = curve.mode ?? curve.state.mode ?? "solo";
        const initialZone: PodSide =
          initialMode === "solo" ? "solo" : curve.side === "right" ? "right" : "left";
        setStatus(pod);
        setSchedule(curve);
        setScheduleZone(initialZone);
        setAlerts(activeAlerts);
        setSide(pod.side);
        setLevel(pod.level);
        setProfile(initialProfile);
        setDraft(curve.allProfiles?.[initialZone]?.[initialProfile] ?? curve.profiles[initialProfile]);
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

  function commitRail(nextLevel: number) {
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
    setPreviewPreset(null);
    if (isDirty) {
      setPendingProfile(next);
      return;
    }
    setProfile(next);
    if (schedule) {
      setDraft(schedule.allProfiles?.[effectiveZone]?.[next] ?? schedule.profiles[next]);
    }
  }

  function confirmDiscardAndSwitch() {
    if (!pendingProfile) return;
    const next = pendingProfile;
    setPendingProfile(null);
    setProfile(next);
    if (schedule) {
      setDraft(schedule.allProfiles?.[effectiveZone]?.[next] ?? schedule.profiles[next]);
    }
  }

  function selectScheduleZone(nextZone: PodSide) {
    if (nextZone === effectiveZone) return;
    setPreviewPreset(null);
    setScheduleZone(nextZone);
    if (schedule?.allProfiles?.[nextZone]) {
      setDraft(schedule.allProfiles[nextZone][profile]);
    }
  }

  function zoneChipSummary(option: PodSide): string {
    const info = status?.sides?.[option];
    if (!info) {
      if (option === side && status) {
        return status.powered ? formatLevel(status.level) : "Off";
      }
      return "—";
    }
    return info.powered ? formatLevel(info.level) : "Off";
  }

  function zoneChipTone(option: PodSide): string {
    const info = status?.sides?.[option];
    const isOn = info ? info.powered : option === side && Boolean(status?.powered);
    const lvl = info ? info.level : level;
    if (!isOn) return "off";
    if (lvl <= -8) return "cool";
    if (lvl >= 8) return "warm";
    return "neutral";
  }

  const combinedError = error ?? status?.error ?? null;
  const zonePaused = activeZoneState ? activeZoneState.paused : Boolean(schedule?.state.paused);
  const zoneEnabled = activeZoneState ? activeZoneState.enabled : Boolean(schedule?.state.enabled ?? true);
  const awayUntilIso = activeZoneState ? activeZoneState.awayUntil : (schedule?.state.awayUntil ?? null);
  const awayActive = Boolean(awayUntilIso && Date.parse(awayUntilIso) > Date.now());
  const awayUntilLabel = awayUntilIso
    ? new Date(awayUntilIso).toLocaleString(undefined, {
        weekday: "short",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      })
    : null;

  function presetAwayIso(daysAhead: number, hour = 12): string {
    const d = new Date();
    d.setDate(d.getDate() + daysAhead);
    d.setHours(hour, 0, 0, 0);
    return d.toISOString();
  }

  const zonePreview = schedule?.zonePreviews?.[effectiveZone];
  const zoneActivePoint = zonePreview ? zonePreview.activePoint : schedule?.activePoint;
  const zoneNextPoint = zonePreview ? zonePreview.nextPoint : schedule?.nextPoint;

  const activeStageText = zoneActivePoint
    ? `${formatClock(zoneActivePoint.time)} · ${formatLevel(zoneActivePoint.level)}${
        zoneActivePoint.label ? ` (${zoneActivePoint.label})` : ""
      }`
    : zoneNextPoint
      ? `Daytime standby · Next ${formatClock(zoneNextPoint.time)} (${formatLevel(zoneNextPoint.level)})`
      : "Daytime standby (starts tonight)";

  return (
    <div className="stack">
      {alerts.length > 0 ? (
        <section className="alert-stack" role="alert" aria-label="Active Pod alerts">
          {alerts.map((alert) => (
            <div key={alert.id} className="pod-alert-card">
              <div className="pod-alert-body">
                <span className="heading-with-icon">
                  <AlertTriangle {...compactIcon} />
                  <strong>{alert.title}</strong>
                </span>
                <p className="muted">{alert.detail}</p>
              </div>
              <button
                type="button"
                className="btn compact"
                disabled={busy}
                onClick={() =>
                  run(() => api.ackAlert(alert.id), "Alert acknowledged")
                }
              >
                <Check {...compactIcon} />
                Acknowledge
              </button>
            </div>
          ))}
        </section>
      ) : null}

      <BedtimeChecklistBridge />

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
                {loading
                  ? "Loading…"
                  : status?.powered
                    ? mode === "cool"
                      ? "Cooling"
                      : mode === "warm"
                        ? "Heating"
                        : "On"
                    : "Off"}
              </span>
            </div>
          </div>

          {combinedError ? (
            <p className="alert-error" role="alert">
              {combinedError}
            </p>
          ) : null}

          <div className="control-section">
            <p className="field-label" id="pod-side-label">Viewing zone</p>
            <div className="zone-chip-grid" role="tablist" aria-labelledby="pod-side-label">
              {SIDES.map((option) => {
                const tone = zoneChipTone(option);
                return (
                  <button
                    key={option}
                    type="button"
                    role="tab"
                    aria-selected={side === option}
                    className={`zone-chip ${side === option ? "active" : ""} tone-${tone}`}
                    disabled={controlsDisabled}
                    onClick={() =>
                      run(
                        async () => {
                          setSide(option);
                          await api.podSide(option);
                        },
                        `Viewing ${option} zone (schedule unchanged)`,
                        false,
                        { side: option },
                      )
                    }
                  >
                    <span className="zone-chip-name">{option}</span>
                    <span className="zone-chip-state">
                      <span className={`zone-dot tone-${tone}`} aria-hidden="true" />
                      {zoneChipSummary(option)}
                    </span>
                  </button>
                );
              })}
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
                : "Pod is off. Power on or slide the thermal rail to resume control."}
            </p>
          </div>

          <div className="control-section">
            <p className="field-label" id="temp-slider-label">Adjust temperature</p>
            <ThermalRail
              level={level}
              powered={Boolean(status?.powered)}
              disabled={controlsDisabled}
              labelledBy="temp-slider-label"
              onDragStart={() => {
                draggingRef.current = true;
              }}
              onPreview={(next) => {
                setLevel(next);
                onPodChange?.(status ? { ...status, powered: true, level: next } : null, next);
              }}
              onCommit={commitRail}
            />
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
                  () => (zonePaused ? api.resumeSchedule(effectiveZone) : api.pauseSchedule(effectiveZone)),
                  zonePaused
                    ? `Schedule resumed (${effectiveZone})`
                    : `Schedule paused (${effectiveZone})`,
                )
              }
            >
              {zonePaused ? <Play {...compactIcon} /> : <Pause {...compactIcon} />}
              {zonePaused ? `Resume ${effectiveZone}` : `Pause ${effectiveZone}`}
            </button>
          </div>

          <div className="control-section">
            <p className="field-label" id="schedule-mode-label">Schedule mode</p>
            <div className="segmented" role="tablist" aria-labelledby="schedule-mode-label">
              <button
                type="button"
                role="tab"
                aria-selected={scheduleMode === "solo"}
                className={scheduleMode === "solo" ? "active" : ""}
                disabled={controlsDisabled}
                onClick={() =>
                  run(
                    async () => {
                      await api.scheduleMode("solo");
                      setScheduleZone("solo");
                    },
                    "Switched to unified Solo schedule",
                    true,
                  )
                }
              >
                Solo (unified)
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={scheduleMode === "dual"}
                className={scheduleMode === "dual" ? "active" : ""}
                disabled={controlsDisabled}
                onClick={() =>
                  run(
                    async () => {
                      await api.scheduleMode("dual");
                      setScheduleZone("left");
                    },
                    "Switched to independent Dual-zone schedules",
                    true,
                  )
                }
              >
                Dual-zone (Left & Right)
              </button>
            </div>
          </div>

          {scheduleMode === "dual" ? (
            <div className="control-section">
              <div className="away-head">
                <p className="field-label" id="schedule-zone-label">Editing zone schedule</p>
                <button
                  type="button"
                  className="btn compact ghost"
                  disabled={controlsDisabled}
                  onClick={() =>
                    run(
                      () => api.updateZone(effectiveZone, { enabled: !zoneEnabled }),
                      zoneEnabled
                        ? `Disabled ${effectiveZone} schedule`
                        : `Enabled ${effectiveZone} schedule`,
                    )
                  }
                >
                  {zoneEnabled ? `Disable ${effectiveZone}` : `Enable ${effectiveZone}`}
                </button>
              </div>
              <div className="segmented" role="tablist" aria-labelledby="schedule-zone-label">
                {(["left", "right"] as PodSide[]).map((zSide) => {
                  const z = schedule?.zones?.[zSide];
                  const zAway = Boolean(z?.awayUntil && Date.parse(z.awayUntil) > Date.now());
                  const zStatus = !z?.enabled
                    ? "Off"
                    : zAway
                      ? "Away"
                      : z?.paused
                        ? "Paused"
                        : "On";
                  return (
                    <button
                      key={zSide}
                      type="button"
                      role="tab"
                      aria-selected={effectiveZone === zSide}
                      className={effectiveZone === zSide ? "active" : ""}
                      disabled={busy}
                      onClick={() => selectScheduleZone(zSide)}
                    >
                      {zSide === "left" ? "Left" : "Right"} · {zStatus}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          <div className={`schedule-banner ${zonePaused || awayActive || !zoneEnabled ? "paused" : ""}`}>
            <span className="heading-with-icon">
              {awayActive ? <Plane {...compactIcon} /> : <Clock {...compactIcon} />}
              {!zoneEnabled
                ? `${effectiveZone} schedule disabled — automatic stages will not run on this side.`
                : awayActive
                  ? `${effectiveZone} away until ${awayUntilLabel} — all scheduled stages blocked.`
                  : zonePaused
                    ? `${effectiveZone} schedule paused — automatic stage changes are suspended.`
                    : `Tonight (${schedule?.currentProfile ?? "weekday"} · ${effectiveZone}): ${activeStageText}`}
            </span>
            {isDirty ? <span className="dirty-pill">Unsaved changes</span> : null}
          </div>

          <div className="control-section away-panel">
            <div className="away-head">
              <p className="field-label">Away mode ({effectiveZone} · blocks all stages)</p>
              {awayActive ? (
                <button
                  type="button"
                  className="btn compact"
                  disabled={controlsDisabled}
                  onClick={() =>
                    run(() => api.clearAway(effectiveZone), `Away mode ended (${effectiveZone})`)
                  }
                >
                  <Play {...compactIcon} />
                  End away mode
                </button>
              ) : null}
            </div>
            {!awayActive ? (
              <div className="away-controls">
                <button
                  type="button"
                  className="btn compact ghost"
                  disabled={controlsDisabled}
                  onClick={() =>
                    run(
                      () => api.setAway(presetAwayIso(1, 12), true, effectiveZone),
                      `Away mode set for ${effectiveZone} until tomorrow 12:00 PM`,
                    )
                  }
                >
                  <Plane {...compactIcon} />
                  Tomorrow noon
                </button>
                <button
                  type="button"
                  className="btn compact ghost"
                  disabled={controlsDisabled}
                  onClick={() =>
                    run(
                      () => api.setAway(presetAwayIso(3, 18), true, effectiveZone),
                      `Away mode set for ${effectiveZone} (3 days)`,
                    )
                  }
                >
                  3 days
                </button>
                <div className="away-custom">
                  <input
                    type="datetime-local"
                    aria-label="Away until date and time"
                    value={awayInput}
                    onChange={(e) => setAwayInput(e.target.value)}
                    disabled={controlsDisabled}
                  />
                  <button
                    type="button"
                    className="btn compact"
                    disabled={controlsDisabled || !awayInput}
                    onClick={() => {
                      const ts = Date.parse(awayInput);
                      if (Number.isNaN(ts)) {
                        pushToast("Choose a valid date and time", "error");
                        return;
                      }
                      void run(
                        () => api.setAway(new Date(ts).toISOString(), true, effectiveZone),
                        `Away mode enabled (${effectiveZone})`,
                      );
                      setAwayInput("");
                    }}
                  >
                    Set away
                  </button>
                </div>
              </div>
            ) : null}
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

          {/* 1-click presets with live chart preview */}
          <div className="control-section">
            <p className="field-label">Curve presets (preview before applying)</p>
            <div className="preset-row">
              {CURVE_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className={`btn compact ${previewPreset?.id === preset.id ? "cool" : "ghost"}`}
                  disabled={busy}
                  onClick={() =>
                    setPreviewPreset((curr) => (curr?.id === preset.id ? null : preset))
                  }
                >
                  <Sparkles {...compactIcon} />
                  {preset.name}
                </button>
              ))}
            </div>
          </div>

          {previewPreset ? (
            <div className="preset-preview-bar" role="region" aria-label="Preset preview">
              <div>
                <strong>Previewing {previewPreset.name}</strong>
                <p className="muted">{previewPreset.summary}</p>
              </div>
              <div className="confirm-actions">
                <button
                  type="button"
                  className="btn compact"
                  onClick={() => setPreviewPreset(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn compact"
                  disabled={controlsDisabled}
                  onClick={() => {
                    const nextPoints = previewPreset[profile];
                    setDraft(nextPoints);
                    setPreviewPreset(null);
                    pushToast(`Loaded ${previewPreset.name} into ${profile} draft`, "info");
                  }}
                >
                  Load into {profile}
                </button>
                <button
                  type="button"
                  className="btn primary compact"
                  disabled={controlsDisabled}
                  onClick={() => {
                    const chosen = previewPreset;
                    setPreviewPreset(null);
                    void run(
                      async () => {
                        await api.saveProfile("weekday", chosen.weekday, effectiveZone);
                        await api.saveProfile("weekend", chosen.weekend, effectiveZone);
                      },
                      `Applied ${chosen.name} to ${effectiveZone} Weekday & Weekend`,
                      true,
                    );
                  }}
                >
                  Apply to both
                </button>
              </div>
            </div>
          ) : null}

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

          <OvernightCurveChart
            points={draft}
            previewPoints={previewPreset ? previewPreset[profile] : null}
            disabled={busy}
            onStageChange={(originalIndex, nextTime, nextLevel) => {
              setDraft((prev) => {
                const copy = [...prev];
                if (!copy[originalIndex]) return prev;
                copy[originalIndex] = { ...copy[originalIndex], time: nextTime, level: nextLevel };
                return copy;
              });
            }}
          />

          {invalidCount > 0 ? (
            <p className="alert-error" role="alert">
              Fix {invalidCount} invalid stage {invalidCount === 1 ? "entry" : "entries"} (valid HH:MM time and level between −100 and +100) before saving.
            </p>
          ) : null}

          <div className="curve-editor">
            {draft.length === 0 ? (
              <div className="empty-state">
                <p>No stages in this profile. Add a stage or preview a curve preset above.</p>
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
              className="btn primary"
              disabled={controlsDisabled || invalidCount > 0 || !isDirty}
              onClick={() =>
                run(
                  () => api.saveProfile(profile, draft, effectiveZone),
                  `Saved ${effectiveZone} ${profile} curve`,
                  true,
                )
              }
            >
              <Save {...controlIcon} />
              {busy ? "Saving…" : "Save curve"}
            </button>
          </div>
        </section>
      </div>

      <AutopilotCard side={effectiveZone} />
      <PodActivityDrawer refreshKey={logVersion} />
    </div>
  );
}
