import { useEffect, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Plus, SlidersHorizontal } from "lucide-react";
import { api, shiftDate, todayLocal, type ChecklistItem, type ChecklistResponse, type CorrelationRow } from "../api";
import { compactIcon, controlIcon } from "../ui/iconProps";

export default function ChecklistView() {
  const [date, setDate] = useState(todayLocal());
  const [data, setData] = useState<ChecklistResponse | null>(null);
  const [correlations, setCorrelations] = useState<CorrelationRow[]>([]);
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState<number | null>(null);
  const [editName, setEditName] = useState("");
  const [manage, setManage] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function refresh(nextDate = date) {
    const [day, corr] = await Promise.all([api.checklist(nextDate), api.correlations()]);
    setData(day);
    setCorrelations(corr);
  }

  useEffect(() => {
    refresh().catch((err: Error) => setError(err.message));
  }, [date]);

  async function run(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  const items = data?.items ?? [];

  return (
    <div className="grid-2">
      <section className="card">
        <div className="card-head">
          <h1>Daily Checklist</h1>
          <button type="button" className="btn compact" onClick={() => setManage((value) => !value)}>
            {manage ? <Check {...compactIcon} /> : <SlidersHorizontal {...compactIcon} />}
            {manage ? "Done" : "Customize"}
          </button>
        </div>
        {error ? <p className="alert-error" role="alert">{error}</p> : null}
        <div className="date-row">
          <button type="button" className="btn compact" aria-label="Previous day" onClick={() => setDate(shiftDate(date, -1))}>
            <ChevronLeft {...compactIcon} />
            Previous
          </button>
          <input type="date" value={date} aria-label="Checklist date" onChange={(event) => setDate(event.target.value)} />
          <button type="button" className="btn compact" aria-label="Next day" onClick={() => setDate(shiftDate(date, 1))}>
            Next
            <ChevronRight {...compactIcon} />
          </button>
        </div>
        <div className="stat-grid" aria-label="Today summary">
          <div className="stat-tile"><strong>{data?.summary.completed ?? 0}</strong><span>Done</span></div>
          <div className="stat-tile"><strong>{Math.round((data?.summary.rate ?? 0) * 100)}%</strong><span>Today</span></div>
          <div className="stat-tile"><strong>{data?.summary.streak ?? 0}</strong><span>Day streak</span></div>
        </div>
        <ul className="checklist">
          {items.map((item, index) => (
            <li key={item.id} className={item.completed ? "done" : ""}>
              <label>
                <input
                  type="checkbox"
                  checked={Boolean(item.completed)}
                  onChange={(event) => run(() => api.complete(item.id, date, event.target.checked))}
                />
                {editing === item.id ? (
                  <input
                    value={editName}
                    onChange={(event) => setEditName(event.target.value)}
                    onBlur={() => run(async () => { await api.patchItem(item.id, { name: editName }); setEditing(null); })}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        run(async () => { await api.patchItem(item.id, { name: editName }); setEditing(null); });
                      }
                      if (event.key === "Escape") setEditing(null);
                    }}
                  />
                ) : (
                  <span>{item.name}</span>
                )}
              </label>
              {manage ? (
                <div className="item-tools">
                  <button className="btn ghost" onClick={() => { setEditing(item.id); setEditName(item.name); }}>Rename</button>
                  <button className="btn ghost" disabled={index === 0} onClick={() => move(items, index, -1, run)}>Up</button>
                  <button className="btn ghost" disabled={index === items.length - 1} onClick={() => move(items, index, 1, run)}>Down</button>
                  <button className="btn ghost" onClick={() => run(() => api.patchItem(item.id, { archived: true }))}>Archive</button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
        {manage ? (
          <form
            className="add-row"
            onSubmit={(event) => {
              event.preventDefault();
              if (!draft.trim()) return;
              run(async () => {
                await api.addItem(draft);
                setDraft("");
              });
            }}
          >
            <input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Add a habit" />
            <button className="btn primary" type="submit">
              <Plus {...controlIcon} />
              Add
            </button>
          </form>
        ) : null}
      </section>

      <section className="card">
        <h2>Sleep and recovery impact</h2>
        <p className="muted section-lead">Compared with the morning after days the item was checked versus unchecked.</p>
        <div className="corr-list">
          {correlations.map((row) => (
            <article key={row.itemId} className="corr-card">
              <h3>{row.name}</h3>
              <p>Recovery {fmtDelta(row.recoveryDelta)} · HRV {fmtDelta(row.hrvDelta)} · Sleep {fmtDelta(row.sleepMinDelta, " min")}</p>
              <small>{row.daysOn} nights on · {row.daysOff} nights off</small>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}

function fmtDelta(value: number | null, suffix = ""): string {
  if (value === null || Number.isNaN(value)) return "n/a";
  const rounded = Math.round(value * 10) / 10;
  return `${rounded > 0 ? "+" : ""}${rounded}${suffix}`;
}

function move(
  items: ChecklistItem[],
  index: number,
  delta: number,
  run: (action: () => Promise<unknown>) => Promise<void>,
) {
  const next = [...items];
  const swap = index + delta;
  [next[index], next[swap]] = [next[swap], next[index]];
  return run(() => api.reorder(next.map((item) => item.id)));
}
