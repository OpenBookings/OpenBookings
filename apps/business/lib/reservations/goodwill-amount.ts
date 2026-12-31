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

/**
 * A goodwill refund from the browser: the room price the host typed ("12,50",
 * "12.5"), read into cents on the server, and whether they ticked the tourist
 * tax. Anything else is refused: a number (the browser is trusted for
 * nothing), junk, a negative, three decimals, a thousands separator, a typed
 * amount of tax, or nothing at all.
 */
export const goodwillRefund = z
  .object({ roomPrice: roomRefundAmount, touristTax: z.boolean() })
  .transform((typed) => ({ roomPriceCents: typed.roomPrice ?? 0, touristTax: typed.touristTax }))
  .refine((refund) => refund.roomPriceCents > 0 || refund.touristTax);
