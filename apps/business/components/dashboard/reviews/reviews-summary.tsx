import { ListFilter } from "lucide-react";
import type { ReviewBand } from "@openbookings/pricing";
import type { ReviewSummary } from "@/lib/reviews/shape";
import { cn } from "@/lib/utils";

function names(list: string[]): string {
  if (list.length <= 2) return list.join(" and ");
  return `${list.slice(0, 2).join(", ")} and ${list.length - 2} more`;
}

/**
 * The page's figures as one raised strip, like the overview's: the average
 * guests see, the score words (which double as the score filter), and what
 * waits for a reply. The spectrum hairline on top is the view's one bit of light.
 */
export function ReviewsSummary({
  summary,
  band,
  onBand,
}: {
  summary: ReviewSummary;
  band: ReviewBand | "all";
  onBand: (band: ReviewBand | "all") => void;
}) {
  const top = Math.max(1, ...summary.bands.map((b) => b.count));

  return (
    <div className="px-4 lg:px-6">
      <div className="relative grid overflow-hidden rounded-xl border bg-card sm:grid-cols-[auto_1fr] xl:grid-cols-[auto_1fr_auto]">
        <div aria-hidden className="spectrum-hairline absolute inset-x-[8%] top-0" />

        <div className="flex items-center gap-3.5 px-5 py-4">
          {summary.average !== null ? (
            <>
              <span className="font-serif text-4xl leading-none tabular-nums">{summary.average.toFixed(1)}</span>
              <span className="flex flex-col">
                <span className="text-sm font-semibold">{summary.band}</span>
                <span className="text-xs text-muted-foreground">
                  {summary.recentCount === 1 ? "1 review" : `${summary.recentCount} reviews`} · last 24 months
                </span>
              </span>
            </>
          ) : (
            <span className="flex flex-col">
              <span className="text-sm font-semibold">
                {summary.recentCount === 1 ? "1 review" : `${summary.recentCount} reviews`}
              </span>
              <span className="text-xs text-muted-foreground">Your average shows from 3 reviews.</span>
            </span>
          )}
          {summary.waiting > 0 ? (
            <span className="ml-auto flex items-center gap-1.5 text-xs font-medium xl:hidden">
              <span aria-hidden className="size-1.5 rounded-full bg-state-attention" />
              {summary.waiting} waiting
            </span>
          ) : null}
        </div>

        <div className="flex min-w-0 flex-col gap-1 border-t px-3 py-2.5 sm:border-t-0 sm:border-l">
          <span className="flex items-center gap-1.5 px-2 text-[11px] text-muted-foreground">
            <ListFilter aria-hidden className="size-3" />
            Filter by score
          </span>
          <div className="flex gap-1 sm:gap-1.5" role="group" aria-label="Filter by score">
            {summary.bands.map((b) => {
              const active = band === b.id;
              return (
                <button
                  key={b.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onBand(active ? "all" : b.id)}
                  className={cn(
                    "flex min-w-0 flex-1 flex-col gap-1.5 rounded-lg border border-transparent px-1.5 py-1.5 text-left sm:px-2 transition-colors outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
                    active && "border-input bg-accent",
                  )}
                >
                  <span className="flex items-baseline justify-between gap-1 text-[11px] text-muted-foreground sm:text-xs">
                    <span className="truncate">{b.label}</span>
                    <span className="font-semibold text-foreground tabular-nums">{b.count}</span>
                  </span>
                  <span className="h-1 overflow-hidden rounded-full bg-border">
                    <span
                      className="block h-full rounded-full bg-muted-foreground"
                      style={{ width: `${(b.count / top) * 100}%` }}
                    />
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="hidden min-w-56 flex-col justify-center gap-0.5 border-l px-5 py-4 xl:flex">
          {summary.waiting > 0 ? (
            <>
              <span className="flex items-center gap-2 text-sm font-semibold">
                <span aria-hidden className="size-1.5 rounded-full bg-state-attention" />
                {summary.waiting === 1 ? "1 waiting for a reply" : `${summary.waiting} waiting for a reply`}
              </span>
              <span className="text-xs text-muted-foreground">From {names(summary.waitingNames)}</span>
            </>
          ) : (
            <>
              <span className="flex items-center gap-2 text-sm font-semibold">
                <span aria-hidden className="size-1.5 rounded-full bg-state-positive" />
                You&apos;re all caught up
              </span>
              <span className="text-xs text-muted-foreground">Every review is answered or handled.</span>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
