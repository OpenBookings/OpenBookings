import {
  checkNonRefundable,
  comparableRefundableCents,
  type ComparableRateView,
  type NonRefundableCheck,
  type RateMeals,
} from "@openbookings/pricing";
import { formatCents } from "@openbookings/pricing/money";

/**
 * Annex B B.4 (Host Agreement 1.9): a Non-refundable rate may sell on its own
 * (B.4.1); next to refundable rates on the same room it should cost less than
 * the cheapest open one that includes every meal it includes (B.4.2). Ten
 * percent less is our recommendation, nothing more.
 *
 * Nothing is refused for it any more. A save that leaves a Non-refundable rate
 * at or above that rate comes back with the warnings below instead of being
 * written; the host reads them and either changes the price or saves anyway,
 * which sends the same request again with a confirmation flag. The server
 * still decides what to warn about: the flag only says the host has seen it.
 *
 * Checked on the base rate (BAR) whenever a rate's status, refund type, meals
 * or base rate changes. Date overrides and pricing rules can still put a
 * Non-refundable night above its comparable rate; R&A marks those nights and
 * the Overview counts them, and the guest page shows both prices side by side.
 */

export interface GuardRate {
  id: string;
  name: string;
  isActive: boolean;
  isRefundable: boolean;
  /** Base rate in cents; 0 = not priced yet, so it sells nothing and compares with nothing. */
  barCents: number;
  meals: RateMeals;
}

/** A `rate_plans` row as GUARD_COLUMNS selects it. */
export interface GuardRow {
  id: string;
  name: string;
  is_active: boolean;
  is_refundable: boolean;
  bar_cents: number;
  includes_breakfast: boolean;
  includes_lunch: boolean;
  includes_dinner: boolean;
}

/** The `rate_plans` columns the check reads, for the Rooms editor and R&A alike. */
export const GUARD_COLUMNS = `id, name, is_active, is_refundable, bar_cents::float8 AS bar_cents,
  includes_breakfast, includes_lunch, includes_dinner`;

export function guardRate(r: GuardRow): GuardRate {
  return {
    id: r.id,
    name: r.name,
    isActive: r.is_active,
    isRefundable: r.is_refundable,
    barCents: r.bar_cents,
    meals: { breakfast: r.includes_breakfast, lunch: r.includes_lunch, dinner: r.includes_dinner },
  };
}

/** A Non-refundable rate that costs the same as or more than its comparable refundable rate. */
export interface NonRefundableWarning {
  rateId: string;
  rateName: string;
  priceCents: number;
  comparableId: string;
  comparableName: string;
  comparableCents: number;
  /** How much more the Non-refundable rate costs; 0 when they cost the same. */
  moreCents: number;
  /** The highest price that meets our recommendation. */
  recommendedMaxCents: number;
}

/** A rate as the comparison in @openbookings/pricing sees it, keeping its id and name. */
export type NamedRateView = ComparableRateView & { id: string; name: string };

/**
 * The refundable rate a Non-refundable one is compared with (B.4.2), or null
 * when there is none. @openbookings/pricing decides which rates count; this
 * only puts a name to the price it settles on, so the host can be told which
 * rate it is.
 */
export function comparableRate<T extends NamedRateView>(nonRefundable: ComparableRateView, rates: T[]): T | null {
  const cents = comparableRefundableCents(nonRefundable, rates);
  if (cents === null) return null;
  return rates.find((r) => r.priceCents === cents && comparableRefundableCents(nonRefundable, [r]) === cents) ?? null;
}

function view(r: GuardRate): NamedRateView {
  return {
    id: r.id,
    name: r.name,
    // Every rate here is on the same room.
    roomId: "room",
    isRefundable: r.isRefundable,
    open: r.isActive && r.barCents > 0,
    priceCents: r.barCents,
    meals: r.meals,
  };
}

/** Every active, priced Non-refundable rate on the room that isn't below its comparable rate. */
export function nonRefundableIssues(rates: GuardRate[]): NonRefundableWarning[] {
  const views = rates.map(view);
  const issues: NonRefundableWarning[] = [];
  for (const nr of views) {
    if (nr.isRefundable || !nr.open) continue;
    const comparable = comparableRate(nr, views);
    if (!comparable) continue;
    const check = checkNonRefundable(nr.priceCents, comparable.priceCents);
    if (check.kind !== "not_below") continue;
    issues.push({
      rateId: nr.id,
      rateName: nr.name,
      priceCents: nr.priceCents,
      comparableId: comparable.id,
      comparableName: comparable.name,
      comparableCents: check.comparableCents,
      moreCents: check.moreCents,
      recommendedMaxCents: check.recommendedMaxCents,
    });
  }
  return issues;
}

/**
 * What to warn about before saving `next`. `rates` are the room's
 * non-archived rates as they are now (the one being changed may be among
 * them); `next` is that rate as it would be after the change (an archive is
 * `isActive: false`). Empty when there is nothing to warn about.
 *
 * The rate being saved is warned about whenever it isn't below, since that is
 * the rate the host is looking at. Another rate only when this change is what
 * puts it at or above its comparable rate: one that already was (a price set
 * in R&A, say) is not this save's doing.
 */
export function nonRefundableWarnings(rates: GuardRate[], next: GuardRate): NonRefundableWarning[] {
  const before = new Set(nonRefundableIssues(rates).map((w) => w.rateId));
  const after = nonRefundableIssues([...rates.filter((r) => r.id !== next.id), next]);
  const own = after.filter((w) => w.rateId === next.id);
  const others = after.filter((w) => w.rateId !== next.id && !before.has(w.rateId));
  return [...own, ...others];
}

/**
 * Where `next` would stand, when it is an active, priced Non-refundable rate:
 * the check with the comparable rate's name. The editors use it for the quiet
 * hint under a price that is below its comparable rate but short of our
 * recommendation; null for any other rate.
 */
export function nonRefundableStanding(
  rates: GuardRate[],
  next: GuardRate,
): { check: NonRefundableCheck; comparableName: string | null } | null {
  const nr = view(next);
  if (nr.isRefundable || !nr.open) return null;
  const comparable = comparableRate(nr, [...rates.filter((r) => r.id !== next.id), next].map(view));
  return {
    check: checkNonRefundable(nr.priceCents, comparable?.priceCents ?? null),
    comparableName: comparable?.name ?? null,
  };
}

/**
 * One warning as a sentence, for anything that can only show text. The Sheet
 * and the R&A dialogs show the comparison and ask before saving instead.
 */
export function nonRefundableWarningText(w: NonRefundableWarning): string {
  const relation = w.moreCents === 0 ? "the same as" : "more than";
  return `${w.rateName} would cost ${formatCents(w.priceCents)}, ${relation} ${w.comparableName} (${formatCents(w.comparableCents)}), which has the same meals and free cancellation.`;
}
