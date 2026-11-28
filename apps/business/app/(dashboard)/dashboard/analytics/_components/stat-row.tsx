"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, Info } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { EM_DASH } from "@/lib/analytics/format";
import type { Delta, StatValue, Widget } from "@/lib/analytics/types";
import { cn } from "@/lib/utils";
import { useEmpty } from "./empty-context";

/**
 * Colour says which way the figure moved, not whether that is good: mint up,
 * coral down. Metrics where a rise is not good news arrive with a neutral tone
 * and stay grey. The arrow and the label are always there, so the direction
 * survives a greyscale print.
 */
function DeltaChip({ delta }: { delta: Delta }) {
  const Icon = delta.direction === "up" ? ArrowUp : ArrowDown;
  const tone =
    delta.tone === "neutral"
      ? "[--tone:var(--state-neutral)]"
      : delta.direction === "up"
        ? "[--tone:var(--state-positive)]"
        : "[--tone:var(--state-stopped)]";
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 rounded-full bg-[color-mix(in_oklch,var(--tone)_14%,transparent)] px-1.5 py-0.5 font-medium text-(--tone) text-xs tabular-nums",
        tone,
      )}
    >
      <Icon className="size-3 shrink-0" aria-hidden />
      {delta.label}
    </span>
  );
}

interface StatProps {
  label: string;
  widget: Widget<StatValue>;
  format: (value: number | null) => string;
  /** The definition, behind the info icon. */
  info?: string;
  /** A second line under the figure, e.g. "38% of bookings". */
  note?: ReactNode;
  href?: string;
  hrefLabel?: string;
}

/**
 * One number: a large figure, a small label, a delta pill when there is one.
 * Before the first booking it reads zero, with nothing beside it.
 */
export function Stat({ label, widget, format, info, note, href, hrefLabel }: StatProps) {
  const empty = useEmpty();
  const zeroed = empty !== null && empty.variant !== "filtered";
  const stat = widget.ok ? widget.value : null;
  return (
    <div className="-mt-px -ml-px min-w-0 flex-1 basis-40 border-t border-l px-5 pt-4 pb-5">
      <dt className="flex items-center gap-1 text-muted-foreground text-sm">
        {label}
        {info ? (
          <Tooltip>
            <TooltipTrigger
              className="transition-colors hover:text-foreground focus-visible:text-foreground"
              aria-label={`What ${label} means`}
            >
              <Info className="size-3" />
            </TooltipTrigger>
            <TooltipContent className="max-w-64">{info}</TooltipContent>
          </Tooltip>
        ) : null}
      </dt>
      <dd className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-semibold text-3xl tabular-nums leading-none tracking-tight">
          {zeroed ? format(0) : stat ? format(stat.value) : EM_DASH}
        </span>
        {stat?.delta && !zeroed ? <DeltaChip delta={stat.delta} /> : null}
      </dd>
      {note && !zeroed ? <p className="mt-1.5 text-muted-foreground text-xs">{note}</p> : null}
      {href && hrefLabel && !zeroed ? (
        <Link href={href} className="mt-1.5 inline-block text-muted-foreground text-xs underline underline-offset-4 hover:text-foreground">
          {hrefLabel}
        </Link>
      ) : null}
    </div>
  );
}

/**
 * The page's figures as one raised strip, like the overview's: hairlines
 * between the cells (each cell draws its top and left edge, and the strip
 * clips the outer ones, so any wrap stays tidy) and the spectrum hairline on
 * top as the view's one bit of light.
 */
export function StatRow({ children }: { children: ReactNode }) {
  return (
    <div className="px-4 lg:px-6">
      <div className="relative overflow-hidden rounded-xl border bg-card">
        <div aria-hidden className="spectrum-hairline absolute inset-x-[8%] top-0 z-10" />
        <dl className="flex flex-wrap">{children}</dl>
      </div>
    </div>
  );
}
