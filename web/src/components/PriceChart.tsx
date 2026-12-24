import type { PricePoint } from "@price-tracker/shared";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { indexAt, layout } from "../lib/chart";
import { formatDate, formatDateTime } from "../lib/format";
import { formatAxis, formatMoney } from "../lib/money";

const HEIGHT = 300;

interface Props { history: PricePoint[]; currency: string; target: number | null; until: string }

export function PriceChart({ history, currency, target, until }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [active, setActive] = useState<number | null>(null);

  useEffect(() => {
    if (!wrap.current || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => entry && setWidth(Math.max(240, entry.contentRect.width)));
    observer.observe(wrap.current);
    return () => observer.disconnect();
  }, []);

  if (history.length === 0) return <p>No prices recorded yet. Use Check now to record the first one.</p>;

  const measure = layout(history, target, Date.parse(until), { left: 0, right: 1, top: 0, bottom: 1 });
  const labels = measure.ticks.map((t) => formatAxis(t, currency));
  const box = { left: Math.max(...labels.map((l) => l.length)) * 7.5 + 12, right: width - 8, top: 16, bottom: HEIGHT - 32 };
  const { ticks, x, y, start, end, dots, path } = layout(history, target, Date.parse(until), box);
  const last = dots.length - 1;
  const selected = active === null ? null : dots[Math.min(active, last)]!;
  const targetY = target === null ? null : y(target);

  // Short histories would repeat the same day along the axis.
  const wanted = width < 480 ? 3 : 5;
  const times = Array.from({ length: wanted }, (_, i) => start + ((end - start) * i) / (wanted - 1));
  const dates = times
    .map((time) => ({ time, label: formatDate(time).replace(/ \d{4}$/, "") }))
    .filter((d, i, all) => i === 0 || d.label !== all[i - 1]!.label);

  function onKeyDown(e: KeyboardEvent) {
    const at = active ?? last;
    const next = { ArrowLeft: at - 1, ArrowDown: at - 1, ArrowRight: at + 1, ArrowUp: at + 1, Home: 0, End: last }[e.key];
    if (e.key === "Escape") setActive(null);
    if (next === undefined) return;
    e.preventDefault();
    setActive(Math.min(last, Math.max(0, next)));
  }

  function onPointer(e: PointerEvent<SVGSVGElement>) {
    setActive(indexAt(dots, e.clientX - e.currentTarget.getBoundingClientRect().left));
  }

  const describe = (i: number) => `${formatMoney(dots[i]!.price, currency)} on ${formatDateTime(dots[i]!.time)}`;

  return (
    <div className="chart" ref={wrap}>
      <svg
        width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`}
        role="slider" tabIndex={0} aria-label="Price history. Use the arrow keys to move between prices."
        aria-valuemin={1} aria-valuemax={dots.length} aria-valuenow={(active ?? last) + 1} aria-valuetext={describe(Math.min(active ?? last, last))}
        onKeyDown={onKeyDown} onFocus={(e) => e.currentTarget.matches(":focus-visible") && setActive(last)} onBlur={() => setActive(null)}
        onPointerMove={onPointer} onPointerDown={onPointer} onPointerLeave={() => setActive(null)}
      >
        {ticks.map((t, i) => (
          <g key={t}>
            <line className="grid" x1={box.left} x2={box.right} y1={y(t)} y2={y(t)} />
            <text className="tick" x={box.left - 8} y={y(t)} dy="0.32em" textAnchor="end">{labels[i]}</text>
          </g>
        ))}
        {dates.map((d, i) => (
          <text key={d.time} className="tick" x={x(d.time)} y={HEIGHT - 8}
            textAnchor={i === 0 ? "start" : d.time === end ? "end" : "middle"}>{d.label}</text>
        ))}
        {targetY !== null && (
          <g>
            <line className="target-line" x1={box.left} x2={box.right} y1={targetY} y2={targetY} />
            <text className="target-label" x={box.left + 6} y={targetY > box.top + 20 ? targetY - 6 : targetY + 16}>Target</text>
          </g>
        )}
        <path className="line" d={path} />
        {selected ? (
          <g>
            <line className="cursor" x1={selected.x} x2={selected.x} y1={box.top} y2={box.bottom} />
            <circle className="dot" cx={selected.x} cy={selected.y} r="5" />
          </g>
        ) : (
          <circle className="dot" cx={box.right} cy={dots[last]!.y} r="5" />
        )}
      </svg>
      {selected && (
        <div className="tooltip" aria-hidden="true" style={{ left: Math.min(width - 75, Math.max(75, selected.x)), top: selected.y > 90 ? selected.y - 68 : selected.y + 14 }}>
          <strong>{formatMoney(selected.price, currency)}</strong>
          <span>{formatDateTime(selected.time)}</span>
        </div>
      )}
    </div>
  );
}
