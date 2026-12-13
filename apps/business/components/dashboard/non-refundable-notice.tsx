import Link from "next/link";
import { TriangleAlert } from "lucide-react";
import { AttentionAlert } from "@/components/dashboard/attention-alert";
import { AlertDescription, AlertTitle } from "@/components/ui/alert";
import type { NonRefundableNightsSummary } from "@/app/(dashboard)/dashboard/listings/rates-availability/_lib/non-refundable-nights";

const RATES_HREF = "/dashboard/listings/rates-availability";

/** R&A opened on the first night in question, with that room's rates showing. */
export function reviewPricesHref(s: Pick<NonRefundableNightsSummary, "roomId" | "firstDate">): string {
  return `${RATES_HREF}?${new URLSearchParams({ start: s.firstDate, room: s.roomId }).toString()}`;
}

/** "costs more than Flexible on 3 nights", in the words that fit those nights. */
export function nonRefundableNightsPhrase(s: NonRefundableNightsSummary): string {
  // allMore is false when at least one night costs the same; "more" alone would overstate it.
  const relation = s.allMore ? "costs more than" : "costs as much as or more than";
  return `${relation} ${s.comparableName} on ${s.nights} ${s.nights === 1 ? "night" : "nights"}`;
}

/**
 * Annex B B.4 on the Overview: Non-refundable rates that cost as much as or
 * more than their comparable refundable rate on some night in the coming
 * year, from date prices, pricing rules or the channel manager. Nothing is
 * hidden for it, so this is the host's prompt to look; there is no email.
 */
export function NonRefundableNotice({ summaries }: { summaries: NonRefundableNightsSummary[] }) {
  if (summaries.length === 0) return null;
  if (summaries.length === 1) {
    const [s] = summaries;
    return (
      <AttentionAlert>
        <TriangleAlert aria-hidden />
        <AlertTitle className="line-clamp-none">Non-refundable {nonRefundableNightsPhrase(s)}</AlertTitle>
        <AlertDescription>
          <p>
            {s.rateName} on {s.roomName}. It&apos;s still bookable, and guests see both prices.{" "}
            <Link href={reviewPricesHref(s)} className="text-foreground underline underline-offset-4">
              Review prices
            </Link>
          </p>
        </AlertDescription>
      </AttentionAlert>
    );
  }
  return (
    <AttentionAlert>
      <TriangleAlert aria-hidden />
      <AlertTitle className="line-clamp-none">Non-refundable costs more than free cancellation on some nights</AlertTitle>
      <AlertDescription>
        <p>These rates are still bookable, and guests see both prices.</p>
        <ul className="grid gap-1">
          {summaries.map((s) => (
            <li key={s.rateId}>
              {s.rateName} on {s.roomName} {nonRefundableNightsPhrase(s)}.{" "}
              <Link href={reviewPricesHref(s)} className="text-foreground underline underline-offset-4">
                Review prices
              </Link>
            </li>
          ))}
        </ul>
      </AlertDescription>
    </AttentionAlert>
  );
}
