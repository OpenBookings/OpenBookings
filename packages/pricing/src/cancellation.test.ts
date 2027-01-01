import { describe, expect, test } from "bun:test";
import {
  allowedActions,
  buildPolicySnapshot,
  checkInClosesAt,
  freeCancellationUntil,
  isValidTimeZone,
  reservationPolicy,
  calculateRefund,
  localTimeToUtc,
  NON_REFUNDABLE_RECOMMENDED_DISCOUNT_PERCENT,
  checkNonRefundable,
  comparableRefundableCents,
  recommendedNonRefundableMaxCents,
  earlyDepartureRange,
  snapshotTier,
  type CancellationTier,
  type NightValue,
  type PolicySnapshot,
  refundCancelsBooking,
} from "./cancellation";
import { LEGACY_EARLY_DEPARTURE_KEPT_NIGHTS, POLICY_VERSION } from "./policy-rules";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const ARRIVAL = "2026-11-10";
/** 15:00 in Amsterdam on 10 Nov (CET, UTC+1). */
const CHECK_IN_AT = new Date("2026-11-10T14:00:00.000Z");
const CONFIRMED_AT = new Date("2026-10-01T10:00:00.000Z");

function nightsFrom(arrival: string, count: number, priceCents = 10000, touristTaxCents = 300): NightValue[] {
  const start = Date.parse(`${arrival}T00:00:00Z`);
  return Array.from({ length: count }, (_, i) => ({
    date: new Date(start + i * DAY).toISOString().slice(0, 10),
    priceCents,
    touristTaxCents,
  }));
}

/** The Annex B worked example: 5 nights at €100, €3 tourist tax per night, €515 paid. */
const FIVE_NIGHTS = nightsFrom(ARRIVAL, 5);

function snapshot(tier: CancellationTier, confirmedAt = CONFIRMED_AT): PolicySnapshot {
  return buildPolicySnapshot({
    tier,
    timeZone: "Europe/Amsterdam",
    checkInTime: "15:00",
    arrivalDate: ARRIVAL,
    confirmedAt,
  });
}

const cancelAt = (msBeforeCheckIn: number) => ({
  kind: "guest_cancellation" as const,
  at: new Date(CHECK_IN_AT.getTime() - msBeforeCheckIn),
});

describe("localTimeToUtc", () => {
  test("winter time in Amsterdam is UTC+1", () => {
    expect(localTimeToUtc("2026-11-03", "15:00", "Europe/Amsterdam").toISOString()).toBe(
      "2026-11-03T14:00:00.000Z",
    );
  });

  test("summer time in Amsterdam is UTC+2", () => {
    expect(localTimeToUtc("2026-07-01", "15:00", "Europe/Amsterdam").toISOString()).toBe(
      "2026-07-01T13:00:00.000Z",
    );
  });

  test("the afternoon of the day clocks go back is already winter time", () => {
    expect(localTimeToUtc("2026-10-25", "15:00", "Europe/Amsterdam").toISOString()).toBe(
      "2026-10-25T14:00:00.000Z",
    );
  });

  test("another zone: Lisbon summer is UTC+1", () => {
    expect(localTimeToUtc("2026-07-01", "15:00", "Europe/Lisbon").toISOString()).toBe(
      "2026-07-01T14:00:00.000Z",
    );
  });

  test("accepts HH:MM:SS as Postgres returns a time column", () => {
    expect(localTimeToUtc("2026-11-03", "15:00:00", "Europe/Amsterdam").toISOString()).toBe(
      "2026-11-03T14:00:00.000Z",
    );
  });
});

describe("snapshotTier", () => {
  test("a refundable rate follows the property tier", () => {
    expect(snapshotTier("standard", true)).toBe("standard");
  });

  test("a non-refundable rate is Non-refundable whatever the property tier", () => {
    expect(snapshotTier("flex", false)).toBe("non_refundable");
  });
});

describe("buildPolicySnapshot", () => {
  test("check-in is the property's check-in time on the arrival date", () => {
    expect(snapshot("flex").checkInAt.toISOString()).toBe(CHECK_IN_AT.toISOString());
  });

  test("records the policy version", () => {
    expect(snapshot("flex").policyVersion).toBe(POLICY_VERSION);
    expect(POLICY_VERSION).toBe("annex-b-2026-12-18-rev4");
  });

  test("Flex: free cancellation until 24 hours before check-in", () => {
    expect(snapshot("flex").fullRefundUntil?.getTime()).toBe(CHECK_IN_AT.getTime() - DAY);
  });

  test("Standard: free cancellation until 7 days before check-in", () => {
    expect(snapshot("standard").fullRefundUntil?.getTime()).toBe(CHECK_IN_AT.getTime() - 7 * DAY);
  });

  test("Non-refundable has no deadline", () => {
    expect(snapshot("non_refundable").fullRefundUntil).toBeNull();
  });
});

describe("calculateRefund — the Annex B worked examples", () => {
  const cases: [string, CancellationTier, number, number][] = [
    ["Flex, cancelled 2 days before", "flex", 2 * DAY, 51500],
    ["Flex, cancelled 10 hours before", "flex", 10 * HOUR, 1500],
    ["Standard, cancelled 10 days before", "standard", 10 * DAY, 51500],
    ["Standard, cancelled 3 days before", "standard", 3 * DAY, 1500],
    ["Non-refundable, cancelled 60 days before", "non_refundable", 60 * DAY, 1500],
  ];

  for (const [name, tier, before, refund] of cases) {
    test(`${name} → ${refund} cents back`, () => {
      const result = calculateRefund(snapshot(tier), FIVE_NIGHTS, cancelAt(before));
      expect(result.refund.totalCents).toBe(refund);
      expect(result.retained.totalCents).toBe(51500 - refund);
    });
  }

  test("any tier, travel ban at the destination → everything back", () => {
    const result = calculateRefund(snapshot("non_refundable"), FIVE_NIGHTS, { kind: "travel_restriction" });
    expect(result.refund.totalCents).toBe(51500);
    expect(result.rule).toBe("full_refund_carve_out");
  });

  test("host cancellation → everything back", () => {
    const result = calculateRefund(snapshot("standard"), FIVE_NIGHTS, { kind: "host_cancellation" });
    expect(result.refund).toEqual({ accommodationCents: 50000, touristTaxCents: 1500, totalCents: 51500 });
  });

  test("after the deadline only the tourist tax comes back", () => {
    const result = calculateRefund(snapshot("standard"), FIVE_NIGHTS, cancelAt(3 * DAY));
    expect(result.refund).toEqual({ accommodationCents: 0, touristTaxCents: 1500, totalCents: 1500 });
    expect(result.retained).toEqual({ accommodationCents: 50000, touristTaxCents: 0, totalCents: 50000 });
    expect(result.rule).toBe("no_refund_window");
  });
});

/** A booking made under Annex B rev. 3, before 18 Dec 2026: the rules it was made under still apply. */
const REV3 = "annex-b-2026-10-30-rev3";
const legacy = (tier: CancellationTier): PolicySnapshot => ({ ...snapshot(tier), policyVersion: REV3 });

/** Nights in a town that also taxes nights paid for but not stayed (Berlin): all of their tax. */
const taxedUnstayed = (nights: NightValue[]): NightValue[] =>
  nights.map((n) => ({ ...n, unstayedTaxCents: n.touristTaxCents }));

describe("calculateRefund — no-shows", () => {
  for (const tier of ["flex", "standard", "non_refundable"] as const) {
    test(`${tier}: a no-show keeps the room price and gets the tourist tax back`, () => {
      const result = calculateRefund(snapshot(tier), FIVE_NIGHTS, { kind: "no_show" });
      expect(result.refund).toEqual({ accommodationCents: 0, touristTaxCents: 1500, totalCents: 1500 });
      expect(result.retained).toEqual({ accommodationCents: 50000, touristTaxCents: 0, totalCents: 50000 });
      expect(result.rule).toBe("no_show");
    });
  }

  test("where the town also taxes nights not stayed, the tourist tax is kept too", () => {
    const result = calculateRefund(snapshot("flex"), taxedUnstayed(FIVE_NIGHTS), { kind: "no_show" });
    expect(result.refund.totalCents).toBe(0);
    expect(result.retained.totalCents).toBe(51500);
  });

  test("only the part of each night's tax the town charges on nights not stayed is kept", () => {
    const nights = FIVE_NIGHTS.map((n, i) => ({ ...n, unstayedTaxCents: i === 0 ? 300 : 0 }));
    expect(calculateRefund(snapshot("flex"), nights, { kind: "no_show" }).refund.touristTaxCents).toBe(1200);
  });

  for (const tier of ["flex", "standard", "non_refundable"] as const) {
    test(`${tier}, booked under rev. 3: nothing back, tourist tax included`, () => {
      const result = calculateRefund(legacy(tier), FIVE_NIGHTS, { kind: "no_show" });
      expect(result.refund.totalCents).toBe(0);
      expect(result.retained.totalCents).toBe(51500);
      expect(result.rule).toBe("no_show");
    });
  }
});

describe("calculateRefund — deadlines", () => {
  test("cancelling exactly on the deadline still gets the full refund", () => {
    const s = snapshot("flex");
    const result = calculateRefund(s, FIVE_NIGHTS, { kind: "guest_cancellation", at: s.fullRefundUntil! });
    expect(result.refund.totalCents).toBe(51500);
    expect(result.rule).toBe("full_refund_window");
  });

  test("one millisecond after the deadline only the tourist tax comes back", () => {
    const s = snapshot("flex");
    const at = new Date(s.fullRefundUntil!.getTime() + 1);
    expect(calculateRefund(s, FIVE_NIGHTS, { kind: "guest_cancellation", at }).refund.totalCents).toBe(1500);
  });

  test("there is no grace period after booking", () => {
    // Booked 5 days out on Standard, cancelled an hour later: already past the 7-day deadline.
    const confirmed = new Date(CHECK_IN_AT.getTime() - 5 * DAY);
    const s = snapshot("standard", confirmed);
    const at = new Date(confirmed.getTime() + HOUR);
    expect(calculateRefund(s, FIVE_NIGHTS, { kind: "guest_cancellation", at }).refund.totalCents).toBe(1500);
  });
});

describe("calculateRefund — early departure: the hotel decides", () => {
  const TEN_NIGHTS = nightsFrom(ARRIVAL, 10);
  const afterNight = (n: number, roomRefundCents?: number) => ({
    kind: "early_departure" as const,
    lastNightStayed: TEN_NIGHTS[n - 1].date,
    ...(roomRefundCents === undefined ? {} : { roomRefundCents }),
  });

  for (const tier of ["flex", "standard", "non_refundable"] as const) {
    test(`${tier}: leaves after night 2 of 10 — by default only the tax for nights 3–10 comes back`, () => {
      const result = calculateRefund(snapshot(tier), TEN_NIGHTS, afterNight(2));
      expect(result.refund).toEqual({ accommodationCents: 0, touristTaxCents: 2400, totalCents: 2400 });
      expect(result.retained.accommodationCents).toBe(100000);
      expect(result.rule).toBe("early_departure");
    });
  }

  test("the hotel refunds what it chooses of the unused nights, the last nights first", () => {
    const result = calculateRefund(snapshot("standard"), TEN_NIGHTS, afterNight(2, 25000));
    expect(result.refund).toEqual({ accommodationCents: 25000, touristTaxCents: 2400, totalCents: 27400 });
    expect(result.nightsRefunded.map((n) => n.share)).toEqual([0, 0, 0, 0, 0, 0.5, 1, 1]);
  });

  test("never more than the unused nights cost, never less than nothing", () => {
    expect(calculateRefund(snapshot("flex"), TEN_NIGHTS, afterNight(2, 999999)).refund.accommodationCents).toBe(80000);
    expect(calculateRefund(snapshot("flex"), TEN_NIGHTS, afterNight(2, -500)).refund.accommodationCents).toBe(0);
  });

  test("where the town taxes nights not stayed, only the refunded nights get their tax back", () => {
    const nights = taxedUnstayed(TEN_NIGHTS);
    expect(calculateRefund(snapshot("flex"), nights, afterNight(2)).refund.touristTaxCents).toBe(0);
    // Two and a half nights refunded: their tax back, the half night's tax by half, rounded for the guest.
    const result = calculateRefund(snapshot("flex"), nights, afterNight(2, 25000));
    expect(result.refund).toEqual({ accommodationCents: 25000, touristTaxCents: 750, totalCents: 25750 });
    expect(calculateRefund(snapshot("flex"), nights, afterNight(2, 80000)).refund.touristTaxCents).toBe(2400);
  });

  test("earlyDepartureRange: from nothing up to the unused nights' room price", () => {
    expect(earlyDepartureRange(snapshot("flex"), TEN_NIGHTS, TEN_NIGHTS[1].date)).toEqual({ minCents: 0, maxCents: 80000 });
  });

  describe("booked under rev. 3: the next 7 unused nights are kept", () => {
    for (const tier of ["flex", "standard", "non_refundable"] as const) {
      test(`${tier}: leaves after night 2 of 10 — night 10 and the tax for nights 3–10 come back`, () => {
        const result = calculateRefund(legacy(tier), TEN_NIGHTS, afterNight(2));
        expect(result.refund).toEqual({ accommodationCents: 10000, touristTaxCents: 2400, totalCents: 12400 });
        expect(result.rule).toBe("early_departure");
      });
    }

    test("seven or fewer unused nights: only their tourist tax comes back", () => {
      const result = calculateRefund(legacy("flex"), nightsFrom(ARRIVAL, 4), {
        kind: "early_departure",
        lastNightStayed: "2026-11-10",
      });
      expect(result.refund).toEqual({ accommodationCents: 0, touristTaxCents: 900, totalCents: 900 });
      expect(result.nightsRefunded).toEqual([
        { date: "2026-11-11", share: 0 },
        { date: "2026-11-12", share: 0 },
        { date: "2026-11-13", share: 0 },
      ]);
    });

    test("the hotel may refund more than the old rule, never less", () => {
      expect(calculateRefund(legacy("flex"), TEN_NIGHTS, afterNight(2, 0)).refund.accommodationCents).toBe(10000);
      expect(calculateRefund(legacy("flex"), TEN_NIGHTS, afterNight(2, 30000)).refund.accommodationCents).toBe(30000);
      expect(earlyDepartureRange(legacy("flex"), TEN_NIGHTS, TEN_NIGHTS[1].date)).toEqual({ minCents: 10000, maxCents: 80000 });
    });

    test("the unused nights' tax always comes back, whatever the town", () => {
      expect(calculateRefund(legacy("flex"), taxedUnstayed(TEN_NIGHTS), afterNight(2)).refund.touristTaxCents).toBe(2400);
    });

    test(`${LEGACY_EARLY_DEPARTURE_KEPT_NIGHTS} nights were kept`, () => {
      expect(LEGACY_EARLY_DEPARTURE_KEPT_NIGHTS).toBe(7);
    });
  });
});

describe("calculateRefund — money in whole cents", () => {
  test("no float drift on odd prices", () => {
    const nights = nightsFrom(ARRIVAL, 10, 3333, 0);
    const result = calculateRefund(legacy("flex"), nights, { kind: "early_departure", lastNightStayed: nights[0].date });
    expect(result.refund.accommodationCents).toBe(6666);
    expect(result.retained.accommodationCents).toBe(26664);
  });

  test("a 2-night €186.50 stay refunds to the exact cent", () => {
    // €93.25 a night, 6.5% tourist tax = 606 cents a night (606.125 rounded half up).
    const nights = nightsFrom(ARRIVAL, 2, 9325, 606);
    expect(calculateRefund(snapshot("standard"), nights, { kind: "host_cancellation" }).refund).toEqual({
      accommodationCents: 18650,
      touristTaxCents: 1212,
      totalCents: 19862,
    });
    const late = calculateRefund(snapshot("standard"), nights, cancelAt(3 * DAY));
    expect(late.refund).toEqual({ accommodationCents: 0, touristTaxCents: 1212, totalCents: 1212 });
    expect(late.retained).toEqual({ accommodationCents: 18650, touristTaxCents: 0, totalCents: 18650 });
  });
});

describe("comparableRefundableCents", () => {
  const none = { breakfast: false, lunch: false, dinner: false };
  const bb = { breakfast: true, lunch: false, dinner: false };
  const hb = { breakfast: true, lunch: false, dinner: true };
  const r = (priceCents: number, isRefundable: boolean, meals = none, open = true, roomId = "deluxe") => ({
    roomId,
    isRefundable,
    open,
    priceCents,
    meals,
  });

  test("the cheapest open refundable rate on the room with the same meals", () => {
    const nr = r(15000, false);
    expect(comparableRefundableCents(nr, [r(20000, true), r(25000, true, hb), r(99900, true)])).toBe(20000);
  });

  test("a refundable rate with more meals counts; one with fewer doesn't", () => {
    expect(comparableRefundableCents(r(13780, false, bb), [r(19610, true), r(26000, true, hb)])).toBe(26000);
  });

  test("closed rates, other rooms and other Non-refundable rates don't count", () => {
    const nr = r(15000, false);
    expect(comparableRefundableCents(nr, [r(10000, true, none, false), r(11000, true, none, true, "superior"), r(9000, false)])).toBeNull();
  });

  test("a package with dinner has nothing to compare with next to room-only rates", () => {
    expect(comparableRefundableCents(r(32000, false, hb), [r(20000, true), r(21200, true, bb)])).toBeNull();
  });
});

describe("checkNonRefundable", () => {
  test("cheaper than the comparable rate, and 10% cheaper meets the recommendation", () => {
    expect(checkNonRefundable(17649, 19610)).toEqual({
      kind: "below",
      comparableCents: 19610,
      lessCents: 1961,
      recommendedMaxCents: 17649,
      meetsRecommendation: true,
    });
  });

  test("a cent below is still below, short of the recommendation", () => {
    expect(checkNonRefundable(19609, 19610)).toMatchObject({ kind: "below", lessCents: 1, meetsRecommendation: false });
  });

  test("the same price or more is not below", () => {
    expect(checkNonRefundable(19610, 19610)).toEqual({ kind: "not_below", comparableCents: 19610, moreCents: 0, recommendedMaxCents: 17649 });
    expect(checkNonRefundable(20000, 19610)).toMatchObject({ kind: "not_below", moreCents: 390 });
  });

  test("with nothing to compare with it stands on its own", () => {
    expect(checkNonRefundable(50000, null)).toEqual({ kind: "alone" });
  });

  test("the recommended price is rounded down to the cent", () => {
    expect(recommendedNonRefundableMaxCents(10001)).toBe(9000);
    expect(NON_REFUNDABLE_RECOMMENDED_DISCOUNT_PERCENT).toBe(10);
  });
});

describe("checkInClosesAt", () => {
  test("the end of the arrival window on the arrival day", () => {
    expect(
      checkInClosesAt({ arrivalDate: "2026-11-10", checkInUntil: "22:00", timeZone: "Europe/Amsterdam" }).toISOString(),
    ).toBe("2026-11-10T21:00:00.000Z");
  });

  test("midnight after the arrival day when the property has no cut-off", () => {
    expect(
      checkInClosesAt({ arrivalDate: "2026-11-10", checkInUntil: null, timeZone: "Europe/Amsterdam" }).toISOString(),
    ).toBe("2026-11-10T23:00:00.000Z");
  });
});

describe("allowedActions", () => {
  const base = {
    checkInAt: CHECK_IN_AT,
    checkInClosesAt: new Date("2026-11-10T23:00:00Z"),
    checkOutDate: "2026-11-15",
    timeZone: "Europe/Amsterdam",
  };
  const at = (iso: string) => new Date(iso);

  test("confirmed, two days before arrival: cancel or goodwill only", () => {
    expect(allowedActions({ ...base, status: "confirmed", now: at("2026-11-08T12:00:00Z") })).toEqual([
      "cancel",
      "goodwill_refund",
    ]);
  });

  test("confirmed, on the morning of arrival: can be checked in", () => {
    expect(allowedActions({ ...base, status: "confirmed", now: at("2026-11-10T09:00:00Z") })).toEqual([
      "cancel",
      "mark_checked_in",
      "goodwill_refund",
    ]);
  });

  test("confirmed, after the arrival window closed: no-show and early departure open up", () => {
    expect(allowedActions({ ...base, status: "confirmed", now: at("2026-11-11T08:00:00Z") })).toEqual([
      "cancel",
      "mark_checked_in",
      "mark_no_show",
      "record_early_departure",
      "goodwill_refund",
    ]);
  });

  test("checked in: early departure and goodwill", () => {
    expect(allowedActions({ ...base, status: "checked_in", now: at("2026-11-12T08:00:00Z") })).toEqual([
      "record_early_departure",
      "goodwill_refund",
    ]);
  });

  test("after check-out an early departure can still be recorded, whatever the status", () => {
    const after = at("2026-11-16T08:00:00Z");
    expect(allowedActions({ ...base, status: "confirmed", now: after })).toEqual([
      "mark_no_show",
      "record_early_departure",
      "goodwill_refund",
    ]);
    for (const status of ["checked_in", "completed"] as const) {
      expect(allowedActions({ ...base, status, now: after })).toEqual(["record_early_departure", "goodwill_refund"]);
    }
  });

  test("a stay of one night has no early departure, during or after it", () => {
    const night = { ...base, checkOutDate: "2026-11-11" };
    expect(allowedActions({ ...night, status: "checked_in", now: at("2026-11-10T20:00:00Z") })).toEqual(["goodwill_refund"]);
    expect(allowedActions({ ...night, status: "checked_in", now: at("2026-11-12T08:00:00Z") })).toEqual(["goodwill_refund"]);
  });

  test("a host can mark a no-show until the review opens, not after", () => {
    // Check-out 15 Nov 11:00 Amsterdam; the review opens 24h later.
    const noShowUntil = new Date("2026-11-16T10:00:00Z");
    expect(allowedActions({ ...base, noShowUntil, status: "confirmed", now: at("2026-11-16T09:59:00Z") })).toContain(
      "mark_no_show",
    );
    expect(allowedActions({ ...base, noShowUntil, status: "confirmed", now: at("2026-11-16T10:00:00Z") })).not.toContain(
      "mark_no_show",
    );
  });

  for (const status of ["pending"] as const) {
    test(`${status}: nothing`, () => {
      expect(allowedActions({ ...base, status, now: at("2026-11-08T12:00:00Z") })).toEqual([]);
    });
  }
});

describe("freeCancellationUntil", () => {
  const stay = { timeZone: "Europe/Amsterdam", checkInTime: "15:00", arrivalDate: ARRIVAL };

  test("booking today, a refundable rate still has its free window", () => {
    expect(
      freeCancellationUntil({ ...stay, tier: "standard", now: new Date("2026-10-01T10:00:00Z") })?.toISOString(),
    ).toBe("2026-11-03T14:00:00.000Z");
  });

  test("once the window has passed there is no free cancellation for these dates", () => {
    expect(freeCancellationUntil({ ...stay, tier: "standard", now: new Date("2026-11-05T10:00:00Z") })).toBeNull();
  });

  test("Non-refundable never has one", () => {
    expect(freeCancellationUntil({ ...stay, tier: "non_refundable", now: new Date("2026-10-01T10:00:00Z") })).toBeNull();
  });
});

describe("reservationPolicy", () => {
  const input = {
    propertyTier: "standard" as const,
    isRefundable: true,
    timeZone: "Europe/Amsterdam",
    checkInTime: "15:00:00",
    arrivalDate: ARRIVAL,
    confirmedAt: CONFIRMED_AT,
    nightPrices: nightsFrom(ARRIVAL, 3).map(({ date, priceCents }) => ({ date, priceCents })),
    touristTaxRules: [
      {
        effectiveFrom: "2026-01-01",
        charges: [{ kind: "fixed" as const, amountCents: 300, perPerson: true, perNight: true, perRoom: false }],
        childrenExempt: false,
        maxNights: null,
      },
    ],
    adults: 2,
    children: 0,
  };

  test("snapshots the property tier for a refundable rate", () => {
    const { snapshot } = reservationPolicy(input);
    expect(snapshot.tier).toBe("standard");
    expect(snapshot.checkInAt.toISOString()).toBe(CHECK_IN_AT.toISOString());
  });

  test("a non-refundable rate is snapshotted as Non-refundable", () => {
    expect(reservationPolicy({ ...input, isRefundable: false }).snapshot.tier).toBe("non_refundable");
  });

  test("each night carries its price and its tourist tax", () => {
    expect(reservationPolicy(input).nights).toEqual([
      { date: "2026-11-10", priceCents: 10000, touristTaxCents: 600 },
      { date: "2026-11-11", priceCents: 10000, touristTaxCents: 600 },
      { date: "2026-11-12", priceCents: 10000, touristTaxCents: 600 },
    ]);
  });

  test("and, where the town taxes nights not stayed, the part of the tax owed on them", () => {
    const rules = input.touristTaxRules.map((r) => ({ ...r, taxesUnstayedNights: true }));
    expect(reservationPolicy({ ...input, touristTaxRules: rules }).nights).toEqual([
      { date: "2026-11-10", priceCents: 10000, touristTaxCents: 600, unstayedTaxCents: 600 },
      { date: "2026-11-11", priceCents: 10000, touristTaxCents: 600, unstayedTaxCents: 600 },
      { date: "2026-11-12", priceCents: 10000, touristTaxCents: 600, unstayedTaxCents: 600 },
    ]);
  });
});

describe("reservationPolicy with a once-per-booking tourist tax", () => {
  const input = {
    propertyTier: "standard" as const,
    isRefundable: true,
    timeZone: "Europe/Amsterdam",
    checkInTime: "15:00:00",
    arrivalDate: ARRIVAL,
    confirmedAt: CONFIRMED_AT,
    nightPrices: nightsFrom(ARRIVAL, 2).map(({ date, priceCents }) => ({ date, priceCents })),
    touristTaxRules: [
      {
        effectiveFrom: "2026-01-01",
        charges: [{ kind: "fixed" as const, amountCents: 500, perPerson: false, perNight: false, perRoom: false }],
        childrenExempt: false,
        maxNights: null,
      },
    ],
    adults: 2,
    children: 0,
  };

  test("the room that carries it has it on its first night", () => {
    expect(reservationPolicy(input).nights.map((n) => n.touristTaxCents)).toEqual([500, 0]);
    expect(reservationPolicy({ ...input, perBookingCharges: true }).nights.map((n) => n.touristTaxCents)).toEqual([500, 0]);
  });

  test("the booking's other rooms don't carry it", () => {
    expect(reservationPolicy({ ...input, perBookingCharges: false }).nights.map((n) => n.touristTaxCents)).toEqual([0, 0]);
  });
});

describe("review fixes", () => {
  const base = {
    checkInAt: CHECK_IN_AT,
    checkInClosesAt: new Date("2026-11-10T23:00:00Z"),
    checkOutDate: "2026-11-15",
    timeZone: "Europe/Amsterdam",
  };

  test("a guest can only cancel before check-in time; a host still can later", () => {
    const afterCheckIn = new Date("2026-11-10T16:00:00Z");
    expect(allowedActions({ ...base, status: "confirmed", now: afterCheckIn, actor: "guest" })).toEqual([]);
    expect(allowedActions({ ...base, status: "confirmed", now: afterCheckIn, actor: "host" })).toContain("cancel");
    expect(allowedActions({ ...base, status: "confirmed", now: new Date("2026-11-08T12:00:00Z"), actor: "guest" })).toEqual([
      "cancel",
    ]);
  });

  test("a host's refund cancels a confirmed booking until check-in time, and only then", () => {
    const beforeCheckIn = new Date(CHECK_IN_AT.getTime() - 1);
    expect(refundCancelsBooking({ status: "confirmed", checkInAt: CHECK_IN_AT, now: beforeCheckIn })).toBe(true);
    expect(refundCancelsBooking({ status: "confirmed", checkInAt: CHECK_IN_AT, now: CHECK_IN_AT })).toBe(false);
    for (const status of ["checked_in", "completed", "cancelled", "no_show"] as const) {
      expect(refundCancelsBooking({ status, checkInAt: CHECK_IN_AT, now: beforeCheckIn })).toBe(false);
    }
  });

  test("goodwill stays possible after a cancellation or a no-show", () => {
    const later = new Date("2026-11-12T10:00:00Z");
    expect(allowedActions({ ...base, status: "cancelled", now: later })).toEqual(["goodwill_refund"]);
    expect(allowedActions({ ...base, status: "no_show", now: later })).toEqual(["goodwill_refund"]);
  });

  test("a cut-off after midnight closes the arrival window the next day", () => {
    expect(
      checkInClosesAt({ arrivalDate: "2026-11-10", checkInTime: "15:00", checkInUntil: "01:00", timeZone: "Europe/Amsterdam" }).toISOString(),
    ).toBe("2026-11-11T00:00:00.000Z");
    expect(
      checkInClosesAt({ arrivalDate: "2026-11-10", checkInTime: "15:00", checkInUntil: "22:00", timeZone: "Europe/Amsterdam" }).toISOString(),
    ).toBe("2026-11-10T21:00:00.000Z");
  });
});

describe("isValidTimeZone", () => {
  test("accepts a real IANA zone and rejects unknown or empty ones", () => {
    expect(isValidTimeZone("Europe/Amsterdam")).toBe(true);
    expect(isValidTimeZone("Not/AZone")).toBe(false);
    expect(isValidTimeZone("")).toBe(false);
  });
});
