import { useEffect, useRef, useState, type PointerEvent } from "react";
import { clampLevel, formatLevel, levelToF, type SchedulePoint } from "../api";

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const WINDOW_START = 18 * 60; // 18:00
const WINDOW_END = 36 * 60; // 12:00 next day

function isPointValid(point: SchedulePoint): boolean {
  return (
    TIME_RE.test(point.time) &&
    Number.isFinite(point.level) &&
    point.level >= -100 &&
    point.level <= 100
  );
}

function overnightMinutes(time: string): number {
  const [h, m] = time.split(":").map(Number);
  const mins = h * 60 + m;
  return mins < 12 * 60 ? mins + 24 * 60 : mins;
}

function minutesToHHMM(overnightMin: number): string {
  const wrapped = ((Math.round(overnightMin) % (24 * 60)) + 24 * 60) % (24 * 60);
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function formatClock(time: string): string {
  if (!TIME_RE.test(time)) return "Invalid";
  const [hours, minutes] = time.split(":").map(Number);
  const suffix = hours >= 12 ? "PM" : "AM";
  const hour12 = hours % 12 || 12;
  return `${hour12}:${String(minutes).padStart(2, "0")} ${suffix}`;
}

function curvePointColor(level: number): string {
  if (level <= -8) return "var(--cool-2)";
  if (level >= 8) return "var(--heat)";
  return "var(--violet)";
}

function buildStepPath(
  coords: Array<{ x: number; y: number }>,
  rightEdge: number,
): string {
  if (coords.length === 0) return "";
  let d = `M${coords[0].x},${coords[0].y}`;
  for (let i = 1; i < coords.length; i += 1) {
    d += ` H${coords[i].x} V${coords[i].y}`;
  }
  d += ` H${rightEdge}`;
  return d;
}

export default function OvernightCurveChart({
  points,
  previewPoints,
  disabled,
  onStageChange,
}: {
  points: SchedulePoint[];
  previewPoints?: SchedulePoint[] | null;
  disabled?: boolean;
  onStageChange?: (originalIndex: number, nextTime: string, nextLevel: number) => void;
}) {
  const width = 560;
  const height = 230;
  const plot = { left: 48, right: width - 20, top: 26, bottom: height - 34 };

  const svgRef = useRef<SVGSVGElement>(null);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [draggingIdx, setDraggingIdx] = useState<number | null>(null);
  const [nowMin, setNowMin] = useState(() => {
    const d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  });

  useEffect(() => {
    const timer = window.setInterval(() => {
      const d = new Date();
      setNowMin(d.getHours() * 60 + d.getMinutes());
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const toX = (mins: number) => {
    const bounded = Math.max(WINDOW_START, Math.min(WINDOW_END, mins));
    return plot.left + ((bounded - WINDOW_START) / (WINDOW_END - WINDOW_START)) * (plot.right - plot.left);
  };
  const toY = (lvl: number) =>
    plot.top + ((100 - clampLevel(lvl)) / 200) * (plot.bottom - plot.top);

  const indexed = points
    .map((point, originalIndex) => ({ point, originalIndex }))
    .filter((entry) => isPointValid(entry.point))
    .sort((a, b) => overnightMinutes(a.point.time) - overnightMinutes(b.point.time));

  const coords = indexed.map(({ point, originalIndex }) => ({
    x: toX(overnightMinutes(point.time)),
    y: toY(point.level),
    point,
    originalIndex,
  }));

  const previewCoords = (previewPoints ?? [])
    .filter(isPointValid)
    .sort((a, b) => overnightMinutes(a.time) - overnightMinutes(b.time))
    .map((point) => ({
      x: toX(overnightMinutes(point.time)),
      y: toY(point.level),
      point,
    }));

  const stepLine = buildStepPath(coords, plot.right);
  const previewLine = buildStepPath(previewCoords, plot.right);
  const zeroY = (plot.top + plot.bottom) / 2;
  const area = coords.length
    ? `${stepLine} L${plot.right},${zeroY} L${coords[0].x},${zeroY} Z`
    : "";

  // Live "Now" marker when inside the 18:00..12:00 overnight window.
  const inOvernightWindow = nowMin >= 18 * 60 || nowMin < 12 * 60;
  const nowOvernight = nowMin < 12 * 60 ? nowMin + 24 * 60 : nowMin;
  const nowX = inOvernightWindow ? toX(nowOvernight) : null;

  function dragToPoint(clientX: number, clientY: number, originalIndex: number) {
    if (!onStageChange || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const svgX = ((clientX - rect.left) / rect.width) * width;
    const svgY = ((clientY - rect.top) / rect.height) * height;

    const xRatio = Math.max(0, Math.min(1, (svgX - plot.left) / (plot.right - plot.left)));
    const rawMinutes = WINDOW_START + xRatio * (WINDOW_END - WINDOW_START);
    // Snap horizontal drag to 15-minute intervals.
    const snappedMinutes = Math.round(rawMinutes / 15) * 15;
    const nextTime = minutesToHHMM(Math.min(WINDOW_END - 15, Math.max(WINDOW_START, snappedMinutes)));

    const yRatio = Math.max(0, Math.min(1, (svgY - plot.top) / (plot.bottom - plot.top)));
    const nextLevel = clampLevel(Math.round(100 - yRatio * 200));

    onStageChange(originalIndex, nextTime, nextLevel);
  }

  function handlePointerDown(event: PointerEvent<SVGGElement>, originalIndex: number) {
    if (disabled || !onStageChange || previewPoints) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    setSelectedIndex(originalIndex);
    setDraggingIdx(originalIndex);
  }

  function handlePointerMove(event: PointerEvent<SVGGElement>, originalIndex: number) {
    if (draggingIdx !== originalIndex) return;
    dragToPoint(event.clientX, event.clientY, originalIndex);
  }

  function handlePointerUp(event: PointerEvent<SVGGElement>, originalIndex: number) {
    if (draggingIdx !== originalIndex) return;
    setDraggingIdx(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  const activeCoord =
    (selectedIndex !== null ? coords.find((c) => c.originalIndex === selectedIndex) : null) ??
    coords[0] ??
    null;

  if (coords.length === 0 && previewCoords.length === 0) {
    return (
      <div className="empty-state curve-chart-wrap">
        <p>Add a valid stage (HH:MM and level −100 to +100) to preview or drag the overnight curve.</p>
      </div>
    );
  }

  return (
    <div className="curve-chart-wrap">
      <svg
        ref={svgRef}
        className={`curve-chart ${draggingIdx !== null ? "is-dragging" : ""}`}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="Interactive overnight temperature step curve from 6 PM to noon. Drag stage points to adjust time and temperature."
      >
        <defs>
          <linearGradient id="curve-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--heat)" stopOpacity="0.22" />
            <stop offset="50%" stopColor="var(--violet)" stopOpacity="0.1" />
            <stop offset="100%" stopColor="var(--cool-2)" stopOpacity="0.1" />
          </linearGradient>
          <linearGradient id="curve-stroke" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--heat)" />
            <stop offset="50%" stopColor="var(--violet)" />
            <stop offset="100%" stopColor="var(--cool-2)" />
          </linearGradient>
        </defs>

        {/* Horizontal grid lines */}
        {[100, 0, -100].map((lvl) => {
          const y = toY(lvl);
          return (
            <g key={lvl}>
              <line
                x1={plot.left}
                y1={y}
                x2={plot.right}
                y2={y}
                stroke={lvl === 0 ? "var(--chart-axis)" : "var(--chart-grid)"}
              />
              <text x={8} y={y + 4} fill="var(--muted)" fontSize="12">
                {lvl > 0 ? `+${lvl}` : lvl}
              </text>
            </g>
          );
        })}

        {/* Vertical overnight hour markers: 9 PM, 12 AM, 3 AM, 6 AM, 9 AM */}
        {[21 * 60, 24 * 60, 27 * 60, 30 * 60, 33 * 60].map((mins) => {
          const x = toX(mins);
          return (
            <g key={mins}>
              <line
                x1={x}
                y1={plot.top}
                x2={x}
                y2={plot.bottom}
                stroke="var(--chart-grid)"
                strokeOpacity="0.55"
              />
              <text x={x} y={height - 10} textAnchor="middle" fill="var(--muted)" fontSize="11">
                {formatClock(minutesToHHMM(mins)).replace(":00", "")}
              </text>
            </g>
          );
        })}

        <line
          x1={plot.left}
          y1={zeroY}
          x2={plot.right}
          y2={zeroY}
          stroke="var(--chart-axis)"
          strokeDasharray="4 5"
        />

        {/* Current curve */}
        {area ? (
          <path d={area} fill="url(#curve-fill)" opacity={previewPoints ? 0.35 : 1} />
        ) : null}
        {stepLine ? (
          <path
            d={stepLine}
            fill="none"
            stroke="url(#curve-stroke)"
            strokeWidth="3"
            strokeLinejoin="round"
            opacity={previewPoints ? 0.35 : 1}
          />
        ) : null}

        {/* Preset preview overlay */}
        {previewLine ? (
          <g>
            <path
              d={previewLine}
              fill="none"
              stroke="var(--cool-2)"
              strokeWidth="3"
              strokeDasharray="6 4"
              strokeLinejoin="round"
            />
            {previewCoords.map((c, idx) => (
              <circle
                key={`preview-${idx}`}
                cx={c.x}
                cy={c.y}
                r={6}
                fill="var(--surface)"
                stroke="var(--cool-2)"
                strokeWidth="2.4"
              />
            ))}
          </g>
        ) : null}

        {/* Live "Now" vertical cursor */}
        {nowX !== null ? (
          <g className="curve-now-marker">
            <line
              x1={nowX}
              y1={plot.top - 4}
              x2={nowX}
              y2={plot.bottom}
              stroke="var(--cool)"
              strokeWidth="1.75"
              strokeDasharray="3 3"
            />
            <rect
              x={Math.min(width - 44, Math.max(plot.left, nowX - 18))}
              y={4}
              width="36"
              height="16"
              rx="8"
              fill="var(--cool)"
            />
            <text
              x={Math.min(width - 26, Math.max(plot.left + 18, nowX))}
              y={15}
              textAnchor="middle"
              fill="var(--bg-deep)"
              fontSize="10"
              fontWeight="700"
            >
              NOW
            </text>
          </g>
        ) : null}

        {/* Draggable stage handles */}
        {!previewPoints &&
          coords.map((c, index) => {
            const isSelected = activeCoord?.originalIndex === c.originalIndex;
            const isDragging = draggingIdx === c.originalIndex;
            const prev = index > 0 ? coords[index - 1] : null;
            const crowded = prev !== null && Math.abs(c.x - prev.x) < 76;
            const labelY =
              c.point.level < 0
                ? Math.min(plot.bottom - 4, c.y + (crowded ? 34 : 22))
                : Math.max(plot.top + 8, c.y - (crowded ? 26 : 14));
            return (
              <g
                key={c.point.id ?? `stage-${c.originalIndex}`}
                tabIndex={0}
                role="button"
                aria-label={`Drag or select ${formatClock(c.point.time)}: ${formatLevel(c.point.level)} ${c.point.label ?? ""}`}
                className={`curve-handle ${isDragging ? "dragging" : ""}`}
                onPointerDown={(event) => handlePointerDown(event, c.originalIndex)}
                onPointerMove={(event) => handlePointerMove(event, c.originalIndex)}
                onPointerUp={(event) => handlePointerUp(event, c.originalIndex)}
                onPointerCancel={(event) => handlePointerUp(event, c.originalIndex)}
                onMouseEnter={() => setSelectedIndex(c.originalIndex)}
                onFocus={() => setSelectedIndex(c.originalIndex)}
              >
                <circle cx={c.x} cy={c.y} r={20} fill="transparent" />
                {isSelected || isDragging ? (
                  <circle
                    cx={c.x}
                    cy={c.y}
                    r={12}
                    fill={curvePointColor(c.point.level)}
                    fillOpacity="0.18"
                  />
                ) : null}
                <circle
                  cx={c.x}
                  cy={c.y}
                  r={isDragging ? 8.5 : isSelected ? 7.5 : 6}
                  fill="var(--surface)"
                  stroke={curvePointColor(c.point.level)}
                  strokeWidth="2.5"
                />
                <text x={c.x} y={labelY} textAnchor="middle" fill="var(--text)" fontSize="12">
                  {formatClock(c.point.time)}
                </text>
              </g>
            );
          })}
      </svg>

      {activeCoord && !previewPoints ? (
        <div className="curve-chart-detail" aria-live="polite">
          <span>
            <strong>{formatClock(activeCoord.point.time)}</strong>
            {activeCoord.point.label ? ` · ${activeCoord.point.label}` : ""}
            <span className="muted"> · Drag point to adjust (15m / 1 lvl)</span>
          </span>
          <span>
            {formatLevel(activeCoord.point.level)} ({levelToF(activeCoord.point.level)}°F)
          </span>
        </div>
      ) : null}
    </div>
  );
}
