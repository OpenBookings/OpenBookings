import { parseEuroInput } from "@openbookings/pricing/money";
import { z } from "zod";

/**
 * The room price a host refunds after a guest leaves early, as typed. Zero is
 * allowed (Annex B B.5.2: the hotel decides, and nothing is a choice). Empty is undefined: the least the booking's rules
 * allow, which is nothing unless it was booked under the old rules.
 */
export const roomRefundAmount = z.union([
  z.string().regex(/^\s*$/).transform(() => undefined),
  z
    .string()
    .transform((text, ctx) => {
      const parsed = parseEuroInput(text);
      if (!parsed.ok) {
        ctx.addIssue({ code: "custom", message: parsed.error });
        return z.NEVER;
      }
      return parsed.cents;
    })
    .pipe(z.number().int().nonnegative()),
]);

/** One of the two amounts of a goodwill refund, as typed. Empty is nothing. */
const goodwillPart = roomRefundAmount.transform((cents) => cents ?? 0);

/**
 * A goodwill refund from the browser: the texts the host typed for room price
 * and tourist tax ("12,50", "12.5"), read into cents on the server. Anything
 * else is refused: a number (the browser is trusted for nothing), junk, a
 * negative, three decimals, a thousands separator, or nothing at all.
 */
export const goodwillAmounts = z
  .object({ roomPrice: goodwillPart, touristTax: goodwillPart })
  .transform((typed) => ({ roomPriceCents: typed.roomPrice, touristTaxCents: typed.touristTax }))
  .refine((refund) => refund.roomPriceCents + refund.touristTaxCents > 0);
