"use client";

import { CircleCheck, MessageSquareLock, Reply } from "lucide-react";
import { StatusBadge } from "@/components/ui/status-badge";
import { cn } from "@/lib/utils";
import { lastHandling, needsReply, type Handling, type HostReview } from "@/lib/reviews/shape";
import { byline, SCORE_CHIP, shortDate } from "./labels";

const HANDLED: Record<Handling, { icon: typeof Reply; label: string }> = {
  public: { icon: Reply, label: "Replied" },
  private: { icon: MessageSquareLock, label: "Replied privately" },
  skip: { icon: CircleCheck, label: "No reply needed" },
};

/** Top right of a row: the state when something is going on, otherwise how it was handled and when it was posted. */
function Trailing({ review }: { review: HostReview }) {
  if (review.status === "pending") return <StatusBadge tone="attention">Being checked</StatusBadge>;
  if (review.status === "removed") return <StatusBadge tone="stopped">Removed</StatusBadge>;
  if (review.report === "open") return <StatusBadge tone="attention">Reported</StatusBadge>;
  if (needsReply(review)) return <StatusBadge tone="attention">To reply</StatusBadge>;
  const handled = lastHandling(review);
  const Icon = handled ? HANDLED[handled].icon : null;
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
      {Icon && handled ? <Icon className="size-3.5" aria-label={HANDLED[handled].label} /> : null}
      {shortDate(review.postedAt)}
    </span>
  );
}

function ReviewRow({
  review,
  selected,
  showProperty,
  onSelect,
}: {
  review: HostReview;
  selected: boolean;
  showProperty: boolean;
  onSelect: () => void;
}) {
  const open = needsReply(review);
  return (
    <button
      type="button"
      onClick={onSelect}
      data-state={selected ? "selected" : undefined}
      aria-current={selected ? "true" : undefined}
      className="flex w-full items-start gap-3 border-b px-4 py-3 text-left transition-colors outline-none last:border-b-0 hover:bg-muted/50 focus-visible:bg-muted/50 data-[state=selected]:bg-accent"
    >
      <span className={cn(SCORE_CHIP, "mt-0.5 h-[30px] min-w-[34px] px-1.5 text-sm")}>{review.score}</span>
      <span className="block min-w-0 flex-1">
        <span className="flex min-h-[22px] items-center justify-between gap-2">
          <span className={cn("truncate text-sm", open ? "font-semibold" : "font-medium")}>{byline(review)}</span>
          <Trailing review={review} />
        </span>
        {showProperty ? <span className="block truncate text-xs text-muted-foreground">{review.propertyName}</span> : null}
        <span
          className={cn(
            "mt-1 line-clamp-2 text-sm [overflow-wrap:anywhere]",
            open ? "text-foreground" : "text-muted-foreground",
            !review.body && "italic",
          )}
        >
          {review.body ?? "Score only"}
        </span>
      </span>
    </button>
  );
}

export function ReviewsList({
  reviews,
  selectedId,
  showProperty,
  onSelect,
}: {
  reviews: HostReview[];
  selectedId: string | null;
  showProperty: boolean;
  onSelect: (review: HostReview) => void;
}) {
  return (
    <div className="flex flex-col">
      {reviews.map((r) => (
        <ReviewRow
          key={r.id}
          review={r}
          selected={r.id === selectedId}
          showProperty={showProperty}
          onSelect={() => onSelect(r)}
        />
      ))}
    </div>
  );
}
