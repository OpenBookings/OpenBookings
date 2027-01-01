/**
 * The help docs state rules the code enforces: the commission rate, the
 * cancellation windows, the recommended Non-refundable price gap, the early-departure
 * and no-show rules. These tests read each number from the code that applies it, so a
 * change to the rule fails here until the docs say the same.
 *
 * Two kinds of check: the pages that explain a rule must state it, and a sweep
 * over every page finds any other place that names the rule with a different
 * number. When a sweep fails, fix the page, not the pattern.
 *
 * The sweeps also read a pull request's release note, which becomes the
 * changelog on the docs site: the release-note check writes it to a file and
 * passes its path as RELEASE_NOTE_FILE (see lib/release-notes.ts). A note that
 * names a rule must name it with the number the code uses. Better still, it
 * links to the help page instead of repeating it.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import {
  EXCEPTION_REQUEST_ANSWER_HOURS,
  FREE_CANCELLATION_HOURS,
  GUEST_PROBLEM_REPORT_HOURS,
  HOST_FIX_WINDOWS,
  HOST_REFUND_REVIEW_DAYS,
  LEGACY_EARLY_DEPARTURE_KEPT_NIGHTS,
  MAX_PRICE_LOWERING_PERCENT,
  MODERATION_DEADLINE_HOURS,
  MODERATION_RECORD_RETENTION_MONTHS,
  REPORT_EXPLANATION_MIN,
  NON_REFUNDABLE_RECOMMENDED_DISCOUNT_PERCENT,
  PRICE_CHANGE_CONFIRM_PERCENT,
  RATE_MEALS,
  REVIEW_OPENS_AFTER_LABEL,
  REVIEW_OPENS_AFTER_MS,
  REVIEW_WINDOW_DAYS,
  TOURIST_SERVICE_WORDS,
  checkNonRefundable,
  formatCancellationWindow,
  refundCancelsBooking,
} from "@openbookings/pricing";
import { FORMER_GUEST_LABEL } from "@openbookings/db/deleted-users";
import {
  CONSENT_RETENTION_YEARS,
  INVITATION_RETENTION_DAYS,
  ENQUIRY_NOTE_RETENTION_YEARS,
  PRICE_HISTORY_RETENTION_YEARS,
  SECURITY_LOG_RETENTION_YEARS,
  SUPPORT_CONTEXT_RETENTION_HOURS,
  SUPPORT_CONVERSATION_RETENTION_YEARS,
} from "@openbookings/db";
import {
  COMMISSION_CHANGE_NOTICE_DAYS,
  DEFAULT_COMMISSION_LABEL,
  DEFAULT_COMMISSION_RATE,
} from "@openbookings/stripe/commission-rate";
import { STRIPE_STANDARD_EEA_LABEL, stripeStandardFeeCents } from "@openbookings/stripe/stripe-pricing";
import { applicationFeeCents, commissionRefundDue } from "@openbookings/stripe/fees";
import {
  MAX_FEATURED_AMENITIES,
  MAX_PHOTO_MB,
  MIN_HOTEL_ROOMS,
  MIN_LISTING_PHOTOS,
  MIN_ROOM_PHOTOS,
  ROOM_DESCRIPTION_LENGTH,
  SIGN_REQUEST_TTL_DAYS,
} from "@openbookings/authz/host-onboarding";

const ROOT = join(import.meta.dir, "../content/docs");
const RELEASE_NOTE_FILE = process.env.RELEASE_NOTE_FILE;

function mdxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return mdxFiles(path);
    return entry.name.endsWith(".mdx") ? [path] : [];
  });
}

const pages = [
  ...mdxFiles(ROOT).map((path) => ({ name: relative(ROOT, path), path })),
  ...(RELEASE_NOTE_FILE ? [{ name: "release note", path: RELEASE_NOTE_FILE }] : []),
].map(({ name, path }) => ({
  name,
  text: readFileSync(path, "utf8"),
}));

const page = (name: string) => {
  const found = pages.find((p) => p.name === name);
  if (!found) throw new Error(`No docs page ${name}`);
  return found.text;
};

/** Every match of `pattern` across the docs, as "page: matched text" with its captures. */
function sweep(pattern: RegExp) {
  return pages.flatMap((p) =>
    [...p.text.matchAll(pattern)].map((m) => ({ where: `${p.name}: ${m[0]}`, groups: m.slice(1) })),
  );
}

/** "24 hours" → 24, "7 days" → 168, "24 h" → 24. */
function hours(amount: string, unit: string): number {
  return /^d/i.test(unit) ? Number(amount) * 24 : Number(amount);
}

test("the docs are found", () => {
  expect(pages.length).toBeGreaterThan(20);
  if (RELEASE_NOTE_FILE) expect(pages.some((p) => p.name === "release note")).toBe(true);
});

describe("commission", () => {
  test("the pages that explain it state the rate the code charges", () => {
    const stated = `**${DEFAULT_COMMISSION_LABEL} of the room price**`;
    expect(page("business/getting-paid/how-commission-works.mdx")).toContain(stated);
    expect(page("self-hosted/explanation/money-and-tax.mdx")).toContain(stated);
    expect(page("self-hosted/how-to/take-a-test-payment.mdx")).toContain(`OpenBookings' ${DEFAULT_COMMISSION_LABEL}`);
  });

  test("the worked example adds up at the current rate", () => {
    const fee = (300 * DEFAULT_COMMISSION_RATE).toFixed(2);
    expect(page("business/getting-paid/how-commission-works.mdx")).toContain(
      `The commission is ${DEFAULT_COMMISSION_LABEL} of €300: €${fee}.`,
    );
  });

  test("the pages that state the rate lock give the notice the homepage states", () => {
    expect(page("business/getting-paid/how-commission-works.mdx")).toContain(
      `Any change to the commission rate requires ${COMMISSION_CHANGE_NOTICE_DAYS} days' notice before taking effect`,
    );
    expect(page("business/look-it-up/limits.mdx")).toContain(
      `Any change to your commission rate requires ${COMMISSION_CHANGE_NOTICE_DAYS} days' notice.`,
    );
  });

  test("no page gives a commission change another notice period", () => {
    const stated = sweep(/commission[^.|\n]*?\b(\d+) days'? notice/gi);
    expect(stated.length).toBeGreaterThan(1);
    const wrong = stated.filter((s) => Number(s.groups[0]) !== COMMISSION_CHANGE_NOTICE_DAYS);
    expect(wrong.map((s) => s.where)).toEqual([]);
  });

  test("no page names another commission rate", () => {
    const stated = sweep(
      /(\d+(?:[.,]\d+)?)\s?% (?:commission|of the room price\*\*)|commission(?: rate)? (?:is|of) \**(\d+(?:[.,]\d+)?)\s?%|OpenBookings' (\d+(?:[.,]\d+)?)\s?%/gi,
    );
    expect(stated.length).toBeGreaterThan(0);
    const wrong = stated.filter((s) => `${s.groups.find(Boolean)!.replace(",", ".")}%` !== DEFAULT_COMMISSION_LABEL);
    expect(wrong.map((s) => s.where)).toEqual([]);
  });
});

describe("stripe fee", () => {
  test("no page names another standard Stripe card fee", () => {
    // "1.5% + €0.25" and the like: a percentage plus a fixed euro amount is how
    // Stripe's card fee is written. Any page or release note that states one must
    // state the constant the homepage and onboarding use.
    const stated = sweep(/(\d+(?:[.,]\d+)?)\s?% \+ €\s?(\d+(?:[.,]\d{1,2})?)/g);
    const wrong = stated.filter(
      (s) => `${s.groups[0]!.replace(",", ".")}% + €${s.groups[1]!.replace(",", ".")}` !== STRIPE_STANDARD_EEA_LABEL,
    );
    expect(wrong.map((s) => s.where)).toEqual([]);
  });
});

describe("cancellation windows", () => {
  test("the explanation states each tier's window", () => {
    const text = page("self-hosted/explanation/money-and-tax.mdx");
    expect(text).toContain(
      `**Flex** (free cancellation until ${formatCancellationWindow(FREE_CANCELLATION_HOURS.flex)} before arrival)`,
    );
    expect(text).toContain(`**Standard** (free until ${formatCancellationWindow(FREE_CANCELLATION_HOURS.standard)} before)`);
  });

  test("no page gives a tier another window", () => {
    // "Flex: free until 24 h before", "**Standard** (free until 7 days before)".
    const stated = sweep(/\b(Flex|Standard)\b[^.|\n]*?free[^.|\n]*?(\d+)\s?(h|hours?|days?)\b/g);
    expect(stated.length).toBeGreaterThan(0);
    const wrong = stated.filter((s) => {
      const tier = s.groups[0] === "Flex" ? "flex" : "standard";
      return hours(s.groups[1], s.groups[2]) !== FREE_CANCELLATION_HOURS[tier];
    });
    expect(wrong.map((s) => s.where)).toEqual([]);
  });
});

describe("Non-refundable rates (Host Agreement 1.9, Annex B B.4)", () => {
  const ratePlans = page("business/rates-and-availability/managing-rate-plans.mdx");

  test("the rate plan page states the recommended gap the dashboard suggests, as advice", () => {
    expect(ratePlans).toContain(`We recommend at least ${NON_REFUNDABLE_RECOMMENDED_DISCOUNT_PERCENT}% lower.`);
  });

  test("no page states another gap, or makes it a requirement", () => {
    const stated = sweep(/at least (\d+)\s?% (?:cheaper|lower|below|less|under)/gi);
    const wrong = stated.filter((s) => Number(s.groups[0]) !== NON_REFUNDABLE_RECOMMENDED_DISCOUNT_PERCENT);
    expect(wrong.map((s) => s.where)).toEqual([]);
    expect(sweep(/must be at least \d+\s?%/gi).map((s) => s.where)).toEqual([]);
  });

  test("the comparison counts meals only, the ones the code compares (comparableRefundableCents)", () => {
    const meals = RATE_MEALS.slice(0, -1).join(", ") + " and " + RATE_MEALS.at(-1);
    expect(ratePlans).toContain(`Only meals count: ${meals}.`);
    expect(ratePlans).toContain("include every meal the non-refundable plan includes");
    expect(ratePlans).toContain("Take the cheapest of those");
  });

  test("a price that isn't lower is warned about, never refused or hidden (checkNonRefundable)", () => {
    expect(checkNonRefundable(16_500, 16_500).kind).toBe("not_below");
    expect(ratePlans).toContain("If the non-refundable price isn't lower, you'll see a warning. You can save it anyway, and guests can still book it.");
    expect(ratePlans).toContain("they're never refused either: you get a notice instead");
  });

  test("the page says what a rate may not include, with words the rate editor checks (TOURIST_SERVICE_WORDS)", () => {
    expect(ratePlans).toContain("It may not include transport");
    for (const word of ["excursion", "tour", "ticket", "treatment", "rental"]) {
      expect(TOURIST_SERVICE_WORDS).toContain(word as (typeof TOURIST_SERVICE_WORDS)[number]);
      expect(ratePlans).toContain(word);
    }
  });

  test("the test data's Non-refundable prices are below the flexible ones, by at least the recommended gap", () => {
    // "Flexible €165 and Non-refundable €148": the seed shows a rate that
    // follows the advice, so the dashboard shows no warning on it.
    const pairs = sweep(/Flexible €(\d+) and Non-refundable €(\d+)/g);
    expect(pairs.length).toBeGreaterThan(0);
    const warned = pairs.filter((p) => {
      const check = checkNonRefundable(Number(p.groups[1]) * 100, Number(p.groups[0]) * 100);
      return check.kind !== "below" || !check.meetsRecommendation;
    });
    expect(warned.map((p) => p.where)).toEqual([]);
  });
});

describe("day-of-week rules", () => {
  test("the pricing page states how far a percentage and the day's rules together can lower a night", () => {
    const text = page("business/rates-and-availability/how-pricing-works.mdx");
    expect(text).toContain(`A percentage can be at most ${MAX_PRICE_LOWERING_PERCENT}%`);
    expect(text).toContain(`together never lower a night by more than ${MAX_PRICE_LOWERING_PERCENT}%`);
    expect(text).toContain("a second rule for a day a switched-on rule already prices is refused");
  });

  test("no page gives another limit", () => {
    const stated = sweep(/(?:percentage can be at most|lower (?:it|a night) by more than) (\d+)\s?%/gi);
    const wrong = stated.filter((s) => Number(s.groups[0]) !== MAX_PRICE_LOWERING_PERCENT);
    expect(wrong.map((s) => s.where)).toEqual([]);
  });
});

describe("price protection", () => {
  const text = page("business/rates-and-availability/how-pricing-works.mdx");

  test("the pricing page says from which change a host is asked first, and no page gives another", () => {
    expect(text).toContain(`changes by more than ${PRICE_CHANGE_CONFIRM_PERCENT}%, up or down, we first show you`);
    const stated = sweep(/price changes by more than (\d+)\s?%/gi);
    expect(stated.filter((s) => Number(s.groups[0]) !== PRICE_CHANGE_CONFIRM_PERCENT).map((s) => s.where)).toEqual([]);
  });

  test("the pricing page says how long the price history is kept", () => {
    expect(text).toContain(`We keep the history for ${PRICE_HISTORY_RETENTION_YEARS} years.`);
  });
});

describe("tourist tax charged once per booking", () => {
  // calculateTouristTax / perBookingCharges: a fixed amount with no "per" goes on one room of a booking.
  test("the pricing page says it is charged once, however many rooms", () => {
    expect(page("business/rates-and-availability/how-pricing-works.mdx")).toContain(
      "is charged once for the whole booking, however many rooms the guest books",
    );
  });

  test("the cancellations page says which room carries it", () => {
    expect(page("business/reservations/cancellations-and-no-shows.mdx")).toContain(
      "Tourist tax you charge once per booking is kept with the booking's first room.",
    );
  });
});

describe("early departure and no-shows (calculateRefund, earlyDepartureRange)", () => {
  const cancellations = () => page("business/reservations/cancellations-and-no-shows.mdx");

  test("the reservations page says the hotel chooses what to refund on leaving early", () => {
    expect(cancellations()).toContain(
      "how much of the room price of the unused nights to refund: nothing, all of it, or anything in between",
    );
  });

  // allowedActions: record_early_departure needs a night after the first, and has no end.
  test("the reservations page says an early departure can be recorded after check-out", () => {
    expect(cancellations()).toContain("After check-in time, also once the stay is over, for a stay of more than one night. You can record it once.");
  });

  test("the reservations page says a no-show gets the tourist tax back, unless the town taxes nights not stayed", () => {
    expect(cancellations()).toContain("You keep the room price. The guest gets the tourist tax back, unless your town also taxes nights");
    expect(cancellations()).toContain("after a no-show, you keep the room price and the tourist tax on the nights this rule covers;");
  });

  test("the property page explains the town option, off unless turned on (taxesUnstayedNights)", () => {
    const details = page("business/rooms-and-property/your-property-details.mdx");
    expect(details).toContain("**My town also taxes nights paid for but not stayed**");
    expect(details).toContain("It is off unless you turn it on.");
  });

  test("bookings made under the old rules keep the old number of nights (policyRules)", () => {
    expect(cancellations()).toContain(
      `For bookings made before 18 December 2026, a guest who leaves early pays for the next ${LEGACY_EARLY_DEPARTURE_KEPT_NIGHTS} unused nights`,
    );
  });

  // A rule stated under a heading that names its exception ("When your town
  // taxes nights not stayed", "Bookings made before 18 December 2026") is
  // that exception, not the general rule.
  const outsideExceptions = (pattern: RegExp) =>
    pages.flatMap((p) =>
      p.text
        .split(/\n(?=## )/)
        .filter((section) => !/^## .*(town|before 18 December 2026)/.test(section))
        .flatMap((section) => [...section.matchAll(pattern)].map((m) => `${p.name}: ${m[0]}`)),
    );

  test("no page keeps unused nights on leaving early, other than for old bookings", () => {
    expect(outsideExceptions(/(?:unused nights, the next|leaves? early[^.\n]*?the next) \d+\b/gi)).toEqual([]);
  });

  test("no page says a no-show loses the tourist tax, other than for its exceptions", () => {
    expect(outsideExceptions(/no-show[^.\n]*?(?:nothing back|keeps the full amount)[^.\n]*?tax/gi)).toEqual([]);
  });
});

describe("Refund booking (issueGoodwillRefund, commissionRefundDue)", () => {
  test("the reservations page says what the hotel chooses, and commission comes back on the room price only", () => {
    const cancellations = page("business/reservations/cancellations-and-no-shows.mdx");
    expect(cancellations).toContain("Fill in how much of the room price to refund, up to what is left, and tick the tourist tax to refund all that is left of it.");
    expect(cancellations).toContain("Commission comes back on the room price only.");
    expect(cancellations).toContain("Before check-in time, a refund cancels the booking, the same as **Cancel booking**. To refund for another reason, contact support.");
    const checkInAt = new Date("2026-11-10T14:00:00Z");
    expect(refundCancelsBooking({ status: "confirmed", checkInAt, now: new Date(checkInAt.getTime() - 1) })).toBe(true);
    expect(refundCancelsBooking({ status: "confirmed", checkInAt, now: checkInAt })).toBe(false);
    // €600 room price and €18 tourist tax, €27 commission: €6 of the tax refunded.
    const charge = { chargeAmount: 61_800, feeAmount: 2_700, feeRefunded: 0, chargeRefunded: 600 };
    expect(commissionRefundDue({ ...charge, roomPrice: { roomTotal: 60_000, roomRefunded: 0, refunded: 600 } })).toBe(0);
    expect(commissionRefundDue({ ...charge, roomPrice: { roomTotal: 60_000, roomRefunded: 600, refunded: 600 } })).toBe(27);
  });
});

describe("refunds OpenBookings makes, and requests for an exception (Host Agreement 5.1, B.5.5 to B.5.6A)", () => {
  const cancellations = () => page("business/reservations/cancellations-and-no-shows.mdx");

  test("the host's time to fix a problem, and to ask for a review", () => {
    const { arrivalDayMinutes, weekDays, withinWeekHours, earlierHours } = HOST_FIX_WINDOWS;
    expect(cancellations()).toContain(`- ${arrivalDayMinutes} minutes, if the problem is raised on the arrival day or during the stay;`);
    expect(cancellations()).toContain(`- ${withinWeekHours} hours, if it is raised 1 to ${weekDays} days before arrival;`);
    expect(cancellations()).toContain(`- ${earlierHours} hours, if it is raised more than ${weekDays} days before arrival.`);
    expect(cancellations()).toContain(`within ${HOST_REFUND_REVIEW_DAYS} days of being told`);
  });

  test("the guest's time to report a problem", () => {
    expect(cancellations()).toContain(`report the problem to us within ${GUEST_PROBLEM_REPORT_HOURS} hours of finding it`);
  });

  test("the host's time to answer a request for an exception", () => {
    expect(cancellations()).toContain(`You have ${EXCEPTION_REQUEST_ANSWER_HOURS} hours to answer, or until check-in time if that comes first. No answer counts as a no.`);
  });
});

describe("the review window (reviewWindow, hostNoShowDeadline)", () => {
  test("the cancellations page ends the host's no-show window when the review opens", () => {
    expect(page("business/reservations/cancellations-and-no-shows.mdx")).toContain(
      `until ${REVIEW_OPENS_AFTER_LABEL} after check-out.`,
    );
  });

  test("no page gives reviews or no-shows another period after check-out", () => {
    // "no-show … until 24 hours after check-out": the review's opening (the
    // no-show deadline too) or its close, nothing else.
    const stated = sweep(/(?:review|no-show)[^.\n]*?\b(\d+) (hours?|days?) after check-?out\b/gi);
    expect(stated.length).toBeGreaterThan(0);
    const allowed = [REVIEW_OPENS_AFTER_MS / 3_600_000, REVIEW_WINDOW_DAYS * 24];
    const wrong = stated.filter((s) => !allowed.includes(hours(s.groups[0]!, s.groups[1]!)));
    expect(wrong.map((s) => s.where)).toEqual([]);
  });
});

describe("review moderation", () => {
  test("the background jobs page states the deadline and the retention the code applies", () => {
    const text = page("self-hosted/how-to/schedule-the-background-jobs.mdx");
    expect(text).toContain(`publishes held ones after ${MODERATION_DEADLINE_HOURS} hours`);
    expect(text).toContain(`deletes moderation records ${MODERATION_RECORD_RETENTION_MONTHS} months after the decision`);
  });

  test("the reviews page states the deadline and how long moderation records are kept", () => {
    const text = page("business/reviews/index.mdx");
    expect(text).toContain(`If nobody has decided within ${MODERATION_DEADLINE_HOURS} hours`);
    expect(text).toContain(`deleted ${MODERATION_RECORD_RETENTION_MONTHS} months after the decision`);
    expect(text).toContain(`A report nobody decided on is deleted ${MODERATION_RECORD_RETENTION_MONTHS} months after it was made`);
    // What the code does beyond the deadline and the rewrite (publishOverdue, closeOldThread, the host's masked view).
    expect(text).toContain("If we can't tell which words broke a rule, it waits for a person instead of being published automatically.");
    expect(text).toContain("Your replies to the removed review, and the guest's answers to them, are deleted when the guest writes it again");
    expect(text).toContain('Until then you see them with the parts the check flagged replaced by "[removed]"');
  });

  test("the reviews page describes reports as the forms take them (createReviewReport)", () => {
    const text = page("business/reviews/index.mdx");
    expect(text).toContain("or **Illegal content** if you believe it breaks the law");
    expect(text).toContain(`explain why it's illegal, in at least ${REPORT_EXPLANATION_MIN} characters`);
    expect(text).toContain("confirm your report is accurate and complete");
    expect(text).toContain("We email you a confirmation straight away.");
    // deleteGuestReview deletes the thread.
    expect(text).toContain("If the guest deletes their review, your replies to it, and their answers, are deleted with it.");
    expect(text).toContain("If what you reported is deleted before we decide, by the guest or because they wrote a removed review again, your report closes and we email you why.");
    expect(text).toContain("which says a person decided it (no automated means are used to keep or remove content)");
    expect(text).toContain("or at an address they leave when they're not");
  });

  test("the reviews page gives the statement of reasons the emails and the page show (statementOfReasons)", () => {
    const text = page("business/reviews/index.mdx");
    expect(text).toContain("If our check holds one of your replies, we remove it, or it's published at the deadline with parts replaced, we send you a short email.");
    expect(text).toContain("whether a report or our check brought it up, whether automated means were used");
    expect(text).toContain("or that they judged it illegal under applicable law, with a note saying why");
    expect(text).toContain("You can also take the matter to court.");
    expect(text).toContain("If they agree, we put it back and tell you.");
  });

  test("no page gives the deadline another number of hours", () => {
    // "publishes held ones after 72 hours", "If nobody has decided within 72 hours".
    const stated = sweep(/\b(?:held|holds?|decided|publish(?:es|ed)?)\b[^.|\n]*?\b(\d+)\s?(?:h|hours?)\b/gi);
    expect(stated.length).toBeGreaterThan(1);
    const wrong = stated.filter((s) => Number(s.groups[0]) !== MODERATION_DEADLINE_HOURS);
    expect(wrong.map((s) => s.where)).toEqual([]);
  });

  test("no page keeps moderation records for another number of months", () => {
    const stated = sweep(/(?:moderation records|reports?)[^.|\n]*?\b(\d+) months\b/gi);
    const wrong = stated.filter((s) => Number(s.groups[0]) !== MODERATION_RECORD_RETENTION_MONTHS);
    expect(wrong.map((s) => s.where)).toEqual([]);
  });
});

describe("a guest who deletes their account", () => {
  // What apps/web/lib/account/deletion.ts and the "Former guest" fragments
  // (packages/db/src/deleted-users.ts) do to the records a host keeps.
  test("the privacy page says what hosts then see, under the label the code shows", () => {
    const text = page("business/account-and-access/your-data-and-privacy.mdx");
    expect(text).toContain("A guest can delete their account once they have no upcoming stays.");
    expect(text).toContain(`Reservations** still lists their stays, under **${FORMER_GUEST_LABEL}**`);
    expect(text).toContain("searching for their old name no longer finds the stays. You can still find a stay by its booking reference.");
    expect(text).toContain(`Messages** keeps the conversation, closed, under **${FORMER_GUEST_LABEL}**`);
    expect(text).toContain(`Reviews** they wrote stay on your property page as **${FORMER_GUEST_LABEL}**, without their name or country.`);
    expect(text).toContain(`are no longer sent to the guest. Your own notification emails name them **${FORMER_GUEST_LABEL}**.`);
  });
});

describe("what we keep about the people in the console", () => {
  // The Privacy notice for hosts states these periods; the help page repeats
  // the ones a host asks about, read from the constants the jobs use
  // (packages/db/src/host-retention.ts, support-tickets.ts, consent.ts).
  const text = page("business/account-and-access/your-data-and-privacy.mdx");

  test("the privacy page links the notice and states its periods", () => {
    expect(text).toContain("](https://business.openbookings.co/legal/host-privacy)");
    expect(text).toContain("Sign-in sessions are deleted when they expire");
    expect(text).toContain(`Team invitations are deleted ${INVITATION_RETENTION_DAYS} days after they're accepted or expire`);
    expect(text).toContain(`The security log (sign-ins, team changes, payout account changes, opened guest details and changes to security settings) is kept for ${SECURITY_LOG_RETENTION_YEARS} years`);
    expect(text).toContain(`Support conversations are deleted ${SUPPORT_CONVERSATION_RETENTION_YEARS} years after their last message`);
    // email_suppressions (0081): Lettermint's webhook removes the row when it lifts the block.
    expect(text).toContain("A note that we can't email an address is kept until it can receive email again.");
    expect(text).toContain("Your answers while setting up a hotel are deleted when setup finishes.");
    expect(text).toContain(
      `A request for someone else to accept the Host Agreement is deleted when they accept it, or when its link expires, ${SIGN_REQUEST_TTL_DAYS} days after the last email.`,
    );
  });

  test("the host-retention job deletes what the notice says, when it says", () => {
    const job = page("self-hosted/how-to/schedule-the-background-jobs.mdx");
    expect(job).toContain(
      `older than ${SECURITY_LOG_RETENTION_YEARS} years, and the note that a hotel below the room minimum asked to hear from us ${ENQUIRY_NOTE_RETENTION_YEARS} years after it asked`,
    );
  });

  test("no page names another consent-record period", () => {
    const stated = sweep(/consent records?[^.|\n]*?(\d+) years/gi);
    const wrong = stated.filter((s) => Number(s.groups[0]) !== CONSENT_RETENTION_YEARS);
    expect(wrong.map((s) => s.where)).toEqual([]);
  });

  test("no page names another period for the security log or support conversations", () => {
    const security = sweep(/security log[^.|\n]*?(\d+) years/gi);
    expect(security.filter((s) => Number(s.groups[0]) !== SECURITY_LOG_RETENTION_YEARS).map((s) => s.where)).toEqual([]);
    const support = sweep(/support conversations[^.|\n]*?(\d+) years/gi);
    expect(support.filter((s) => Number(s.groups[0]) !== SUPPORT_CONVERSATION_RETENTION_YEARS).map((s) => s.where)).toEqual([]);
  });
});

describe("host onboarding and going live", () => {
  // The rules come from @openbookings/authz/host-onboarding, which the
  // onboarding screens, the Overview checklist and the editor read too.
  const setUp = page("business/start-here/set-up-your-property.mdx");

  test("the set-up page states the room minimum, the photo minimum and the link's lifetime", () => {
    expect(setUp).toContain(`OpenBookings is for hotels with **${MIN_HOTEL_ROOMS} rooms or more**, for now.`);
    expect(setUp).toContain(`With fewer than ${MIN_HOTEL_ROOMS} rooms you can't continue for now.`);
    // apps/business/lib/support/server/small-hotel-enquiry.ts: a ticket a person answers, never Roy.
    expect(setUp).toContain("becomes a support conversation that a person answers, not the AI assistant");
    expect(setUp).toContain(`**Add photos**: at least ${MIN_LISTING_PHOTOS}, the hero image and ${MIN_LISTING_PHOTOS - 1} gallery photos`);
    expect(setUp).toContain(`The link works for ${SIGN_REQUEST_TTL_DAYS} days.`);
  });

  test("the property page states the photo minimum", () => {
    expect(page("business/rooms-and-property/your-property-details.mdx")).toContain(
      `Your hotel needs at least ${MIN_LISTING_PHOTOS} photos before it can go live: the **Hero image** behind your property name, and at least ${MIN_LISTING_PHOTOS - 1} photos in the **Gallery**`,
    );
  });

  test("the room pages state what a room type needs and how large a photo can be", () => {
    const rooms = page("business/rooms-and-property/room-types-and-rooms.mdx");
    expect(rooms).toContain(`a description of ${ROOM_DESCRIPTION_LENGTH.min} to ${ROOM_DESCRIPTION_LENGTH.max} characters`);
    expect(rooms).toContain(`**Photos**: at least ${MIN_ROOM_PHOTOS}, each with alt text`);
    expect(rooms).toContain(`Star up to ${MAX_FEATURED_AMENITIES} to show them on the room card`);
    const photos = page("business/rooms-and-property/photos.mdx");
    expect(photos).toContain(`A room type needs at least ${MIN_ROOM_PHOTOS} photos`);
    expect(photos).toContain(`up to ${MAX_PHOTO_MB} MB each`);
  });

  test("no page names another room minimum", () => {
    const stated = sweep(/(\d+)\+? rooms or more|fewer than (\d+) rooms|hotels with (\d+)\+ rooms/gi);
    expect(stated.length).toBeGreaterThan(0);
    const wrong = stated.filter((s) => Number(s.groups.find(Boolean)) !== MIN_HOTEL_ROOMS);
    expect(wrong.map((s) => s.where)).toEqual([]);
  });

  test("the limits page states how long the assistant's working copy is kept", () => {
    expect(page("business/look-it-up/limits.mdx")).toContain(`His working copy of them is kept for ${SUPPORT_CONTEXT_RETENTION_HOURS} hours.`);
  });

  test("no page names another photo minimum", () => {
    const stated = sweep(/at least (\d+)(?: photos)?,? (?:before it can go live|the hero image)|hotel needs at least (\d+) photos/gi);
    expect(stated.length).toBeGreaterThan(0);
    const wrong = stated.filter((s) => Number(s.groups.find(Boolean)) !== MIN_LISTING_PHOTOS);
    expect(wrong.map((s) => s.where)).toEqual([]);
  });

  test("no page gives the signing link another lifetime", () => {
    const stated = sweep(/link (?:works for|expires(?:, | after )?)(\d+) days/gi);
    expect(stated.length).toBeGreaterThan(0);
    const wrong = stated.filter((s) => Number(s.groups[0]) !== SIGN_REQUEST_TTL_DAYS);
    expect(wrong.map((s) => s.where)).toEqual([]);
  });

  test("the example booking adds up with the commission and Stripe's standard fee", () => {
    // apps/business/lib/payout-example.ts: three nights at €120.
    const guestPays = 3 * 12000;
    const commission = applicationFeeCents(guestPays, DEFAULT_COMMISSION_RATE);
    const stripe = stripeStandardFeeCents(guestPays);
    const euros = (cents: number) => `€${(cents / 100).toFixed(2)}`;
    expect(page("business/getting-paid/how-commission-works.mdx")).toContain(
      `Setup shows an example booking: three nights at €120.00, so the guest pays ${euros(guestPays)}. The commission is ${euros(commission)}, Stripe's fee at its standard rate for European cards is ${euros(stripe)}, and you receive ${euros(guestPays - commission - stripe)}.`,
    );
  });
});
