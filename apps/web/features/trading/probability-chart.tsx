"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ColorType, LineSeries, createChart, type UTCTimestamp } from "lightweight-charts";
import { Button } from "@/components/ui/button";
import { getColorScheme, subscribeToTheme } from "@/lib/theme";
import type { PriceSample } from "./market-data";
import { percent } from "./trade-panel";

const ranges = [
  { label: "15m", ms: 900_000 }, { label: "1h", ms: 3_600_000 },
  { label: "24h", ms: 86_400_000 }, { label: "7d", ms: 604_800_000 }, { label: "All", ms: Infinity },
];

export function ProbabilityChart({ history, current }: { history: PriceSample[]; current?: number }) {
  const colorScheme = useSyncExternalStore(subscribeToTheme, getColorScheme, () => "dark");
  const host = useRef<HTMLDivElement>(null);
  const [span, setSpan] = useState(Infinity);
  const [hover, setHover] = useState<{ value: number; time: number } | null>(null);
  const end = history.length ? Date.parse(history[history.length - 1]!.capturedAtUtc) : 0;
  const available = ranges.filter(({ ms }) => new Set(history.map((sample) => Date.parse(sample.capturedAtUtc))
    .filter((time) => time >= end - ms).map((time) => Math.floor(time / 1000))).size >= 2);
  const displayedPrice = current ?? history.at(-1)?.yesPriceBps;
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const points = new Map<number, number>();
    for (const sample of history) {
      const time = Date.parse(sample.capturedAtUtc);
      if (time >= end - span) points.set(Math.floor(time / 1000), sample.yesPriceBps / 100);
    }
    if (points.size < 2) return;
    const palette = getComputedStyle(element);
    const color = (token: string) => palette.getPropertyValue(token).trim();
    const chart = createChart(element, {
      autoSize: true, height: 232,
      layout: { background: { type: ColorType.Solid, color: color("--trading-surface") }, textColor: color("--muted-foreground") },
      grid: { vertLines: { color: color("--chart-grid") }, horzLines: { color: color("--chart-grid") } },
      rightPriceScale: { borderColor: color("--border") }, timeScale: { timeVisible: true, borderColor: color("--border") },
    });
    const series = chart.addSeries(LineSeries, { color: color("--chart-1"), lineWidth: 2, priceFormat: { type: "custom", formatter: (price: number) => `${price.toFixed(1)}%` } });
    series.setData([...points].sort(([a], [b]) => a - b).map(([time, value]) => ({ time: time as UTCTimestamp, value })));
    chart.timeScale().fitContent();
    chart.subscribeCrosshairMove(({ time, seriesData }) => {
      const point = seriesData.get(series);
      setHover(typeof time === "number" && point && "value" in point ? { value: point.value, time } : null);
    });
    return () => chart.remove();
  }, [colorScheme, end, history, span]);

  return <section className="rounded-md border bg-trading-surface">
    <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2.5">
      <div><h2 className="text-sm font-semibold">YES price history</h2><p className="mt-0.5 text-xs text-muted-foreground">{current === undefined ? "Last snapshot" : "Current implied probability"} · {percent(displayedPrice)}</p></div>
      {available.length > 1 && <div className="flex gap-0.5">{available.map(({ label, ms }) =>
        <Button key={label} size="xs" variant={span === ms ? "secondary" : "ghost"} aria-pressed={span === ms} onClick={() => setSpan(ms)}>{label}</Button>)}</div>}
    </div>
    {available.length ? <>
      <p className="h-6 px-3 pt-1 text-xs text-muted-foreground">{hover ? `${hover.value.toFixed(2)}% · ${new Date(hover.time * 1000).toLocaleString()}` : "Confirmed market snapshots"}</p>
      <div ref={host} className="h-[232px] w-full" />
      <p className="px-3 py-1.5 text-[10px] text-muted-foreground"><a href="https://www.tradingview.com/lightweight-charts/" target="_blank" rel="noreferrer">Lightweight Charts by TradingView</a></p>
    </> : <p className="px-3 py-9 text-center text-xs text-muted-foreground">Price history appears after at least two verified snapshots.</p>}
  </section>;
}
