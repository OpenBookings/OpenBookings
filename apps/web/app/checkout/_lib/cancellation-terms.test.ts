import { describe, expect, test } from "bun:test";
import { EARLY_DEPARTURE_LINE, NO_SHOW_KEPT_LINE, NO_SHOW_LINE, TOURIST_TAX_KEPT_LINE } from "@openbookings/pricing";
import { checkoutCancellationTerms } from "./cancellation-terms";

const stay = {
  propertyTier: "flex" as const,
  timeZone: "Europe/Amsterdam",
  checkInTime: "15:00:00",
  arrivalDate: "2026-11-10",
  now: new Date("2026-10-05T10:00:00Z"),
};

describe("checkoutCancellationTerms", () => {
  test("a refundable rate shows the property tier with exact deadlines", () => {
    const terms = checkoutCancellationTerms({ ...stay, isRefundable: true });
    expect(terms.cancellationTier).toBe("flex");
    expect(terms.tierLabel).toBe("Flex");
    expect(terms.policyLines[0]).toBe("Free cancellation until Mon 9 Nov 2026, 15:00.");
    expect(terms.policyLines).toContain(NO_SHOW_LINE);
    expect(terms.policyLines).toContain(EARLY_DEPARTURE_LINE);
    expect(terms.requiresNonRefundableConsent).toBe(false);
  });

  test("carries the same policy as steps", () => {
    const terms = checkoutCancellationTerms({ ...stay, isRefundable: true });
    expect(terms.steps.map((s) => s.kind)).toEqual(["free", "after", "early_departure", "no_show"]);
  });

  test("where the town taxes nights not stayed, the guest is told before paying", () => {
    const terms = checkoutCancellationTerms({ ...stay, isRefundable: true, taxesUnstayedNights: true });
    expect(terms.policyLines).toContain(TOURIST_TAX_KEPT_LINE);
    expect(terms.policyLines).toContain(NO_SHOW_KEPT_LINE);
    expect(terms.steps.at(-1)?.detail).toBe("The hotel keeps the room price, and tourist tax the town charges on nights not stayed.");
  });

  test("a hold made under older rules shows those", () => {
    const terms = checkoutCancellationTerms({ ...stay, isRefundable: true, policyVersion: "annex-b-2026-10-30-rev3" });
    expect(terms.policyLines).toContain("If you leave early, the next 7 nights are charged and any nights after that are refunded.");
    expect(terms.policyLines).not.toContain(NO_SHOW_LINE);
  });

  test("a non-refundable rate asks the guest to confirm before paying", () => {
    const terms = checkoutCancellationTerms({ ...stay, isRefundable: false });
    expect(terms.cancellationTier).toBe("non_refundable");
    expect(terms.policyLines[0]).toBe("This rate is non-refundable.");
    expect(terms.requiresNonRefundableConsent).toBe(true);
  });

  test("a booking made inside 24 hours of the stay is past the free-cancellation deadline", () => {
    const terms = checkoutCancellationTerms({ ...stay, isRefundable: true, now: new Date("2026-11-10T08:00:00Z") });
    expect(terms.policyLines[0]).toBe("If you cancel now, the room price isn't refunded.");
  });
});
