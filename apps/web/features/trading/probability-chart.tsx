"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AreaSeries, ColorType, createChart, type UTCTimestamp } from "lightweight-charts";
import { ChartNoAxesCombined } from "lucide-react";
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
      autoSize: true, height: 280,
      layout: { background: { type: ColorType.Solid, color: color("--trading-surface") }, textColor: color("--muted-foreground") },
      grid: { vertLines: { visible: false }, horzLines: { color: color("--chart-grid") } },
      rightPriceScale: { borderColor: color("--border") }, timeScale: { timeVisible: true, borderColor: color("--border") },
    });
    const series = chart.addSeries(AreaSeries, {
      lineColor: color("--chart-1"), topColor: `${color("--chart-1")}35`, bottomColor: `${color("--chart-1")}00`, lineWidth: 2,
      priceFormat: { type: "custom", formatter: (price: number) => `${price.toFixed(1)}%` },
    });
    series.setData([...points].sort(([a], [b]) => a - b).map(([time, value]) => ({ time: time as UTCTimestamp, value })));
    chart.timeScale().fitContent();
    chart.subscribeCrosshairMove(({ time, seriesData }) => {
      const point = seriesData.get(series);
      setHover(typeof time === "number" && point && "value" in point ? { value: point.value, time } : null);
    });
    return () => chart.remove();
  }, [colorScheme, end, history, span]);

  return <section className="overflow-hidden rounded-2xl border bg-trading-surface">
    <div className="flex flex-wrap items-end justify-between gap-3 px-4 pt-4 pb-2 sm:px-5">
      <div>
        <h2 className="text-sm font-semibold">YES probability</h2>
        <p className="mt-1 flex flex-wrap items-baseline gap-2"><span className="text-3xl font-semibold tracking-tight text-trading-yes tabular-nums">{percent(displayedPrice)}</span>
          {displayedPrice !== undefined && <span className="text-xs text-muted-foreground">{current === undefined ? "Last snapshot" : "Implied by current price"}</span>}
        </p>
      </div>
      {available.length > 1 && <div className="flex gap-0.5 rounded-lg bg-background p-1">{available.map(({ label, ms }) =>
        <Button key={label} size="xs" variant={span === ms ? "secondary" : "ghost"} aria-pressed={span === ms}
          onClick={() => { setSpan(ms); setHover(null); }}>{label}</Button>)}</div>}
    </div>
    {available.length ? <>
      <p className="h-6 px-4 pt-1 text-xs text-muted-foreground sm:px-5">{hover ? `${hover.value.toFixed(2)}% · ${new Date(hover.time * 1000).toLocaleString()}` : "Confirmed market snapshots"}</p>
      <div ref={host} className="h-[240px] w-full sm:h-[280px]" />
      <p className="px-4 py-2 text-[10px] text-muted-foreground sm:px-5"><a href="https://www.tradingview.com/lightweight-charts/" target="_blank" rel="noreferrer">Lightweight Charts by TradingView</a></p>
    </> : <div className="grid min-h-35 place-content-center justify-items-center gap-2 border-t px-4 text-center text-xs text-muted-foreground">
      <ChartNoAxesCombined className="size-6 text-primary" aria-hidden="true" />
      <p>Price history appears after two verified snapshots.</p>
    </div>}
  </section>;
}
