import { NavLink, Navigate, Route, Routes } from "react-router-dom";
import { useEffect, useState } from "react";
import { api } from "./api";
import MattressView from "./mattress/MattressView";
import ChecklistView from "./checklist/ChecklistView";
import BiometricsView from "./biometrics/BiometricsView";

export default function App() {
  const [meta, setMeta] = useState<{ demo: boolean; adapter: string } | null>(null);

  useEffect(() => {
    api.health().then(setMeta).catch(() => setMeta(null));
  }, []);

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true" />
          <div>
            <strong>vitalctl</strong>
            <p>Local sleep and health hub</p>
          </div>
        </div>
        <nav className="nav">
          <NavLink to="/mattress">Mattress</NavLink>
          <NavLink to="/checklist">Checklist</NavLink>
          <NavLink to="/biometrics">Biometrics</NavLink>
        </nav>
        <div className="meta-pill">
          {meta ? `${meta.adapter}${meta.demo ? " · demo" : ""}` : "connecting"}
        </div>
      </header>
      <main className="page">
        <Routes>
          <Route path="/" element={<Navigate to="/mattress" replace />} />
          <Route path="/mattress" element={<MattressView />} />
          <Route path="/checklist" element={<ChecklistView />} />
          <Route path="/biometrics" element={<BiometricsView />} />
        </Routes>
      </main>
    </div>
  );
}
