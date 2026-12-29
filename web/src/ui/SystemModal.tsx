import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  RefreshCw,
  ShieldCheck,
  X,
} from "lucide-react";
import { api, type DoctorReport } from "../api";
import { compactIcon } from "./iconProps";
import { useToast } from "./ToastProvider";

const PRICES_KEY = "vitalctl.subscriptionPrices.v1";

interface SubPrices {
  mattressMonthly: string;
  wearableMonthly: string;
}

function loadPrices(): SubPrices {
  try {
    const raw = localStorage.getItem(PRICES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SubPrices>;
      return {
        mattressMonthly: typeof parsed.mattressMonthly === "string" ? parsed.mattressMonthly : "",
        wearableMonthly: typeof parsed.wearableMonthly === "string" ? parsed.wearableMonthly : "",
      };
    }
  } catch {
    // ignore storage errors
  }
  return { mattressMonthly: "", wearableMonthly: "" };
}

export default function SystemModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { pushToast } = useToast();
  const [report, setReport] = useState<DoctorReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [prices, setPrices] = useState<SubPrices>(loadPrices);

  async function refreshDoctor() {
    setLoading(true);
    try {
      setReport(await api.doctor());
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!open) return;
    void refreshDoctor();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  function updatePrices(next: SubPrices) {
    setPrices(next);
    try {
      localStorage.setItem(PRICES_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  }

  const m = Number(prices.mattressMonthly);
  const w = Number(prices.wearableMonthly);
  const monthlyTotal =
    (Number.isFinite(m) && m > 0 ? m : 0) + (Number.isFinite(w) && w > 0 ? w : 0);
  const annualTotal = Math.round(monthlyTotal * 12);

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="System doctor, backup, and data export"
      onClick={onClose}
    >
      <div className="modal-card" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
        <div className="card-head">
          <div className="heading-with-icon">
            <ShieldCheck {...compactIcon} />
            <h2>System &amp; Data</h2>
          </div>
          <button type="button" className="btn ghost compact" onClick={onClose} aria-label="Close">
            <X {...compactIcon} />
          </button>
        </div>

        <div className="stack" style={{ marginTop: "var(--space-3)" }}>
          <div className="away-head">
            <p className="field-label">Doctor diagnostics</p>
            <button
              type="button"
              className="btn ghost compact"
              disabled={loading}
              onClick={() => void refreshDoctor()}
            >
              <RefreshCw {...compactIcon} />
              {loading ? "Checking…" : "Re-check"}
            </button>
          </div>

          {report ? (
            <div className="stack" style={{ gap: "var(--space-2)" }}>
              {report.checks.map((check) => (
                <div key={check.id} className="away-head">
                  <span className="heading-with-icon">
                    {check.status === "ok" ? (
                      <CheckCircle2 {...compactIcon} />
                    ) : (
                      <AlertTriangle {...compactIcon} />
                    )}
                    <strong>{check.label}</strong>
                  </span>
                  <span className="muted" style={{ fontSize: "var(--text-xs)" }}>
                    {check.detail}
                  </span>
                </div>
              ))}
            </div>
          ) : null}

          <div className="away-panel">
            <p className="field-label">Backups &amp; portable export</p>
            <div className="away-controls" style={{ marginTop: "var(--space-2)" }}>
              <button
                type="button"
                className="btn compact"
                disabled={backingUp}
                onClick={async () => {
                  setBackingUp(true);
                  try {
                    const res = await api.backupDb();
                    pushToast(
                      `Saved backup ${res.fileName} (${Math.round(res.sizeBytes / 1024)} KB)`,
                      "ok",
                    );
                    await refreshDoctor();
                  } catch (err) {
                    pushToast(err instanceof Error ? err.message : String(err), "error");
                  } finally {
                    setBackingUp(false);
                  }
                }}
              >
                <Database {...compactIcon} />
                {backingUp ? "Backing up…" : "Backup SQLite DB"}
              </button>
              <a className="btn ghost compact" href="/api/system/export" download>
                <Download {...compactIcon} />
                Download full JSON export
              </a>
            </div>
          </div>

          <div className="away-panel">
            <p className="field-label">Personal subscription estimator (your own prices)</p>
            <div className="away-controls" style={{ marginTop: "var(--space-2)" }}>
              <label className="muted" style={{ fontSize: "var(--text-xs)" }}>
                Mattress sub ($/mo):{" "}
                <input
                  type="number"
                  min={0}
                  step="1"
                  placeholder="0"
                  value={prices.mattressMonthly}
                  style={{ width: 78 }}
                  onChange={(e) =>
                    updatePrices({ ...prices, mattressMonthly: e.target.value })
                  }
                />
              </label>
              <label className="muted" style={{ fontSize: "var(--text-xs)" }}>
                Wearable sub ($/mo):{" "}
                <input
                  type="number"
                  min={0}
                  step="1"
                  placeholder="0"
                  value={prices.wearableMonthly}
                  style={{ width: 78 }}
                  onChange={(e) =>
                    updatePrices({ ...prices, wearableMonthly: e.target.value })
                  }
                />
              </label>
              {annualTotal > 0 ? (
                <span className="state cool">${annualTotal}/yr kept local</span>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
