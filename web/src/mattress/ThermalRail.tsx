import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { clampLevel, formatLevel, levelToF } from "../api";

const TICKS = [-100, -75, -50, -25, 0, 25, 50, 75, 100];

export default function ThermalRail({
  level,
  powered,
  disabled,
  labelledBy,
  onDragStart,
  onPreview,
  onCommit,
}: {
  level: number;
  powered: boolean;
  disabled: boolean;
  labelledBy: string;
  onDragStart?: () => void;
  onPreview: (next: number) => void;
  onCommit: (next: number) => void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);

  const clamped = clampLevel(level);
  const pct = ((clamped + 100) / 200) * 100;
  const intensity = powered || dragging ? Math.min(1, Math.abs(clamped) / 100) : 0;
  const tone = clamped <= -8 ? "cool" : clamped >= 8 ? "warm" : "neutral";

  const fillLeft = clamped < 0 ? pct : 50;
  const fillWidth = Math.abs(pct - 50);

  function valueFromClientX(clientX: number): number {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return clamped;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return clampLevel(-100 + ratio * 200);
  }

  function handlePointerDown(event: PointerEvent<HTMLDivElement>) {
    if (disabled) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
    onDragStart?.();
    const next = valueFromClientX(event.clientX);
    onPreview(next);
  }

  function handlePointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!dragging || disabled) return;
    const next = valueFromClientX(event.clientX);
    onPreview(next);
  }

  function handlePointerUp(event: PointerEvent<HTMLDivElement>) {
    if (!dragging) return;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    const next = valueFromClientX(event.clientX);
    onCommit(next);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (disabled) return;
    let delta = 0;
    let target: number | null = null;
    switch (event.key) {
      case "ArrowLeft":
      case "ArrowDown":
        delta = -2;
        break;
      case "ArrowRight":
      case "ArrowUp":
        delta = 2;
        break;
      case "PageDown":
        delta = -10;
        break;
      case "PageUp":
        delta = 10;
        break;
      case "Home":
        target = -100;
        break;
      case "End":
        target = 100;
        break;
      default:
        return;
    }
    event.preventDefault();
    const next = clampLevel(target !== null ? target : clamped + delta);
    onPreview(next);
    onCommit(next);
  }

  return (
    <div
      className={`thermal-rail-shell tone-${tone} ${dragging ? "is-dragging" : ""} ${
        disabled ? "is-disabled" : ""
      }`}
      style={{ "--thermal-intensity": intensity.toFixed(2) } as React.CSSProperties}
    >
      <div
        ref={trackRef}
        className="thermal-rail"
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-labelledby={labelledBy}
        aria-valuemin={-100}
        aria-valuemax={100}
        aria-valuenow={clamped}
        aria-valuetext={`${formatLevel(clamped)}, approximately ${levelToF(clamped)}°F`}
        aria-disabled={disabled}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onKeyDown={handleKeyDown}
      >
        <div className="thermal-rail-aura" aria-hidden="true" />
        <div className="thermal-rail-groove" aria-hidden="true">
          <div className="thermal-rail-center" />
          <div
            className={`thermal-rail-fill tone-${tone}`}
            style={{ left: `${fillLeft}%`, width: `${fillWidth}%` }}
          />
          <div className="thermal-rail-ticks">
            {TICKS.map((tick) => {
              const left = ((tick + 100) / 200) * 100;
              const major = tick % 50 === 0;
              return (
                <span
                  key={tick}
                  className={major ? "tick major" : "tick"}
                  style={{ left: `${left}%` }}
                />
              );
            })}
          </div>
        </div>
        <div className={`thermal-rail-thumb tone-${tone}`} style={{ left: `${pct}%` }}>
          <span className="thermal-rail-thumb-pip" />
        </div>
      </div>
      <div className="slider-scale">
        <span>Cool −100</span>
        <span>Neutral 0</span>
        <span>Warm +100</span>
      </div>
    </div>
  );
}
