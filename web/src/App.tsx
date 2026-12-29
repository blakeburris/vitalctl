import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { NavLink, Navigate, Route, Routes, useNavigate } from "react-router-dom";
import { Activity, BedDouble, Keyboard, ListChecks, Lock, RefreshCw, ShieldCheck, WifiOff } from "lucide-react";
import { api, clampLevel, formatLevel, type HealthMeta, type PodStatus } from "./api";
import BrandMark from "./BrandMark";
import MattressView from "./mattress/MattressView";
import { thermalMode, type ThermalMode } from "./thermal";
import { compactIcon, navIcon } from "./ui/iconProps";
import ErrorBoundary from "./ui/ErrorBoundary";
import ShortcutSheet from "./ui/ShortcutSheet";
import SystemModal from "./ui/SystemModal";
import { useToast } from "./ui/ToastProvider";

const ChecklistView = lazy(() => import("./checklist/ChecklistView"));
const BiometricsView = lazy(() => import("./biometrics/BiometricsView"));

export type ConnectionState = "connecting" | "online" | "offline";

function adapterLabel(meta: HealthMeta): string {
  if (meta.demo) return "Demo mode";
  if (meta.adapter === "eightctl") return "Eight Sleep";
  if (meta.adapter === "freesleep") return "Free Sleep";
  return meta.adapter;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
}

export default function App() {
  const navigate = useNavigate();
  const { pushToast } = useToast();
  const [meta, setMeta] = useState<HealthMeta | null>(null);
  const [connection, setConnection] = useState<ConnectionState>("connecting");
  const [podStatus, setPodStatus] = useState<PodStatus | null>(null);
  const [thermal, setThermal] = useState<ThermalMode>("off");
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [systemOpen, setSystemOpen] = useState(false);
  const [authLocked, setAuthLocked] = useState(false);
  const [tokenInput, setTokenInput] = useState("");
  const [unlocking, setUnlocking] = useState(false);

  const syncDaemon = useCallback(async (forcePod = false) => {
    try {
      const health = await api.health();
      setMeta(health);
      if (health.authRequired && !health.authenticated) {
        setAuthLocked(true);
        setConnection("online");
        setThermal("off");
        return;
      }
      setAuthLocked(false);
      const status = await api.podStatus(forcePod);
      setPodStatus(status);
      setConnection("online");
      setThermal(thermalMode(status.powered, status.level));
    } catch {
      setConnection("offline");
      setThermal("off");
    }
  }, []);

  useEffect(() => {
    void syncDaemon(false);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void syncDaemon(false);
      }
    }, 20_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void syncDaemon(false);
      }
    };
    const onOnline = () => void syncDaemon(false);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
    };
  }, [syncDaemon]);

  const handlePodChange = useCallback((status: PodStatus | null, liveLevel?: number) => {
    if (!status) return;
    setPodStatus(status);
    setConnection("online");
    setThermal(thermalMode(status.powered, liveLevel ?? status.level));
  }, []);

  // Desktop keyboard shortcuts: [ / ] temp ±2, P power toggle, 1/2/3 view switch, ? help sheet.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (isEditableTarget(event.target)) return;

      if (event.key === "?") {
        event.preventDefault();
        setShortcutsOpen((open) => !open);
        return;
      }
      if (shortcutsOpen) return;

      if (event.key === "1") {
        event.preventDefault();
        navigate("/");
        return;
      }
      if (event.key === "2") {
        event.preventDefault();
        navigate("/checklist");
        return;
      }
      if (event.key === "3") {
        event.preventDefault();
        navigate("/biometrics");
        return;
      }

      if (connection !== "online" || !podStatus) return;

      if (event.key === "[" || event.key === "]") {
        event.preventDefault();
        const delta = event.key === "[" ? -2 : 2;
        const prev = podStatus;
        const nextLevel = clampLevel(prev.level + delta);
        const optimistic: PodStatus = { ...prev, powered: true, level: nextLevel, targetLevel: nextLevel };
        handlePodChange(optimistic);
        api
          .podTemp(nextLevel, prev.side)
          .then((updated) => {
            handlePodChange(updated);
            pushToast(`Target set to ${formatLevel(updated.level)}`, "ok");
          })
          .catch((err: Error) => {
            handlePodChange(prev);
            pushToast(err.message, "error");
          });
        return;
      }

      if (event.key === "p" || event.key === "P") {
        event.preventDefault();
        const prev = podStatus;
        const nextOn = !prev.powered;
        const optimistic: PodStatus = { ...prev, powered: nextOn };
        handlePodChange(optimistic);
        const req = nextOn ? api.podOn(prev.side) : api.podOff(prev.side);
        req
          .then((updated) => {
            handlePodChange(updated);
            pushToast(updated.powered ? "Pod powered on" : "Pod powered off", "ok");
          })
          .catch((err: Error) => {
            handlePodChange(prev);
            pushToast(err.message, "error");
          });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [connection, podStatus, shortcutsOpen, navigate, handlePodChange, pushToast]);

  const statusText =
    connection === "offline"
      ? "Daemon offline"
      : connection === "online" && meta
        ? adapterLabel(meta)
        : "Connecting…";

  return (
    <div className="app-shell" data-thermal={thermal}>
      <header className="topbar">
        <div className="brand">
          <BrandMark className="brand-mark" />
          <div>
            <strong>
              vital<span className="brand-ctl">ctl</span>
            </strong>
            <p>Local sleep and health hub</p>
          </div>
        </div>
        <nav className="nav top-nav" aria-label="Primary">
          <NavLink to="/" end>
            <BedDouble {...navIcon} />
            <span>Mattress</span>
          </NavLink>
          <NavLink to="/checklist">
            <ListChecks {...navIcon} />
            <span>Checklist</span>
          </NavLink>
          <NavLink to="/biometrics">
            <Activity {...navIcon} />
            <span>Biometrics</span>
          </NavLink>
        </nav>
        <div className="topbar-end">
          <button
            type="button"
            className="btn ghost compact"
            aria-label="System doctor, backups, and data export"
            title="System & Data"
            onClick={() => setSystemOpen(true)}
          >
            <ShieldCheck {...compactIcon} />
          </button>
          <button
            type="button"
            className="btn ghost compact shortcut-trigger"
            aria-label="Keyboard shortcuts"
            title="Keyboard shortcuts (?)"
            onClick={() => setShortcutsOpen(true)}
          >
            <Keyboard {...compactIcon} />
            <kbd>?</kbd>
          </button>
          <div className={`meta-pill ${connection}`} role="status" aria-live="polite">
            <span className="status-dot" aria-hidden="true" />
            <span>{statusText}</span>
          </div>
        </div>
      </header>

      {connection === "offline" ? (
        <div className="offline-banner" role="alert">
          <div className="offline-banner-text">
            <WifiOff {...compactIcon} />
            <span>Cannot reach the local vitalctl daemon. Pod controls and data sync are paused.</span>
          </div>
          <button type="button" className="btn compact" onClick={() => void syncDaemon(false)}>
            <RefreshCw {...compactIcon} />
            Retry
          </button>
        </div>
      ) : null}

      <main className="page">
        {authLocked ? (
          <section className="card" style={{ maxWidth: 420, margin: "48px auto" }}>
            <div className="card-head">
              <div className="heading-with-icon">
                <Lock {...compactIcon} />
                <h1>Unlock vitalctl</h1>
              </div>
            </div>
            <p className="muted" style={{ marginBottom: "var(--space-4)" }}>
              This daemon requires <code>VITALCTL_AUTH_TOKEN</code> for API and Pod control.
            </p>
            <form
              className="stack"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!tokenInput.trim()) return;
                setUnlocking(true);
                try {
                  await api.login(tokenInput.trim());
                  setTokenInput("");
                  setAuthLocked(false);
                  await syncDaemon(false);
                  pushToast("Authenticated", "ok");
                } catch (err) {
                  pushToast(err instanceof Error ? err.message : "Invalid token", "error");
                } finally {
                  setUnlocking(false);
                }
              }}
            >
              <input
                type="password"
                placeholder="Enter VITALCTL_AUTH_TOKEN"
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value)}
                autoFocus
              />
              <button type="submit" className="btn primary" disabled={unlocking || !tokenInput.trim()}>
                {unlocking ? "Unlocking…" : "Unlock"}
              </button>
            </form>
          </section>
        ) : (
          <ErrorBoundary>
            <Suspense fallback={<div className="card loading-card">Loading view…</div>}>
              <Routes>
                <Route
                  path="/"
                  element={
                    <MattressView
                      sharedPod={podStatus}
                      connection={connection}
                      onPodChange={handlePodChange}
                    />
                  }
                />
                <Route path="/checklist" element={<ChecklistView />} />
                <Route path="/biometrics" element={<BiometricsView />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
          </ErrorBoundary>
        )}
      </main>

      <nav className="bottom-nav" aria-label="Mobile navigation">
        <NavLink to="/" end>
          <BedDouble {...navIcon} />
          <span>Mattress</span>
        </NavLink>
        <NavLink to="/checklist">
          <ListChecks {...navIcon} />
          <span>Checklist</span>
        </NavLink>
        <NavLink to="/biometrics">
          <Activity {...navIcon} />
          <span>Biometrics</span>
        </NavLink>
      </nav>

      <ShortcutSheet open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      <SystemModal open={systemOpen} onClose={() => setSystemOpen(false)} />
    </div>
  );
}
