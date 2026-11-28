"use client";

import { cn } from "@/lib/utils";

export interface TooltipSeries {
  /** The dataKey in the chart's rows. */
  key: string;
  name: string;
  /** The swatch: the series colour, as the mark draws it. */
  color: string;
  /** Drawn as a dashed swatch (a comparison or an unfinished bucket). */
  dashed?: boolean;
}

type Row = Record<string, unknown>;

interface ValueTooltipProps {
  active?: boolean;
  payload?: ReadonlyArray<{ dataKey?: unknown; value?: unknown; payload?: unknown }>;
  label?: unknown;
  series: TooltipSeries[];
  format: (value: number) => string;
  /** Leave a series out for this row, e.g. the dashed copy where it meets the solid line. */
  skip?: (key: string, row: Row) => boolean;
}

/**
 * The hover card for every analytics chart: the bucket on top, then one line
 * per series with its swatch, its name and its value. Values stay in the text
 * colour; the swatch carries the identity.
 */
export function ValueTooltip({ active, payload, label, series, format, skip }: ValueTooltipProps) {
  if (!active || !payload?.length) return null;
  const lines = payload.flatMap((item) => {
    const key = String(item.dataKey);
    const s = series.find((candidate) => candidate.key === key);
    if (!s || item.value === null || item.value === undefined) return [];
    if (skip?.(key, (item.payload ?? {}) as Row)) return [];
    return [{ s, value: Number(item.value) }];
  });
  if (lines.length === 0) return null;

  return (
    <div className="min-w-36 rounded-lg border bg-popover px-3 py-2 text-xs shadow-lg">
      <p className="mb-1.5 font-medium text-foreground">{String(label ?? "")}</p>
      <div className="grid gap-1">
        {lines.map(({ s, value }) => (
          <div key={s.key} className="flex items-center gap-2">
            <span
              aria-hidden
              className={cn("size-2.5 shrink-0 rounded-sm", s.dashed && "border border-dashed")}
              style={s.dashed ? { borderColor: s.color } : { backgroundColor: s.color }}
            />
            <span className="text-muted-foreground">{s.name}</span>
            <span className="ml-auto pl-4 font-medium text-foreground tabular-nums">{format(value)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** A row of swatches under a chart with two or more series. */
export function SeriesLegend({ series }: { series: TooltipSeries[] }) {
  return (
    <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground text-xs">
      {series.map((s) => (
        <li key={s.key} className="flex items-center gap-1.5">
          <span
            aria-hidden
            className={cn("h-0.5 w-3.5 shrink-0 rounded-full", s.dashed && "h-0 border-t-2 border-dashed")}
            style={s.dashed ? { borderColor: s.color } : { backgroundColor: s.color }}
          />
          {s.name}
        </li>
      ))}
    </ul>
  );
}
