import { BRAND_NAME } from "@openbookings/site-config";
import { formatCents } from "@openbookings/pricing/money";
import { DEFAULT_COMMISSION_LABEL } from "@openbookings/stripe/commission-rate";
import { SectionLabel } from "@/components/dashboard/page-header";
import { examplePayout } from "@/lib/payout-example";

const money = (cents: number) => formatCents(cents, { whole: "always-decimals" });

/**
 * The example payout on the payments step (concept v8): one booking, read
 * like a receipt, ending on what the hotel keeps. The same example as the
 * homepage, from the same constants. No switch, no link, no disclaimer.
 */
export function PayoutReceipt() {
  const payout = examplePayout();
  return (
    <div className="grid gap-3.5 rounded-xl border bg-card px-6 pt-6 pb-5 md:px-7">
      <SectionLabel>Example booking</SectionLabel>
      <dl className="grid gap-3.5 text-[15px] tabular-nums">
        <div className="flex justify-between gap-4">
          <dt>Guest pays</dt>
          <dd>{money(payout.guestPaysCents)}</dd>
        </div>
        <div className="flex justify-between gap-4 text-muted-foreground">
          <dt>{BRAND_NAME} · {DEFAULT_COMMISSION_LABEL}</dt>
          <dd>−{money(payout.commissionCents)}</dd>
        </div>
        <div className="flex justify-between gap-4 text-muted-foreground">
          <dt>Stripe fee</dt>
          <dd>−{money(payout.stripeFeeCents)}</dd>
        </div>
        <div className="mt-1 flex items-baseline justify-between gap-4 border-t border-line-strong pt-4 font-semibold">
          <dt>You receive</dt>
          <dd className="font-normal font-serif text-[28px] text-state-positive md:text-[34px]">
            {money(payout.youReceiveCents)}
          </dd>
        </div>
      </dl>
    </div>
  );
}
