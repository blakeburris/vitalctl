import { useEffect, useRef, useState } from "react";
import {
  Archive,
  ArrowDown,
  ArrowUp,
  Calendar,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Pencil,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  X,
} from "lucide-react";
import {
  api,
  isValidDate,
  shiftDate,
  todayLocal,
  type ChecklistItem,
  type ChecklistResponse,
  type CorrelationRow,
} from "../api";
import CorrelationCard from "../ui/CorrelationCard";
import { compactIcon, controlIcon } from "../ui/iconProps";
import { useToast } from "../ui/ToastProvider";
import ExperimentsPanel from "./ExperimentsPanel";

export default function ChecklistView() {
  const { pushToast } = useToast();
  const [date, setDate] = useState(todayLocal());
  const [data, setData] = useState<ChecklistResponse | null>(null);
  const [correlations, setCorrelations] = useState<CorrelationRow[]>([]);
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState<number | null>(null);
  const [editName, setEditName] = useState("");
  const [manage, setManage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const savingRenameRef = useRef(false);

  async function refresh(nextDate = date, includeArchived = manage, signal?: AbortSignal) {
    const safeDate = isValidDate(nextDate) ? nextDate : todayLocal();
    const [day, corr] = await Promise.all([
      api.checklist(safeDate, includeArchived, signal),
      api.correlations(undefined, signal),
    ]);
    if (signal?.aborted) return;
    setData(day);
    setCorrelations(corr);
    setLoading(false);
  }

  useEffect(() => {
    const controller = new AbortController();
    setError(null);
    refresh(date, manage, controller.signal).catch((err: Error) => {
      if (err.name === "AbortError") return;
      setLoading(false);
      setError(err.message);
    });
    return () => controller.abort();
  }, [date, manage]);

  async function run(action: () => Promise<unknown>, successMessage?: string) {
    setBusy(true);
    setError(null);
    try {
      await action();
      await refresh(date, manage);
      if (successMessage) pushToast(successMessage, "ok");
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setError(message);
      pushToast(message, "error");
    } finally {
      setBusy(false);
    }
  }

  async function toggleItem(item: ChecklistItem, completed: boolean) {
    const prevData = data;
    if (prevData) {
      const nextItems = prevData.items.map((entry) =>
        entry.id === item.id ? { ...entry, completed } : entry,
      );
      const nextCompleted = nextItems.filter((entry) => entry.completed).length;
      const total = nextItems.length;
      const nextRate = total === 0 ? 0 : nextCompleted / total;
      const nextHistory = prevData.history?.map((day) =>
        day.date === date
          ? { ...day, completed: nextCompleted, total, rate: nextRate }
          : day,
      );
      setData({
        ...prevData,
        items: nextItems,
        summary: {
          ...prevData.summary,
          completed: nextCompleted,
          rate: nextRate,
        },
        history: nextHistory,
      });
    }
    setError(null);
    try {
      const res = await api.complete(item.id, date, completed);
      setData((current) =>
        current
          ? {
              ...current,
              items: res.items,
              summary: res.summary,
              history: res.history ?? current.history,
            }
          : { ...res, catalog: res.items },
      );
      void api.correlations().then(setCorrelations).catch(() => undefined);
    } catch (err) {
      setData(prevData);
      const message = err instanceof Error ? err.message : String(err);
      setError(message);
      pushToast(message, "error");
    }
  }

  async function commitRename(id: number) {
    if (savingRenameRef.current) return;
    const trimmed = editName.trim();
    setEditing(null);
    if (!trimmed) return;
    savingRenameRef.current = true;
    try {
      await run(() => api.patchItem(id, { name: trimmed }));
    } finally {
      savingRenameRef.current = false;
    }
  }

  const today = todayLocal();
  const isToday = date === today;
  const items = data?.items ?? [];
  const history = data?.history ?? [];
  const allDone =
    !loading &&
    (data?.summary.total ?? 0) > 0 &&
    data?.summary.completed === data?.summary.total;
  const archivedItems = (data?.catalog ?? []).filter((item) => Boolean(item.archived));

  return (
    <div className="grid-2">
      <section className="card">
        <div className="card-head">
          <h1>Daily checklist</h1>
          <div className="badge-group">
            {!isToday ? (
              <button
                type="button"
                className="btn ghost compact"
                disabled={busy}
                onClick={() => setDate(today)}
              >
                <Calendar {...compactIcon} />
                Today
              </button>
            ) : null}
            <button
              type="button"
              className="btn compact"
              disabled={busy}
              onClick={() => {
                setEditing(null);
                setManage((value) => !value);
              }}
            >
              {manage ? <Check {...compactIcon} /> : <SlidersHorizontal {...compactIcon} />}
              {manage ? "Done" : "Customize"}
            </button>
          </div>
        </div>

        {error ? (
          <p className="alert-error" role="alert">
            {error}
          </p>
        ) : null}

        <div className="date-row">
          <button
            type="button"
            className="btn compact"
            aria-label="Previous day"
            disabled={busy}
            onClick={() => setDate(shiftDate(date, -1))}
          >
            <ChevronLeft {...compactIcon} />
            <span className="date-btn-label">Previous</span>
          </button>
          <input
            type="date"
            value={date}
            aria-label="Checklist date"
            disabled={busy}
            onChange={(event) => {
              const val = event.target.value;
              setDate(isValidDate(val) ? val : todayLocal());
            }}
          />
          <button
            type="button"
            className="btn compact"
            aria-label="Next day"
            disabled={busy}
            onClick={() => setDate(shiftDate(date, 1))}
          >
            <span className="date-btn-label">Next</span>
            <ChevronRight {...compactIcon} />
          </button>
        </div>

        <div className="stat-grid" aria-label="Checklist summary">
          <div className="stat-tile">
            <strong>{loading ? "—" : `${data?.summary.completed ?? 0}/${data?.summary.total ?? 0}`}</strong>
            <span>Done</span>
          </div>
          <div className="stat-tile">
            <strong>{loading ? "—" : `${Math.round((data?.summary.rate ?? 0) * 100)}%`}</strong>
            <span>{isToday ? "Today" : date.slice(5)}</span>
          </div>
          <div className="stat-tile">
            <strong>{loading ? "—" : data?.summary.streak ?? 0}</strong>
            <span>Day streak</span>
          </div>
        </div>

        {/* Interactive 30-day completion heatmap strip */}
        {history.length > 0 ? (
          <div className="heatmap-section" aria-label="Last 30 days completion">
            <div className="heatmap-head">
              <span className="field-label">30-day consistency</span>
              <span className="muted">Tap any day to jump</span>
            </div>
            <div className="heatmap-strip" role="list">
              {history.map((day) => {
                const bucket =
                  day.rate >= 1
                    ? "lvl-4"
                    : day.rate >= 0.7
                      ? "lvl-3"
                      : day.rate >= 0.35
                        ? "lvl-2"
                        : day.rate > 0
                          ? "lvl-1"
                          : "lvl-0";
                const selected = day.date === date;
                return (
                  <button
                    key={day.date}
                    type="button"
                    role="listitem"
                    className={`heatmap-cell ${bucket} ${selected ? "is-selected" : ""}`}
                    aria-label={`${day.date}: ${day.completed} of ${day.total} complete`}
                    aria-pressed={selected}
                    title={`${day.date} · ${day.completed}/${day.total} (${Math.round(day.rate * 100)}%)`}
                    onClick={() => setDate(day.date)}
                  />
                );
              })}
            </div>
          </div>
        ) : null}

        {allDone ? (
          <div className="complete-banner" role="status">
            <CheckCircle2 {...compactIcon} />
            <div>
              <strong>
                {isToday ? "All habits complete tonight" : `100% complete on ${date}`}
              </strong>
              <p className="muted">
                {data && data.summary.streak > 1
                  ? `${data.summary.streak}-day streak active.`
                  : "Every active habit checked off."}
              </p>
            </div>
          </div>
        ) : null}

        {!loading && items.length === 0 ? (
          <div className="empty-state">
            <p>No active habits yet. Add a habit below or restore an archived item in Customize mode.</p>
          </div>
        ) : (
          <ul className="checklist">
            {items.map((item, index) => (
              <li key={item.id} className={item.completed ? "done" : ""}>
                <div className="checklist-item-main">
                  {editing === item.id ? (
                    <div className="rename-row">
                      <input
                        type="text"
                        autoFocus
                        value={editName}
                        aria-label={`Rename ${item.name}`}
                        onChange={(event) => setEditName(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            void commitRename(item.id);
                          }
                          if (event.key === "Escape") {
                            setEditing(null);
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="btn primary compact"
                        disabled={busy || !editName.trim()}
                        onClick={() => void commitRename(item.id)}
                      >
                        <Check {...compactIcon} />
                        Save
                      </button>
                      <button
                        type="button"
                        className="btn ghost compact"
                        onClick={() => setEditing(null)}
                      >
                        <X {...compactIcon} />
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <label>
                      <input
                        type="checkbox"
                        checked={Boolean(item.completed)}
                        disabled={busy}
                        onChange={(event) => void toggleItem(item, event.target.checked)}
                      />
                      <span className="item-name">{item.name}</span>
                    </label>
                  )}
                </div>

                {manage && editing !== item.id ? (
                  <div className="item-tools">
                    <button
                      type="button"
                      className="btn ghost compact"
                      disabled={busy}
                      onClick={() => {
                        setEditing(item.id);
                        setEditName(item.name);
                      }}
                    >
                      <Pencil {...compactIcon} />
                      Rename
                    </button>
                    <button
                      type="button"
                      className="btn ghost compact"
                      aria-label={`Move ${item.name} up`}
                      disabled={busy || index === 0}
                      onClick={() => move(items, index, -1, run)}
                    >
                      <ArrowUp {...compactIcon} />
                      Up
                    </button>
                    <button
                      type="button"
                      className="btn ghost compact"
                      aria-label={`Move ${item.name} down`}
                      disabled={busy || index === items.length - 1}
                      onClick={() => move(items, index, 1, run)}
                    >
                      <ArrowDown {...compactIcon} />
                      Down
                    </button>
                    <button
                      type="button"
                      className="btn ghost compact"
                      disabled={busy}
                      onClick={() =>
                        run(() => api.patchItem(item.id, { archived: true }), `Archived "${item.name}"`)
                      }
                    >
                      <Archive {...compactIcon} />
                      Archive
                    </button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}

        {manage ? (
          <>
            <form
              className="add-row"
              onSubmit={(event) => {
                event.preventDefault();
                if (!draft.trim() || busy) return;
                void run(async () => {
                  await api.addItem(draft.trim());
                  setDraft("");
                }, `Added "${draft.trim()}"`);
              }}
            >
              <input
                type="text"
                value={draft}
                disabled={busy}
                aria-label="New habit name"
                onChange={(event) => setDraft(event.target.value)}
                placeholder="Add a habit"
              />
              <button className="btn primary" type="submit" disabled={busy || !draft.trim()}>
                <Plus {...controlIcon} />
                Add
              </button>
            </form>

            {archivedItems.length > 0 ? (
              <div className="archived-panel">
                <p className="field-label">Archived habits ({archivedItems.length})</p>
                {archivedItems.map((item) => (
                  <div key={item.id} className="archived-item">
                    <span>{item.name}</span>
                    <button
                      type="button"
                      className="btn compact"
                      disabled={busy}
                      onClick={() =>
                        run(() => api.patchItem(item.id, { archived: false }), `Restored "${item.name}"`)
                      }
                    >
                      <RotateCcw {...compactIcon} />
                      Restore
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
          </>
        ) : null}
      </section>

      <ExperimentsPanel />

      <section className="card">
        <h2>Sleep and recovery impact</h2>
        <p className="muted section-lead">
          Next-morning WHOOP recovery, HRV, and sleep compared across logged nights when each habit was checked versus unchecked.
        </p>
        {!loading && correlations.every((row) => row.daysOn === 0 && row.daysOff === 0) ? (
          <div className="empty-state">
            <p>
              No matched WHOOP nights yet. Import WHOOP CSV exports on the Biometrics tab and log at least a few days of habits to see correlations.
            </p>
          </div>
        ) : (
          <div className="corr-list">
            {correlations.map((row) => (
              <CorrelationCard key={row.itemId} row={row} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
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
