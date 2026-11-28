"use client";

import { useId } from "react";
import { Bar as BarMark, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip } from "@/components/ui/chart";
import type { Bar } from "@/lib/analytics/types";
import { ValueTooltip } from "./value-tooltip";

interface BarsProps {
  rows: Bar[];
  label: string;
  format: (value: number) => string;
  /** The accessible summary. Built by the caller, which knows what the bars mean. */
  summary: string;
}

/**
 * Vertical bars over ordered buckets, in the order given. Never sorted. Each
 * bar fades gently toward the baseline and turns a shade lighter under the
 * pointer.
 */
export function Bars({ rows, label, format, summary }: BarsProps) {
  const fill = `bars-${useId().replace(/:/g, "")}`;
  return (
    <ChartContainer
      config={{ value: { label, color: "var(--chart-1)" } }}
      className="aspect-auto h-56 w-full"
      role="img"
      aria-label={summary}
    >
      <BarChart data={rows} margin={{ top: 8, right: 4, bottom: 0, left: 4 }} barCategoryGap="20%">
        <defs>
          <linearGradient id={fill} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--chart-1)" />
            <stop offset="100%" stopColor="var(--chart-1)" stopOpacity={0.6} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} strokeDasharray="3 4" />
        {/* Every bucket where it fits; on a phone, labels that would collide are skipped (the tooltip names each bar). */}
        <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} interval="preserveStartEnd" minTickGap={6} />
        <YAxis
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          width={44}
          allowDecimals={false}
          tickFormatter={(value: number) => format(value)}
        />
        <ChartTooltip
          cursor={{ fill: "var(--foreground)", fillOpacity: 0.04, stroke: "none" }}
          content={(props) => (
            <ValueTooltip {...props} series={[{ key: "value", name: label, color: "var(--chart-1)" }]} format={format} />
          )}
        />
        <BarMark
          dataKey="value"
          fill={`url(#${fill})`}
          radius={[4, 4, 0, 0]}
          maxBarSize={56}
          activeBar={{ fill: "var(--chart-glow)" }}
          isAnimationActive={false}
        />
      </BarChart>
    </ChartContainer>
  );
}
