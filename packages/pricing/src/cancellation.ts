/**
 * Cancellation tiers and refunds — Host Agreement Annex B (rev. 4, Host
 * Agreement 1.10, 18 Dec 2026). The tier is set once per property
 * (Non-refundable is a type of rate).
 *
 * In short: free cancellation until a deadline (Flex 24h, Standard 7 days
 * before check-in), nothing back on the room price after it. A no-show keeps
 * the room price. When a guest leaves early, the hotel decides how much of the
 * unused nights' room price to refund (nothing, unless it chooses to). Tourist
 * tax for a night not stayed goes back to the guest, unless the town also
 * taxes nights paid for but not stayed (`unstayedTaxCents`): then it is kept
 * for a night whose room price is kept.
 *
 * Bookings made under rev. 3 (and before) keep the rules they were made under
 * (`isLegacyPolicy`): a no-show gets nothing back, tourist tax included, and
 * leaving early keeps the next 7 unused nights.
 *
 * This is the only place a refund amount is worked out. It reads a policy
 * snapshot taken when the room was booked, never the property's current tier,
 * so a host changing tiers never alters a booking that already exists.
 *
 * Every amount is an integer number of cents, like the rest of this package.
 * A refund that is a share of a night rounds UP to the cent: Annex B rounds in
 * the guest's favour.
 */

import { touristTaxByNight, unstayedTouristTaxByNight, type TouristTaxRule } from "./tourist-tax";

export const POLICY_VERSION = "annex-b-2026-12-18-rev4";

/** Versions before rev. 4 (Host Agreement 1.10). "" = a snapshot without a version. */
const LEGACY_POLICY_VERSIONS: ReadonlySet<string> = new Set(["", "annex-b-2026-10-30-rev2", "annex-b-2026-10-30-rev3"]);

/**
 * Whether a booking was made under Annex B rev. 3 or before, and keeps those
 * rules: a no-show keeps the tourist tax, and leaving early keeps the next
 * `LEGACY_EARLY_DEPARTURE_KEPT_NIGHTS` unused nights.
 */
export function isLegacyPolicy(policyVersion: string): boolean {
  return LEGACY_POLICY_VERSIONS.has(policyVersion);
}

/** What a property picks. Non-refundable is a type of rate, not a property setting. */
export type PropertyCancellationTier = "flex" | "standard";
/** What a booked room carries. */
export type CancellationTier = PropertyCancellationTier | "non_refundable";

/** One booked night, in cents. `date` is the day the night starts (YYYY-MM-DD). */
export interface NightValue {
  date: string;
  priceCents: number;
  touristTaxCents: number;
  /**
   * The part of `touristTaxCents` the town charges even if the night is not
   * stayed (a rule with `taxesUnstayedNights`). Left out = 0: all of it goes
   * back for a night not stayed.
   */
  unstayedTaxCents?: number;
}

export interface PolicySnapshot {
  tier: CancellationTier;
  confirmedAt: Date;
  checkInAt: Date;
  /** The cancellation deadline: free cancellation up to and including this instant. Null = Non-refundable. */
  fullRefundUntil: Date | null;
  policyVersion: string;
}

export type RefundEvent =
  | { kind: "guest_cancellation"; at: Date }
  | {
      kind: "early_departure";
      lastNightStayed: string;
      /**
       * How much of the unused nights' room price the hotel refunds, in cents.
       * Left out = the least the booking's rules allow (nothing under rev. 4).
       * Kept within `earlyDepartureRange`.
       */
      roomRefundCents?: number;
    }
  | { kind: "no_show" }
  | { kind: "host_cancellation" | "property_unable" | "travel_restriction" };

export type RefundRule =
  | "full_refund_window"
  | "no_refund_window"
  | "early_departure"
  | "no_show"
  | "full_refund_carve_out";

/** In cents. */
export interface Amounts {
  accommodationCents: number;
  touristTaxCents: number;
  totalCents: number;
}

export interface RefundResult {
  rule: RefundRule;
  refund: Amounts;
  retained: Amounts;
  /** The nights the event covers, with the share of each night's price refunded (0..1). */
  nightsRefunded: { date: string; share: number }[];
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/**
 * Annex B B.2: how long before check-in a refundable booking can still be
 * cancelled for free, per tier. Copy, docs and legal tests read it from here.
 */
export const FREE_CANCELLATION_HOURS: Readonly<Record<PropertyCancellationTier, number>> = {
  flex: 24,
  standard: 7 * 24,
};

/**
 * Host Agreement 5.1: how long the host has to fix a problem, or offer an equal
 * or better room, before OpenBookings refunds the guest on one of its grounds.
 * It depends on when the problem is raised: on the arrival day or later, up to
 * `weekDays` days before arrival, or earlier than that. People apply these
 * windows; no job does. Legal texts, docs and their tests read them from here.
 */
export const HOST_FIX_WINDOWS = { arrivalDayMinutes: 30, weekDays: 7, withinWeekHours: 2, earlierHours: 24 } as const;

/** Host Agreement 5.1: days a host has to ask for a review of such a refund, from when it is told. */
export const HOST_REFUND_REVIEW_DAYS = 14;

/** Annex B B.5.5, Terms 9.2: hours a guest has to report a problem with the stay, from finding it. */
export const GUEST_PROBLEM_REPORT_HOURS = 72;

/**
 * Annex B B.5.6A, Terms 8.7: hours a property has to answer a guest's request
 * for an exception (illness, say), or until check-in if that comes first. No
 * answer counts as declined.
 */
export const EXCEPTION_REQUEST_ANSWER_HOURS = 72;

/** Annex B check-in time when the property states none. */
const DEFAULT_CHECK_IN_TIME = "15:00";

export function snapshotTier(propertyTier: PropertyCancellationTier, isRefundable: boolean): CancellationTier {
  return isRefundable ? propertyTier : "non_refundable";
}

// ── Time zones ────────────────────────────────────────────────────────────────

const formatters = new Map<string, Intl.DateTimeFormat>();

function wallClockFormatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** True when `timeZone` is a zone `Intl` knows; stored values are not trusted to be. */
export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** How far `timeZone`'s wall clock is ahead of UTC at `instant`, in ms. */
function zoneOffset(instant: number, timeZone: string): number {
  const parts = wallClockFormatter(timeZone).formatToParts(new Date(instant));
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value);
  const wall = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return wall - Math.floor(instant / 1000) * 1000;
}

/** The UTC instant of a wall-clock `date` + `time` ("HH:MM" or "HH:MM:SS") in `timeZone`. */
export function localTimeToUtc(date: string, time: string, timeZone: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm, ss = 0] = time.split(":").map(Number);
  const wall = Date.UTC(y, m - 1, d, hh, mm, ss);
  // Guess with the offset at the wall time read as UTC, then correct once: the
  // two differ only when a DST change falls between them.
  let instant = wall - zoneOffset(wall, timeZone);
  const corrected = zoneOffset(instant, timeZone);
  if (wall - corrected !== instant) instant = wall - corrected;
  return new Date(instant);
}

// ── Snapshot ──────────────────────────────────────────────────────────────────

export function buildPolicySnapshot(i: {
  tier: CancellationTier;
  timeZone: string;
  checkInTime: string | null;
  arrivalDate: string;
  confirmedAt: Date;
}): PolicySnapshot {
  const checkInAt = localTimeToUtc(i.arrivalDate, i.checkInTime || DEFAULT_CHECK_IN_TIME, i.timeZone);
  const checkIn = checkInAt.getTime();
  const before = (ms: number) => new Date(checkIn - ms);

  const fullRefundUntil =
    i.tier === "non_refundable" ? null : before(FREE_CANCELLATION_HOURS[i.tier] * HOUR);

  return {
    tier: i.tier,
    confirmedAt: i.confirmedAt,
    checkInAt,
    fullRefundUntil,
    policyVersion: POLICY_VERSION,
  };
}

// ── Refunds ───────────────────────────────────────────────────────────────────

/** Round a refund up to the cent; the epsilon keeps float noise from adding one. */
const ceilCents = (cents: number) => Math.max(0, Math.ceil(cents - 1e-6));

/**
 * Annex B rev. 3 B.5.2, for bookings made under it: whatever the tier, the
 * next 7 unused nights were kept, any after that refunded. Rev. 4 lets the
 * hotel decide.
 */
export const LEGACY_EARLY_DEPARTURE_KEPT_NIGHTS = 7;

/** The nights after `lastNightStayed`. */
const unusedNights = (nights: NightValue[], lastNightStayed: string) => nights.filter((n) => n.date > lastNightStayed);

/**
 * How much of the unused nights' room price a hotel may refund when the guest
 * leaves after `lastNightStayed`, in cents: from what the booking's rules
 * require (nothing under rev. 4; the nights after the next 7 under rev. 3) up
 * to the room price of every unused night.
 */
export function earlyDepartureRange(
  s: Pick<PolicySnapshot, "policyVersion">,
  nights: NightValue[],
  lastNightStayed: string,
): { minCents: number; maxCents: number } {
  const unused = unusedNights(nights, lastNightStayed);
  const maxCents = unused.reduce((sum, n) => sum + n.priceCents, 0);
  const minCents = isLegacyPolicy(s.policyVersion)
    ? unused.slice(LEGACY_EARLY_DEPARTURE_KEPT_NIGHTS).reduce((sum, n) => sum + n.priceCents, 0)
    : 0;
  return { minCents, maxCents };
}

/**
 * Spread `cents` of room price over `nights` from the last night backwards:
 * the share (0..1) of each night's price refunded. The hotel keeps the nights
 * right after the departure first, as the old rule did.
 */
function sharesFromTheEnd(nights: NightValue[], cents: number): number[] {
  let left = cents;
  const shares = nights.map(() => 0);
  for (let i = nights.length - 1; i >= 0 && left > 0; i--) {
    const price = nights[i].priceCents;
    if (price <= 0) continue;
    const take = Math.min(price, left);
    shares[i] = take / price;
    left -= take;
  }
  return shares;
}

function amounts(accommodationCents: number, touristTaxCents: number): Amounts {
  return { accommodationCents, touristTaxCents, totalCents: accommodationCents + touristTaxCents };
}

export function calculateRefund(s: PolicySnapshot, nights: NightValue[], e: RefundEvent): RefundResult {
  const paidAccommodation = nights.reduce((sum, n) => sum + n.priceCents, 0);
  const paidTax = nights.reduce((sum, n) => sum + n.touristTaxCents, 0);
  const legacy = isLegacyPolicy(s.policyVersion);

  let rule: RefundRule;
  let covered: NightValue[];
  let shares: number[];
  /** Whether a covered night's tax the town charges on unstayed nights is kept with its room price. */
  let taxFollowsRoom: boolean;

  switch (e.kind) {
    case "host_cancellation":
    case "property_unable":
    case "travel_restriction":
      rule = "full_refund_carve_out";
      covered = nights;
      shares = nights.map(() => 1);
      taxFollowsRoom = false;
      break;
    case "no_show":
      rule = "no_show";
      covered = nights;
      shares = nights.map(() => 0);
      taxFollowsRoom = true;
      break;
    case "guest_cancellation": {
      const free = s.fullRefundUntil !== null && e.at.getTime() <= s.fullRefundUntil.getTime();
      rule = free ? "full_refund_window" : "no_refund_window";
      covered = nights;
      shares = nights.map(() => (free ? 1 : 0));
      // Cancelled before arrival: no town taxes that, so all of it goes back.
      taxFollowsRoom = false;
      break;
    }
    case "early_departure": {
      rule = "early_departure";
      covered = unusedNights(nights, e.lastNightStayed);
      const { minCents, maxCents } = earlyDepartureRange(s, nights, e.lastNightStayed);
      const chosen = Number.isFinite(e.roomRefundCents) ? Math.round(e.roomRefundCents as number) : minCents;
      shares = sharesFromTheEnd(covered, Math.min(Math.max(chosen, minCents), maxCents));
      // Rev. 3 refunded every unused night's tax.
      taxFollowsRoom = !legacy;
      break;
    }
  }

  const exactAccommodation = covered.reduce((sum, n, i) => sum + shares[i] * n.priceCents, 0);
  const accommodationCents = Math.min(ceilCents(exactAccommodation), paidAccommodation);

  let taxCents: number;
  if (e.kind === "no_show" && legacy) {
    // Rev. 3: a no-show got nothing back, tourist tax included.
    taxCents = 0;
  } else {
    // A night's tax goes back, except the part the town charges on a night not
    // stayed, kept as far as the night's room price is kept. Rounded for the guest.
    taxCents = covered.reduce((sum, n, i) => {
      const kept = taxFollowsRoom ? Math.floor(Math.min(n.unstayedTaxCents ?? 0, n.touristTaxCents) * (1 - shares[i]) + 1e-6) : 0;
      return sum + n.touristTaxCents - kept;
    }, 0);
  }

  return {
    rule,
    refund: amounts(accommodationCents, taxCents),
    retained: amounts(paidAccommodation - accommodationCents, paidTax - taxCents),
    nightsRefunded: covered.map((n, i) => ({ date: n.date, share: shares[i] })),
  };
}

/**
 * Annex B B.4 (Host Agreement 1.9): how much below its comparable refundable
 * rate we recommend a Non-refundable rate to be, in whole percent. Advice
 * only: the dashboard suggests it and the help docs state it, but nothing
 * refuses or hides a rate for missing it.
 */
export const NON_REFUNDABLE_RECOMMENDED_DISCOUNT_PERCENT = 10;

/** The meals a rate can include: what decides which rates are comparable. */
export const RATE_MEALS = ["breakfast", "lunch", "dinner"] as const;
export type RateMeal = (typeof RATE_MEALS)[number];
export type RateMeals = Record<RateMeal, boolean>;

/** Does `rate` include every meal `needed` includes? */
export function includesMeals(rate: RateMeals, needed: RateMeals): boolean {
  return RATE_MEALS.every((m) => rate[m] || !needed[m]);
}

/** Exactly the same meals: the rates a guest sees in one group. */
export function sameMeals(a: RateMeals, b: RateMeals): boolean {
  return RATE_MEALS.every((m) => a[m] === b[m]);
}

/** What the Non-refundable comparison needs to know about one rate, for one stay or night. */
export type ComparableRateView = {
  roomId: string;
  isRefundable: boolean;
  /** Bookable for the stay on its own terms (no rate-plan reasons). */
  open: boolean;
  /** The price the guest would pay, for the stay or the night compared. */
  priceCents: number;
  meals: RateMeals;
};

/**
 * Annex B B.4.2: the refundable rate a Non-refundable rate is compared with is
 * the cheapest one that is open, on the same room, and includes every meal it
 * includes. Extras (parking, spa access, late check-out…) and the host's own
 * words don't count: they cost the host little, so they can't switch the
 * comparison off. Null when there is none, and the rate stands on its own.
 */
export function comparableRefundableCents(nonRefundable: ComparableRateView, rates: ComparableRateView[]): number | null {
  let cheapest: number | null = null;
  for (const r of rates) {
    if (!r.isRefundable || !r.open || r.roomId !== nonRefundable.roomId) continue;
    if (!includesMeals(r.meals, nonRefundable.meals)) continue;
    if (cheapest === null || r.priceCents < cheapest) cheapest = r.priceCents;
  }
  return cheapest;
}

/** The highest price that meets the recommendation, in cents, rounded down. */
export function recommendedNonRefundableMaxCents(comparableCents: number): number {
  return Math.floor((comparableCents * (100 - NON_REFUNDABLE_RECOMMENDED_DISCOUNT_PERCENT)) / 100);
}

export type NonRefundableCheck =
  /** No comparable refundable rate: nothing to compare with (B.4.1). */
  | { kind: "alone" }
  /** Cheaper than the comparable rate, as B.4.2 asks. */
  | {
      kind: "below";
      comparableCents: number;
      lessCents: number;
      recommendedMaxCents: number;
      meetsRecommendation: boolean;
    }
  /** The same price or more: the host is warned, the rate stays bookable. */
  | { kind: "not_below"; comparableCents: number; moreCents: number; recommendedMaxCents: number };

/** How a Non-refundable price sits against its comparable refundable rate. */
export function checkNonRefundable(nonRefundableCents: number, comparableCents: number | null): NonRefundableCheck {
  if (comparableCents === null) return { kind: "alone" };
  const recommendedMaxCents = recommendedNonRefundableMaxCents(comparableCents);
  if (nonRefundableCents < comparableCents) {
    return {
      kind: "below",
      comparableCents,
      lessCents: comparableCents - nonRefundableCents,
      recommendedMaxCents,
      meetsRecommendation: nonRefundableCents <= recommendedMaxCents,
    };
  }
  return { kind: "not_below", comparableCents, moreCents: nonRefundableCents - comparableCents, recommendedMaxCents };
}

// ── What can happen to a booking now ──────────────────────────────────────────

export type BookingStatus = "pending" | "confirmed" | "checked_in" | "cancelled" | "completed" | "no_show";
export type BookingAction =
  | "cancel"
  | "mark_checked_in"
  | "mark_no_show"
  | "record_early_departure"
  | "goodwill_refund";

/**
 * When the arrival window closes: the property's `check_in_until` on the
 * arrival day, or midnight after it when the property states no cut-off.
 * A guest who hasn't arrived by then can be marked a no-show.
 */
export function checkInClosesAt(i: {
  arrivalDate: string;
  checkInUntil: string | null;
  timeZone: string;
  /** The property's check-in time. A cut-off at or before it (e.g. 01:00) is the next day. */
  checkInTime?: string | null;
}): Date {
  const next = new Date(Date.parse(`${i.arrivalDate}T00:00:00Z`) + DAY).toISOString().slice(0, 10);
  if (!i.checkInUntil) return localTimeToUtc(next, "00:00", i.timeZone);
  const hhmm = (t: string) => t.slice(0, 5);
  const afterMidnight = i.checkInTime != null && hhmm(i.checkInUntil) <= hhmm(i.checkInTime);
  return localTimeToUtc(afterMidnight ? next : i.arrivalDate, i.checkInUntil, i.timeZone);
}

/**
 * The actions a host or guest may take on a booking right now, in display
 * order. A guest may only cancel, and only before check-in time: after that a
 * guest who hasn't arrived is a no-show (nothing back), and one who has is
 * staying. A host keeps the wider set.
 */
export function allowedActions(i: {
  status: BookingStatus;
  checkInAt: Date;
  checkInClosesAt: Date;
  checkOutDate: string;
  timeZone: string;
  now: Date;
  actor?: "guest" | "host";
  /**
   * Until when a host may mark a no-show: `hostNoShowDeadline` (check-out +
   * 24h, when the review opens). Left out = no limit; an admin can always
   * correct a status by hand.
   */
  noShowUntil?: Date;
}): BookingAction[] {
  if (i.actor === "guest") {
    return i.status === "confirmed" && i.now.getTime() < i.checkInAt.getTime() ? ["cancel"] : [];
  }
  const now = i.now.getTime();
  const checkIn = i.checkInAt.getTime();
  const stayOver = now >= localTimeToUtc(i.checkOutDate, "00:00", i.timeZone).getTime();
  // Also after check-out: a hotel often hears of it, or records it, later. Never
  // for one night: leaving after the last night is just checking out.
  const lastNight = new Date(Date.parse(`${i.checkOutDate}T00:00:00Z`) - DAY).toISOString().slice(0, 10);
  const severalNights = localTimeToUtc(lastNight, "00:00", i.timeZone).getTime() > checkIn;
  const canLeaveEarly = severalNights && now >= checkIn;
  const actions: BookingAction[] = [];

  switch (i.status) {
    case "confirmed":
      if (!stayOver) actions.push("cancel");
      if (!stayOver && now >= checkIn - DAY) actions.push("mark_checked_in");
      if (now >= i.checkInClosesAt.getTime() && (!i.noShowUntil || now < i.noShowUntil.getTime())) {
        actions.push("mark_no_show");
      }
      if (canLeaveEarly) actions.push("record_early_departure");
      actions.push("goodwill_refund");
      break;
    case "checked_in":
    case "completed":
      if (canLeaveEarly) actions.push("record_early_departure");
      actions.push("goodwill_refund");
      break;
    // A late cancellation or a no-show is exactly when a host may want to be generous.
    case "cancelled":
    case "no_show":
      actions.push("goodwill_refund");
      break;
  }
  return actions;
}

/**
 * For a stay being browsed or booked right now: until when it could still be
 * cancelled for free, or null when it can't (Non-refundable, or the free
 * window for these dates has already passed).
 */
export function freeCancellationUntil(i: {
  tier: CancellationTier;
  timeZone: string;
  checkInTime: string | null;
  arrivalDate: string;
  now: Date;
}): Date | null {
  const s = buildPolicySnapshot({ ...i, confirmedAt: i.now });
  return s.fullRefundUntil && s.fullRefundUntil.getTime() > i.now.getTime() ? s.fullRefundUntil : null;
}

/**
 * Everything a reserved room stores when its booking is confirmed: the policy
 * snapshot, and each night's price and tourist tax in cents. Refunds read only this.
 */
export function reservationPolicy(i: {
  propertyTier: PropertyCancellationTier;
  isRefundable: boolean;
  timeZone: string;
  checkInTime: string | null;
  arrivalDate: string;
  confirmedAt: Date;
  nightPrices: { date: string; priceCents: number }[];
  touristTaxRules: TouristTaxRule[];
  adults: number;
  children: number;
  /** Under 2: taxed only where the tourist tax rule says so. */
  infants?: number;
  /**
   * Whether this room carries the tourist tax owed once per booking, on its
   * first night. Left out = it does. In a booking of several rooms only one
   * room does, so the charge is paid, and refunded, once.
   */
  perBookingCharges?: boolean;
}): { snapshot: PolicySnapshot; nights: NightValue[] } {
  const snapshot = buildPolicySnapshot({
    tier: snapshotTier(i.propertyTier, i.isRefundable),
    timeZone: i.timeZone,
    checkInTime: i.checkInTime,
    arrivalDate: i.arrivalDate,
    confirmedAt: i.confirmedAt,
  });
  const stay = {
    nights: i.nightPrices,
    adults: i.adults,
    children: i.children,
    infants: i.infants ?? 0,
    // A reservation is one room.
    rooms: 1,
    perBookingCharges: i.perBookingCharges,
  };
  const tax = touristTaxByNight(i.touristTaxRules, stay);
  const unstayed = unstayedTouristTaxByNight(i.touristTaxRules, stay);
  return {
    snapshot,
    nights: i.nightPrices.map((n, idx) => ({
      ...n,
      touristTaxCents: tax[idx],
      // Only where the town taxes unstayed nights, so other snapshots stay as they were.
      ...(unstayed[idx] > 0 ? { unstayedTaxCents: unstayed[idx] } : {}),
    })),
  };
}
