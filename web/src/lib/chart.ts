import type { PricePoint } from "@price-tracker/shared";

export interface Box { left: number; right: number; top: number; bottom: number }
export interface Dot { x: number; y: number; time: number; price: number }

/** Round tick values (1, 2, 2.5 or 5 times a power of ten) that enclose min..max. */
export function niceTicks(min: number, max: number, count = 4): number[] {
  if (min === max) {
    const pad = Math.max(1, Math.round(Math.abs(min) * 0.1));
    min = Math.max(0, min - pad);
    max += pad;
  }
  const rough = (max - min) / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(1, ([1, 2, 2.5, 5, 10].find((m) => m * power >= rough) ?? 10) * power);
  const ticks: number[] = [];
  for (let i = Math.floor(min / step); ; i++) {
    ticks.push(Math.round(i * step));
    if (i * step >= max) return ticks;
  }
}

export function scale(domain: [number, number], range: [number, number]): (v: number) => number {
  const span = domain[1] - domain[0];
  return (v) => (span === 0 ? range[0] : range[0] + ((v - domain[0]) / span) * (range[1] - range[0]));
}

export function layout(history: PricePoint[], target: number | null, until: number, box: Box) {
  const prices = history.map((p) => p.price);
  if (target !== null) prices.push(target);
  const ticks = niceTicks(Math.min(...prices), Math.max(...prices));
  const start = Date.parse(history[0]!.checkedAt);
  const end = Math.max(until, Date.parse(history.at(-1)!.checkedAt), start + 1);
  const x = scale([start, end], [box.left, box.right]);
  const y = scale([ticks[0]!, ticks.at(-1)!], [box.bottom, box.top]);
  const dots: Dot[] = history.map((p) => {
    const time = Date.parse(p.checkedAt);
    return { x: x(time), y: y(p.price), time, price: p.price };
  });
  return { ticks, x, y, start, end, dots, path: stepPath(dots, box.right) };
}

/** A price holds until the next one replaces it, so the line moves sideways, then up or down. */
export function stepPath(dots: Dot[], right: number): string {
  const r = (n: number) => Math.round(n * 10) / 10;
  return dots.map((d, i) => (i ? `H${r(d.x)}V${r(d.y)}` : `M${r(d.x)},${r(d.y)}`)).join("") + `H${r(right)}`;
}

/** Index of the price in effect at x. */
export function indexAt(dots: Dot[], x: number): number {
  return Math.max(0, dots.findLastIndex((d) => d.x <= x));
}
