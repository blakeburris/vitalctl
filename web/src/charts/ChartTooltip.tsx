import { useLayoutEffect, useRef } from "react";

interface TooltipEntry {
  name?: string;
  value?: number | string | null;
  color?: string;
}

export default function ChartTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: TooltipEntry[];
  label?: string | number;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const node = ref.current;
    if (!active || !node) return;
    const wrapper = node.closest(".recharts-tooltip-wrapper") as HTMLElement | null;
    if (!wrapper) return;

    wrapper.style.marginLeft = "0px";
    wrapper.style.marginTop = "0px";
    const rect = node.getBoundingClientRect();
    const pad = 10;
    let dx = 0;
    let dy = 0;
    if (rect.right > window.innerWidth - pad) dx = window.innerWidth - pad - rect.right;
    if (rect.left + dx < pad) dx = pad - rect.left;
    if (rect.top < pad) dy = pad - rect.top;
    if (rect.bottom + dy > window.innerHeight - pad) dy = window.innerHeight - pad - rect.bottom;
    wrapper.style.marginLeft = `${dx}px`;
    wrapper.style.marginTop = `${dy}px`;
  });

  if (!active || !payload?.length) return null;

  return (
    <div className="chart-tooltip" ref={ref}>
      <div className="chart-tooltip-label">{label}</div>
      <ul>
        {payload.map((entry) => (
          <li key={String(entry.name)}>
            <span className="chart-tooltip-swatch" style={{ background: entry.color ?? "#e8edf5" }} />
            <span className="chart-tooltip-name">{entry.name}</span>
            <strong>{entry.value ?? "—"}</strong>
          </li>
        ))}
      </ul>
    </div>
  );
}
