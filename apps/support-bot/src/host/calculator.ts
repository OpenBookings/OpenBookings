import {
  refundLeft,
  roomPaidParts,
  roomsTotalCents,
  settle,
  type BookingState,
  type PlanError,
  type Settlement,
} from "@openbookings/db/booking-lifecycle";
import { commissionBack } from "@openbookings/stripe/fees";
import type { HandoffLanguage } from "../handoff-message";
import { factLines, type Calculation, type FactLine } from "./fact-lines";
import { toSituation, type CalculateArgs, type SituationError } from "./situation";

export type CalculationError = SituationError | PlanError | "no_terms" | "dispute";

/** The parts of a booking's state a calculation reads. */
export type CalculatorState = Pick<BookingState, "rooms" | "refunded" | "returnsCommission" | "notThroughCents" | "refundedInStripeCents" | "disputeLost"> & {
  booking: Pick<BookingState["booking"], "status" | "departed_early_on">;
};

/**
 * What a situation comes to on a booking, as finished lines. It holds no rule
 * of its own: `settle` and `commissionBack` sit next to the code that moves
 * the money, and are tested against it.
 */
export function calculate(
  state: CalculatorState,
  commissionCents: number,
  args: CalculateArgs,
  language: HandoffLanguage,
  now: Date,
): { ok: true; lines: FactLine[] } | { ok: false; error: CalculationError } {
  const { rooms } = state;
  const first = rooms[0];
  if (!first) return { ok: false, error: "no_terms" };
  if (state.disputeLost) return { ok: false, error: "dispute" };

  const read = toSituation(args, first.nights.map((n) => n.date), now);
  if (!read.ok) return read;
  const { situation } = read;

  const paid = roomPaidParts({ nights: rooms.flatMap((r) => r.nights) });
  const settled = situation && settle(state, situation);
  if (settled && !settled.ok) return settled;

  const back = (s: Settlement | null) =>
    commissionBack({
      chargeCents: paid.roomPriceCents + paid.touristTaxCents,
      feeCents: commissionCents,
      roomTotalCents: roomsTotalCents(rooms),
      refunded: state.returnsCommission,
      toDo: s?.toDo ?? { roomPriceCents: 0, touristTaxCents: 0 },
    });

  const about: Calculation["about"] = !situation
    ? "none"
    : state.booking.status === "cancelled" && situation.kind !== "goodwill"
      ? "cancelled"
      : situation.kind;
  return {
    ok: true,
    lines: factLines(
      {
        about,
        settled,
        capped: situation?.kind === "goodwill" && situation.roomPriceCents > refundLeft(paid, state.refunded).roomPriceCents,
        commission: { least: back(settled?.least ?? null), most: back(settled?.most ?? null) },
        nights: first.nights.map((n, i) => ({ date: n.date, priceCents: rooms.reduce((s, r) => s + (r.nights[i]?.priceCents ?? 0), 0) })),
        commissionCents,
        refunded: state.refunded,
        refundedInStripeCents: state.refundedInStripeCents,
        notThroughCents: state.notThroughCents,
      },
      language,
    ),
  };
}
