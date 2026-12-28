import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { NavLink, Navigate, Route, Routes } from "react-router-dom";
import { Activity, BedDouble, ListChecks, RefreshCw, WifiOff } from "lucide-react";
import { api, type HealthMeta, type PodStatus } from "./api";
import BrandMark from "./BrandMark";
import MattressView from "./mattress/MattressView";
import { thermalMode, type ThermalMode } from "./thermal";
import { compactIcon, navIcon } from "./ui/iconProps";
import ErrorBoundary from "./ui/ErrorBoundary";

const ChecklistView = lazy(() => import("./checklist/ChecklistView"));
const BiometricsView = lazy(() => import("./biometrics/BiometricsView"));

export type ConnectionState = "connecting" | "online" | "offline";

function adapterLabel(meta: HealthMeta): string {
  if (meta.demo) return "Demo mode";
  if (meta.adapter === "eightctl") return "Eight Sleep";
  if (meta.adapter === "freesleep") return "Free Sleep";
  return meta.adapter;
}

export default function App() {
  const [meta, setMeta] = useState<HealthMeta | null>(null);
  const [connection, setConnection] = useState<ConnectionState>("connecting");
  const [podStatus, setPodStatus] = useState<PodStatus | null>(null);
  const [thermal, setThermal] = useState<ThermalMode>("off");

  const syncDaemon = useCallback(async (forcePod = false) => {
    try {
      const [health, status] = await Promise.all([
        api.health(),
        api.podStatus(forcePod),
      ]);
      setMeta(health);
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
            <strong>vitalctl</strong>
            <p>Local sleep and health hub</p>
          </div>
        </div>
        <nav className="nav" aria-label="Primary">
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
        <div className={`meta-pill ${connection}`} role="status" aria-live="polite">
          <span className="status-dot" aria-hidden="true" />
          <span>{statusText}</span>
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
      </main>
    </div>
  );
}
