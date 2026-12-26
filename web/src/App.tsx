import { NavLink, Navigate, Route, Routes } from "react-router-dom";
import { useEffect, useState } from "react";
import { api, type PodStatus } from "./api";
import BrandMark from "./BrandMark";
import MattressView from "./mattress/MattressView";
import ChecklistView from "./checklist/ChecklistView";
import BiometricsView from "./biometrics/BiometricsView";
import { thermalMode, type ThermalMode } from "./thermal";

export default function App() {
  const [meta, setMeta] = useState<{ demo: boolean; adapter: string } | null>(null);
  const [thermal, setThermal] = useState<ThermalMode>("off");

  useEffect(() => {
    api.health().then(setMeta).catch(() => setMeta(null));
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function refreshThermal() {
      try {
        const status = await api.podStatus();
        if (!cancelled) setThermal(thermalMode(status.powered, status.level));
      } catch {
        if (!cancelled) setThermal("off");
      }
    }
    refreshThermal();
    const timer = window.setInterval(refreshThermal, 8000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  function handlePodChange(status: PodStatus | null, liveLevel?: number) {
    if (!status) return;
    setThermal(thermalMode(status.powered, liveLevel ?? status.level));
  }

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
        <nav className="nav">
          <NavLink to="/" end>Mattress</NavLink>
          <NavLink to="/checklist">Checklist</NavLink>
          <NavLink to="/biometrics">Biometrics</NavLink>
        </nav>
        <div className="meta-pill">
          {meta ? `${meta.adapter}${meta.demo ? " · demo" : ""}` : "connecting"}
        </div>
      </header>
      <main className="page">
        <Routes>
          <Route path="/" element={<MattressView onPodChange={handlePodChange} />} />
          <Route path="/checklist" element={<ChecklistView />} />
          <Route path="/biometrics" element={<BiometricsView />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </div>
  );
}
