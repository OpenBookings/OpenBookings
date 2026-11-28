"use client";

import { useId } from "react";
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip } from "@/components/ui/chart";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { isDashedCopy, lineRows, MIN_CHART_POINTS } from "@/lib/analytics/chart-data";
import { EM_DASH, trendSentence } from "@/lib/analytics/format";
import type { Point } from "@/lib/analytics/types";
import { SeriesLegend, type TooltipSeries, ValueTooltip } from "./value-tooltip";

interface TimeLineProps {
  points: Point[];
  /** Names the measure in the tooltip and the accessible summary. */
  label: string;
  /** Names the comparison line, e.g. "Previous period". */
  compareLabel: string;
  format: (value: number) => string;
}

/**
 * Straight segments over a soft glow, a whole-unit axis, an optional grey
 * comparison line, and a dashed tail over any bucket that is not finished. Under seven points it is
 * a table: a line through three points claims a trend that is not there.
 */
export function TimeLine({ points, label, compareLabel, format }: TimeLineProps) {
  const fill = `line-${useId().replace(/:/g, "")}`;
  const hasCompare = points.some((p) => p.compare !== null);
  const show = (value: number | null) => (value === null ? EM_DASH : format(value));

  if (points.length < MIN_CHART_POINTS) {
    return (
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Period</TableHead>
            <TableHead className="text-right">{label}</TableHead>
            {hasCompare ? <TableHead className="text-right">{compareLabel}</TableHead> : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {points.map((p) => (
            <TableRow key={p.bucket}>
              <TableCell>
                {p.label}
                {p.incomplete ? <span className="text-muted-foreground"> (partial)</span> : null}
              </TableCell>
              <TableCell className="text-right tabular-nums">{show(p.value)}</TableCell>
              {hasCompare ? <TableCell className="text-right tabular-nums">{show(p.compare)}</TableCell> : null}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    );
  }

  const hasIncomplete = points.some((p) => p.incomplete);
  const series: TooltipSeries[] = [
    { key: "solid", name: label, color: "var(--chart-glow)" },
    { key: "dashed", name: `${label}, not finished`, color: "var(--chart-glow)", dashed: true },
    { key: "compare", name: compareLabel, color: "var(--muted-foreground)" },
  ];
  const legend = series.filter(
    (s) => s.key === "solid" || (s.key === "compare" && hasCompare) || (s.key === "dashed" && hasIncomplete),
  );

  return (
    <div>
      <ChartContainer
        config={{
          solid: { label: series[0]!.name, color: "var(--chart-glow)" },
          dashed: { label: series[1]!.name, color: "var(--chart-glow)" },
          compare: { label: compareLabel, color: "var(--muted-foreground)" },
        }}
        className="aspect-auto h-64 w-full"
        role="img"
        // Built from this chart's own numbers, so it cannot go stale when the period changes.
        aria-label={trendSentence(label, points, format)}
      >
        <AreaChart data={lineRows(points)} margin={{ top: 8, right: 8, bottom: 0, left: 4 }}>
          <defs>
            <linearGradient id={fill} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--chart-glow)" stopOpacity={0.3} />
              <stop offset="100%" stopColor="var(--chart-1)" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} strokeDasharray="3 4" />
          <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} />
          <YAxis
            tickLine={false}
            axisLine={false}
            tickMargin={8}
            width={64}
            tickFormatter={(value: number) => format(value)}
          />
          <ChartTooltip
            cursor={{ stroke: "var(--muted-foreground)", strokeOpacity: 0.4, strokeWidth: 1 }}
            content={(props) => (
              <ValueTooltip
                {...props}
                series={series}
                format={format}
                skip={isDashedCopy}
              />
            )}
          />
          {hasCompare ? (
            <Area
              dataKey="compare"
              type="linear"
              stroke="var(--color-compare)"
              strokeOpacity={0.6}
              strokeWidth={1.5}
              fill="none"
              dot={false}
              activeDot={false}
              isAnimationActive={false}
            />
          ) : null}
          <Area
            dataKey="solid"
            type="linear"
            stroke="var(--color-solid)"
            strokeWidth={2}
            fill={`url(#${fill})`}
            dot={false}
            activeDot={{ r: 4, fill: "var(--chart-glow)", stroke: "var(--card)", strokeWidth: 2 }}
            isAnimationActive={false}
          />
          <Area
            dataKey="dashed"
            type="linear"
            stroke="var(--color-dashed)"
            strokeWidth={2}
            strokeDasharray="4 4"
            fill={`url(#${fill})`}
            dot={false}
            activeDot={{ r: 4, fill: "var(--chart-glow)", stroke: "var(--card)", strokeWidth: 2 }}
            isAnimationActive={false}
          />
        </AreaChart>
      </ChartContainer>
      {legend.length > 1 ? <SeriesLegend series={legend} /> : null}
    </div>
  );
}
