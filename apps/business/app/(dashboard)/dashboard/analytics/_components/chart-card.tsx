"use client";

import type { ReactNode } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { declinedMessage, isEmptySample } from "@/lib/analytics/chart-data";
import type { Basis, Widget } from "@/lib/analytics/types";
import { cn } from "@/lib/utils";
import { useEmpty } from "./empty-context";

const BASIS_LABELS: Record<Basis, string> = {
  booking: "By booking date",
  stay: "By stay date",
};

interface ChartCardProps<T> {
  title: string;
  basis: Basis;
  /** Replaces the basis line when the card has its own window ("From today"). */
  note?: string;
  widget: Widget<T>;
  /** Shown when the widget rendered over an empty sample. */
  emptyMessage?: string;
  /** Overrides the unit in the "needs at least" message. */
  sampleUnit?: string;
  /** A control in the header, e.g. a dimension toggle. */
  action?: ReactNode;
  className?: string;
  children: (value: T) => ReactNode;
}

/** A quiet centred line where a chart would be, so paired cards keep one height. */
function Placeholder({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-40 flex-1 flex-col items-center justify-center gap-3 rounded-lg bg-accent/50 px-4 text-center text-muted-foreground text-sm">
      {children}
    </div>
  );
}

/**
 * One chart or table: a title, one short line saying which date it counts by
 * (the period is in the page header, once), and the three ways a widget
 * declines to draw itself. A widget waiting for enough data shows how far it
 * has come. On an empty page the card keeps its place and its header, so the
 * page has the same shape empty as filled; the reason is given once, above
 * the grid.
 */
export function ChartCard<T>({
  title,
  basis,
  note,
  widget,
  emptyMessage = "No bookings in this period",
  sampleUnit,
  action,
  className,
  children,
}: ChartCardProps<T>) {
  const empty = useEmpty();
  // Before the first booking: an empty plot with its zero line. In an empty period: a word.
  const neverBooked = empty !== null && empty.variant !== "filtered";
  const emptyPeriod = empty?.variant === "filtered" && isEmptySample(widget);

  return (
    <Card className={cn("min-w-0 gap-4", className)}>
      <CardHeader className="flex flex-row items-start justify-between gap-3">
        <div className="min-w-0">
          <CardTitle className="font-medium text-sm">{title}</CardTitle>
          <CardDescription className="text-xs">{note ?? BASIS_LABELS[basis]}</CardDescription>
        </div>
        {action}
      </CardHeader>
      <CardContent className="flex flex-1 flex-col">
        {neverBooked ? (
          <div className="h-40 border-b border-l" />
        ) : emptyPeriod ? (
          <Placeholder>Nothing in this period</Placeholder>
        ) : isEmptySample(widget) ? (
          <Placeholder>{emptyMessage}</Placeholder>
        ) : !widget.ok && widget.reason === "below-minimum" ? (
          <Placeholder>
            <span>{declinedMessage(widget, sampleUnit)}</span>
            <span className="h-1.5 w-32 overflow-hidden rounded-full bg-accent" aria-hidden>
              <span
                className="block h-full rounded-full bg-linear-to-r from-chart-1/60 to-chart-glow"
                style={{ width: `${Math.min(100, (widget.have / Math.max(1, widget.needed)) * 100)}%` }}
              />
            </span>
          </Placeholder>
        ) : !widget.ok ? (
          <Placeholder>{declinedMessage(widget, sampleUnit)}</Placeholder>
        ) : (
          children(widget.value)
        )}
      </CardContent>
    </Card>
  );
}

export const WIDE = "@4xl/main:col-span-2";

/**
 * One or two columns of rows. Cards in a row stretch to one height. Add `WIDE`
 * to span both; each page pairs its cards so no card sits alone on half a row.
 * On an empty period the message comes first and the cards follow.
 */
export function WidgetGrid({ children }: { children: ReactNode }) {
  const empty = useEmpty();
  return (
    <div className="grid gap-4 px-4 lg:px-6 @4xl/main:grid-cols-2">
      {empty?.panel ? <div className={cn("min-w-0", WIDE)}>{empty.panel}</div> : null}
      {children}
    </div>
  );
}
