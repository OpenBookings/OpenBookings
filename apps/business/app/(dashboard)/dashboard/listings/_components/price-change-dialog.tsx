"use client";

import { PRICE_CHANGE_CONFIRM_PERCENT } from "@openbookings/pricing";
import { formatCents } from "@openbookings/pricing/money";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Spinner } from "@/components/ui/spinner";
import { formatDateRange } from "../rates-availability/_lib/format";
import { changePercentText, type BigPriceChange } from "../rates-availability/_lib/price-change-rules";
import { nonRefundableWarningText, type NonRefundableWarning } from "../rooms/_lib/refundable-guard";

/** What the server asks about a save that moves a price a lot. `confirmKey` answers exactly this question. */
export interface PriceQuestion {
  changes: BigPriceChange[];
  confirmKey: string;
  /** Beside it, when the price also leaves a Non-refundable rate too dear. */
  warnings?: NonRefundableWarning[];
}

/** The question in an action's answer, or null when it asks something else. */
export function priceQuestion(result: {
  ok: boolean;
  code?: string;
  changes?: BigPriceChange[];
  confirmKey?: string;
  warnings?: NonRefundableWarning[];
}): PriceQuestion | null {
  if (result.ok || result.code !== "price_change" || !result.changes || !result.confirmKey) return null;
  return { changes: result.changes, confirmKey: result.confirmKey, warnings: result.warnings };
}

/**
 * Asked before a price that moves more than PRICE_CHANGE_CONFIRM_PERCENT goes
 * live: every rate and run of dates with its old and new price, so a slipped
 * digit is seen here and not by a guest.
 */
export function PriceChangeDialog({
  question,
  action,
  pending,
  onCancel,
  onConfirm,
}: {
  question: PriceQuestion | null;
  /** What the button does: "Save" or "Publish". */
  action: string;
  pending: boolean;
  onCancel: () => void;
  onConfirm: (question: PriceQuestion) => void;
}) {
  const count = question?.changes.length ?? 0;
  return (
    <AlertDialog open={question !== null} onOpenChange={(open) => !open && !pending && onCancel()}>
      <AlertDialogContent>
        {question && (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle>{count === 1 ? "Is this price right?" : "Are these prices right?"}</AlertDialogTitle>
              <AlertDialogDescription>
                {count === 1 ? "It changes" : "They change"} by more than {PRICE_CHANGE_CONFIRM_PERCENT}%, and guests
                see {count === 1 ? "it" : "them"} straight away.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <ul className="max-h-72 divide-y overflow-y-auto rounded-lg border text-sm">
              {question.changes.map((c) => (
                <li key={`${c.rateId}:${c.start ?? "base"}`} className="flex items-start justify-between gap-4 px-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{c.rateName}</p>
                    <p className="text-muted-foreground text-xs">
                      {c.roomName} · {c.start && c.end ? formatDateRange(c.start, c.end) : "Base rate"}
                    </p>
                  </div>
                  <p className="shrink-0 whitespace-nowrap text-right tabular-nums">
                    <span className="text-muted-foreground">{formatCents(c.beforeCents)}</span>
                    <span aria-hidden> → </span>
                    <span className="sr-only"> becomes </span>
                    <span className="font-medium">{formatCents(c.afterCents)}</span>
                    <span className="block text-muted-foreground text-xs">
                      {changePercentText(c.beforeCents, c.afterCents)}
                    </span>
                  </p>
                </li>
              ))}
            </ul>
            {question.warnings && question.warnings.length > 0 && (
              <ul className="space-y-1 text-muted-foreground text-sm">
                {question.warnings.map((w) => (
                  <li key={w.rateId}>{nonRefundableWarningText(w)}</li>
                ))}
              </ul>
            )}
            <AlertDialogFooter>
              <AlertDialogCancel disabled={pending}>Keep editing</AlertDialogCancel>
              <AlertDialogAction
                disabled={pending}
                onClick={(e) => {
                  // Stays open until the save comes back; the caller closes it.
                  e.preventDefault();
                  onConfirm(question);
                }}
              >
                {pending && <Spinner />}
                {action}
              </AlertDialogAction>
            </AlertDialogFooter>
          </>
        )}
      </AlertDialogContent>
    </AlertDialog>
  );
}
