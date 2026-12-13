"use client";

import { TriangleAlert } from "lucide-react";
import { NON_REFUNDABLE_RECOMMENDED_DISCOUNT_PERCENT } from "@openbookings/pricing";
import { formatCents } from "@openbookings/pricing/money";
import { AttentionAlert } from "@/components/dashboard/attention-alert";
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
import { AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Spinner } from "@/components/ui/spinner";
import { nonRefundableWarningText, type NonRefundableWarning } from "../rooms/_lib/refundable-guard";

/**
 * Annex B B.4 as the host meets it in the Rooms editor and R&A: a warning and
 * a question, never a refusal. A Non-refundable rate should cost less than its
 * comparable refundable rate (the cheapest open one on the room with every
 * meal it includes), and we recommend at least 10% less. When it doesn't, the
 * host sees why under the price, and is asked before the save goes through.
 */

/** The recommended price in whole euros, for the "Use €176" button. 0 when there is no sensible one. */
export function wholeEuroRecommendation(recommendedMaxCents: number): number {
  return Math.floor(recommendedMaxCents / 100) * 100;
}

/** The amber note under the price, with the comparison it is based on. */
export function NonRefundableNote({ warning, own }: { warning: NonRefundableWarning; own: boolean }) {
  return (
    <div className="space-y-2">
      <AttentionAlert role="status">
        <TriangleAlert aria-hidden />
        {own ? (
          <>
            <AlertTitle className="line-clamp-none">Guests pay more here for less.</AlertTitle>
            <AlertDescription>
              <p>
                {warning.comparableName} has the same meals and free cancellation for{" "}
                {formatCents(warning.comparableCents)}.
              </p>
            </AlertDescription>
          </>
        ) : (
          <>
            <AlertTitle className="line-clamp-none">Guests would pay more for less on {warning.rateName}.</AlertTitle>
            <AlertDescription>
              <p>{nonRefundableWarningText(warning)}</p>
            </AlertDescription>
          </>
        )}
      </AttentionAlert>
      <NonRefundableComparison
        comparableName={warning.comparableName}
        comparableCents={warning.comparableCents}
        recommendedMaxCents={warning.recommendedMaxCents}
      />
    </div>
  );
}

/** What the price is measured against, and what we recommend. */
export function NonRefundableComparison({
  comparableName,
  comparableCents,
  recommendedMaxCents,
}: {
  comparableName: string;
  comparableCents: number;
  recommendedMaxCents: number;
}) {
  return (
    <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 rounded-lg border bg-card px-3 py-2.5 text-sm tabular-nums">
      <dt className="text-muted-foreground">Compared with</dt>
      <dd className="text-right">{comparableName}</dd>
      <dt className="text-muted-foreground">Its price</dt>
      <dd className="text-right">{formatCents(comparableCents)}</dd>
      <dt className="text-muted-foreground">Recommended ({NON_REFUNDABLE_RECOMMENDED_DISCOUNT_PERCENT}% less)</dt>
      <dd className="text-right">{formatCents(recommendedMaxCents)} or lower</dd>
    </dl>
  );
}

/** Below the comparable rate but short of the recommendation: a quiet line, no question. */
export function NonRefundableHint({
  comparableName,
  lessCents,
  recommendedMaxCents,
}: {
  comparableName: string;
  lessCents: number;
  recommendedMaxCents: number;
}) {
  return (
    <p className="text-muted-foreground text-xs">
      {formatCents(lessCents)} less than {comparableName}. We recommend at least{" "}
      {NON_REFUNDABLE_RECOMMENDED_DISCOUNT_PERCENT}% less: {formatCents(recommendedMaxCents)} or lower.
    </p>
  );
}

/**
 * The "are you sure" before a save that leaves a Non-refundable rate at or
 * above its comparable rate. When the rate on screen is the one in question
 * and its price can be changed from here, it offers the recommended price as
 * the primary choice; otherwise it lists what the change does and asks.
 */
export function NonRefundableConfirmDialog({
  warnings,
  ownRateId,
  pending,
  onSaveAnyway,
  onUsePrice,
  onCancel,
}: {
  /** Open while there are any. */
  warnings: NonRefundableWarning[] | null;
  /** The rate being saved, when it has one. */
  ownRateId: string | null;
  pending: boolean;
  onSaveAnyway: () => void;
  /** Saves the rate at this price instead. Left out where the price isn't set from here. */
  onUsePrice?: (cents: number) => void;
  onCancel: () => void;
}) {
  const first = warnings?.[0] ?? null;
  const own = first !== null && first.rateId === ownRateId;
  const suggested = first ? wholeEuroRecommendation(first.recommendedMaxCents) : 0;
  const offerPrice = own && onUsePrice !== undefined && suggested > 0;

  return (
    <AlertDialog open={first !== null} onOpenChange={(open) => !open && !pending && onCancel()}>
      <AlertDialogContent>
        {first && (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {own ? `Save ${formatCents(first.priceCents)} for non-refundable?` : "Save this change?"}
              </AlertDialogTitle>
              <AlertDialogDescription asChild>
                <div className="space-y-2">
                  {own ? (
                    <p>
                      {first.comparableName} costs {formatCents(first.comparableCents)} with the same meals and free
                      cancellation, and guests will see both prices.
                    </p>
                  ) : (
                    <ul className="space-y-1">
                      {warnings!.map((w) => (
                        <li key={w.rateId}>{nonRefundableWarningText(w)}</li>
                      ))}
                    </ul>
                  )}
                  <p>
                    {own
                      ? `We recommend at least ${NON_REFUNDABLE_RECOMMENDED_DISCOUNT_PERCENT}% lower (${formatCents(first.recommendedMaxCents)}).`
                      : `Guests will see both prices. We recommend non-refundable at least ${NON_REFUNDABLE_RECOMMENDED_DISCOUNT_PERCENT}% lower than free cancellation.`}
                  </p>
                </div>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              {!offerPrice && <AlertDialogCancel disabled={pending}>Keep editing</AlertDialogCancel>}
              <AlertDialogAction
                variant={offerPrice ? "outline" : "default"}
                disabled={pending}
                onClick={(e) => {
                  // Stays open until the save comes back; the caller closes it.
                  e.preventDefault();
                  onSaveAnyway();
                }}
              >
                {pending && !offerPrice && <Spinner />}
                Save anyway
              </AlertDialogAction>
              {offerPrice && (
                <AlertDialogAction
                  disabled={pending}
                  onClick={(e) => {
                    e.preventDefault();
                    onUsePrice!(suggested);
                  }}
                >
                  {pending && <Spinner />}
                  Use {formatCents(suggested)}
                </AlertDialogAction>
              )}
            </AlertDialogFooter>
          </>
        )}
      </AlertDialogContent>
    </AlertDialog>
  );
}
