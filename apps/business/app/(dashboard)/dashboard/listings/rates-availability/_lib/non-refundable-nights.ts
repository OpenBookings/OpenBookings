import type { RateMeals } from "@openbookings/pricing";
import { formatCents } from "@openbookings/pricing/money";
import { nonRefundableIssues, type NonRefundableWarning } from "../../rooms/_lib/refundable-guard";
import type { RateCell, RoomTypeRow } from "./types";

/**
 * Annex B B.4 night by night. The base-rate check in the Rooms editor and R&A
 * asks before a save, but date prices, pricing rules and the channel manager
 * can still put a Non-refundable night at or above its comparable refundable
 * rate. Nothing is hidden for it: R&A marks those nights in amber and the
 * Overview counts them, so the host can decide.
 *
 * The same comparison as the save check (nonRefundableIssues), fed one night's
 * prices at a time. Kept free of the database so the grid, the demo grid and
 * the Overview's query all count the same nights.
 */

/** One room's rate plan, with a price for each night in the window. */
export interface PlanNights {
  id: string;
  name: string;
  /** Switched on. A plan that isn't compares with nothing. */
  isActive: boolean;
  isRefundable: boolean;
  meals: RateMeals;
  /** One per night, the same nights for every plan: the price, or null when it isn't sold that night. */
  nights: (number | null)[];
}

/** Per Non-refundable plan id, per night: the warning, or null when the night is fine. */
export function nonRefundableNights(plans: PlanNights[]): Map<string, (NonRefundableWarning | null)[]> {
  const length = Math.max(0, ...plans.map((p) => p.nights.length));
  const marks = new Map<string, (NonRefundableWarning | null)[]>(
    plans.filter((p) => !p.isRefundable).map((p) => [p.id, Array.from({ length }, () => null)]),
  );
  for (let night = 0; night < length; night++) {
    const rates = plans.map((p) => {
      const price = p.nights[night] ?? null;
      return {
        id: p.id,
        name: p.name,
        isActive: p.isActive && price !== null,
        isRefundable: p.isRefundable,
        barCents: price ?? 0,
        meals: p.meals,
      };
    });
    for (const issue of nonRefundableIssues(rates)) marks.get(issue.rateId)![night] = issue;
  }
  return marks;
}

/**
 * The night's price as the comparison reads it on the grid: the resolved rate,
 * unless the plan or the room is closed that night. Sold out still counts, as
 * on the Overview, which doesn't read availability: the prices stand for the
 * moment a room frees up.
 */
export function comparedNightPrice(cell: RateCell): number | null {
  if (cell.reasons.some((r) => r.code === "STOP_SELL" || r.code === "ROOM_CLOSED")) return null;
  return cell.indicativePriceCents > 0 ? cell.indicativePriceCents : null;
}

/** The grid's marks for one room: per plan id, per visible column. */
export function roomNonRefundableNights(room: RoomTypeRow): Map<string, (NonRefundableWarning | null)[]> {
  return nonRefundableNights(
    room.ratePlans.map((p) => ({
      id: p.id,
      name: p.name,
      isActive: p.isActive,
      isRefundable: p.isRefundable,
      meals: p.meals,
      nights: p.cells.map(comparedNightPrice),
    })),
  );
}

/** One Non-refundable plan with nights at or above its comparable rate, as the Overview reports it. */
export interface NonRefundableNightsSummary {
  roomId: string;
  roomName: string;
  rateId: string;
  rateName: string;
  /** The comparable rate on the first such night. */
  comparableName: string;
  nights: number;
  /** Every one of those nights costs more, rather than the same. */
  allMore: boolean;
  /** The first such night (YYYY-MM-DD), where R&A should open. */
  firstDate: string;
}

/** Counts one room's nights per Non-refundable plan. `dates` are the nights `plans` are priced for. */
export function summariseNonRefundableNights(
  room: { id: string; name: string },
  plans: PlanNights[],
  dates: string[],
): NonRefundableNightsSummary[] {
  const summaries: NonRefundableNightsSummary[] = [];
  for (const [rateId, marks] of nonRefundableNights(plans)) {
    const flagged = marks.flatMap((w, i) => (w ? [{ w, date: dates[i] }] : []));
    if (flagged.length === 0) continue;
    summaries.push({
      roomId: room.id,
      roomName: room.name,
      rateId,
      rateName: flagged[0].w.rateName,
      comparableName: flagged[0].w.comparableName,
      nights: flagged.length,
      allMore: flagged.every((f) => f.w.moreCents > 0),
      firstDate: flagged[0].date,
    });
  }
  return summaries;
}

/** The amber cell's title: "Costs more than Flexible (€196.10) this night". */
export function nonRefundableNightText(w: NonRefundableWarning): string {
  return `Costs ${w.moreCents === 0 ? "the same as" : "more than"} ${w.comparableName} (${formatCents(w.comparableCents)}) this night`;
}
