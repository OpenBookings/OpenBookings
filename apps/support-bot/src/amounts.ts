import { formatCents } from "@openbookings/pricing/money";
import type { PaymentSummary } from "@openbookings/stripe";

/**
 * Amounts as the model reads them: euros written by code ("€2,501.60"), never
 * cents for it to convert. Told "12550 → €125.50", a model put the point after
 * the first three digits of 250160 and wrote €250.16. The amount check
 * (reply-check.ts) caught it, but a host who asked about the booking got a
 * hand-off instead of an answer. A model copies a figure far more reliably
 * than it does arithmetic, and the check accepts an amount written in a tool
 * result the same as one in cents.
 *
 * Bookings are in euros only.
 */
export function euros(cents: number): string;
export function euros(cents: number | null): string | null;
export function euros(cents: number | null): string | null {
  return cents === null ? null : formatCents(cents, { whole: "always-decimals" });
}

/**
 * A guest payment as the model reads it. The rule that hands disputes and large
 * refunds to a person reads the summary itself, in cents (process.ts), so
 * nothing it relies on passes through this view.
 */
export function paymentView(summary: PaymentSummary) {
  return {
    payment_intent_id: summary.paymentIntentId,
    status: summary.status,
    amount: euros(summary.amount),
    amount_refunded: euros(summary.amountRefunded),
    fully_refunded: summary.fullyRefunded,
    disputed: summary.disputed,
    refunds: summary.refunds.map((r) => ({
      status: r.status,
      amount: euros(r.amount),
      reason: r.reason,
      created: r.created,
    })),
  };
}
