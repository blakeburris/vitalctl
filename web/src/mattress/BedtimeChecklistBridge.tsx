import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, CheckCircle2, MoonStar } from "lucide-react";
import { api, todayLocal, type ChecklistItem, type ChecklistResponse } from "../api";
import { compactIcon } from "../ui/iconProps";
import { useToast } from "../ui/ToastProvider";

function isBedtimeHour(): boolean {
  if (typeof window !== "undefined") {
    const params = new URLSearchParams(window.location.search);
    if (params.get("bedtime") === "1") return true;
  }
  const hour = new Date().getHours();
  return hour >= 20 || hour < 4;
}

export default function BedtimeChecklistBridge() {
  const { pushToast } = useToast();
  const [visible, setVisible] = useState(isBedtimeHour);
  const [data, setData] = useState<ChecklistResponse | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setVisible(isBedtimeHour()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    api
      .checklist(todayLocal(), false, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setData(res);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [visible]);

  if (!visible || !data || data.items.length === 0) return null;

  const { items, summary } = data;
  const allDone = summary.total > 0 && summary.completed === summary.total;

  async function toggle(item: ChecklistItem, completed: boolean) {
    const prev = data;
    if (!prev) return;
    const nextItems = prev.items.map((entry) =>
      entry.id === item.id ? { ...entry, completed } : entry,
    );
    const done = nextItems.filter((entry) => entry.completed).length;
    setData({
      ...prev,
      items: nextItems,
      summary: {
        ...prev.summary,
        completed: done,
        rate: nextItems.length === 0 ? 0 : done / nextItems.length,
      },
    });
    try {
      const updated = await api.complete(item.id, prev.date, completed);
      setData((curr) =>
        curr ? { ...curr, items: updated.items, summary: updated.summary } : updated,
      );
    } catch (err) {
      setData(prev);
      pushToast(err instanceof Error ? err.message : String(err), "error");
    }
  }

  return (
    <section className={`card bedtime-bridge ${allDone ? "is-complete" : ""}`} aria-label="Bedtime checklist">
      <div className="bedtime-bridge-head">
        <div className="heading-with-icon">
          {allDone ? <CheckCircle2 {...compactIcon} /> : <MoonStar {...compactIcon} />}
          <strong>
            Tonight&apos;s checklist ({summary.completed}/{summary.total})
          </strong>
        </div>
        <Link to="/checklist" className="btn ghost compact">
          Full checklist
          <ArrowRight {...compactIcon} />
        </Link>
      </div>

      {allDone ? (
        <p className="muted" style={{ marginTop: "var(--space-2)" }}>
          All evening habits checked off. Sleep well.
        </p>
      ) : (
        <div className="bedtime-chips">
          {items.map((item) => (
            <label key={item.id} className={`bedtime-chip ${item.completed ? "done" : ""}`}>
              <input
                type="checkbox"
                checked={Boolean(item.completed)}
                onChange={(event) => void toggle(item, event.target.checked)}
              />
              <span>{item.name}</span>
            </label>
          ))}
        </div>
      )}
    </section>
  );
}
