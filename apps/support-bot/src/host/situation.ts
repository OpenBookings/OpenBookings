import type { Situation } from "@openbookings/db/booking-lifecycle";
import { parseEuroInput } from "@openbookings/pricing/money";
import { z } from "zod";

const date = (what: string) => z.string().optional().describe(`${what}, as YYYY-MM-DD. Copy it, don't work it out.`);

/** What a host says happened, copied from their words. Code works out what it means. */
export const calculateArgs = z.object({
  booking_reference: z.string().describe("The booking reference, e.g. OB-B7B0-2A1C."),
  situation: z
    .enum(["left_early", "no_show", "guest_cancels", "hotel_cancels", "refund_amount", "none"])
    .describe(
      "left_early: guests left before the last night. no_show: they never came. guest_cancels / hotel_cancels: who cancels, or has cancelled. refund_amount: the host names an amount, or the tourist tax, to refund. none: only what the booking costs and what was refunded.",
    ),
  left_on: date("With left_early: the day the guests left"),
  last_night_stayed: date("With left_early: the last night they slept there"),
  nights_not_stayed: z.number().int().positive().optional().describe("With left_early: how many nights they didn't stay."),
  room_price: z.string().max(20).optional().describe('With refund_amount: the room price to refund as the host wrote it, e.g. "70,80".'),
  refund_tourist_tax: z.boolean().optional().describe("With refund_amount: whether the tourist tax goes back too (all that is left)."),
  whole_booking: z.boolean().describe("false when it is about only some of the rooms or guests."),
});
export type CalculateArgs = z.infer<typeof calculateArgs>;

export type SituationError = "part_of_booking" | "bad_date" | "bad_amount";

/** `nights`: the booking's nights, in order, as the hotel's own dates, so no time zones here. */
export function toSituation(
  a: CalculateArgs,
  nights: string[],
  now: Date,
): { ok: true; situation: Situation | null } | { ok: false; error: SituationError } {
  if (a.situation === "none") return { ok: true, situation: null };
  if (!a.whole_booking) return { ok: false, error: "part_of_booking" };
  switch (a.situation) {
    case "left_early": {
      // Each way of saying it, as an index into the nights: the last night stayed.
      const said = [
        a.left_on === undefined ? null : nights.indexOf(a.left_on) - 1,
        a.last_night_stayed === undefined ? null : nights.indexOf(a.last_night_stayed),
        a.nights_not_stayed === undefined ? null : nights.length - 1 - a.nights_not_stayed,
      ].filter((i) => i !== null);
      const [index] = said;
      if (index === undefined || index < 0 || index >= nights.length - 1 || said.some((i) => i !== index)) {
        return { ok: false, error: "bad_date" };
      }
      return { ok: true, situation: { kind: "early_departure", lastNightStayed: nights[index]! } };
    }
    case "no_show":
      return { ok: true, situation: { kind: "no_show" } };
    case "guest_cancels":
      return { ok: true, situation: { kind: "guest_cancellation", at: now } };
    case "hotel_cancels":
      return { ok: true, situation: { kind: "host_cancellation" } };
    case "refund_amount": {
      const touristTax = a.refund_tourist_tax === true;
      const room = a.room_price?.trim() ? parseEuroInput(a.room_price) : { ok: true as const, cents: 0 };
      if (!room.ok || room.cents < 0 || (room.cents === 0 && !touristTax)) return { ok: false, error: "bad_amount" };
      return { ok: true, situation: { kind: "goodwill", roomPriceCents: room.cents, touristTax } };
    }
  }
}
