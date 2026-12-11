/**
 * The help docs state rules the code enforces: the commission rate, the
 * cancellation windows, the Non-refundable price gap, the early-departure
 * nights. These tests read each number from the code that applies it, so a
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
  EARLY_DEPARTURE_KEPT_NIGHTS,
  FREE_CANCELLATION_HOURS,
  MAX_PRICE_LOWERING_PERCENT,
  MODERATION_DEADLINE_HOURS,
  MODERATION_RECORD_RETENTION_MONTHS,
  REPORT_EXPLANATION_MIN,
  NON_REFUNDABLE_MIN_DISCOUNT_PERCENT,
  formatCancellationWindow,
  nonRefundableQualifies,
} from "@openbookings/pricing";
import { FORMER_GUEST_LABEL } from "@openbookings/db/deleted-users";
import {
  CONSENT_RETENTION_YEARS,
  INVITATION_RETENTION_DAYS,
  SECURITY_LOG_RETENTION_YEARS,
  SUPPORT_CONVERSATION_RETENTION_YEARS,
} from "@openbookings/db";
import { DEFAULT_COMMISSION_LABEL, DEFAULT_COMMISSION_RATE } from "@openbookings/stripe/commission-rate";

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

  test("no page names another commission rate", () => {
    const stated = sweep(
      /(\d+(?:[.,]\d+)?)\s?% (?:commission|of the room price\*\*)|commission(?: rate)? (?:is|of) \**(\d+(?:[.,]\d+)?)\s?%|OpenBookings' (\d+(?:[.,]\d+)?)\s?%/gi,
    );
    expect(stated.length).toBeGreaterThan(0);
    const wrong = stated.filter((s) => `${s.groups.find(Boolean)!.replace(",", ".")}%` !== DEFAULT_COMMISSION_LABEL);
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

describe("Non-refundable rates", () => {
  test("the rate plan page states the price gap the code checks", () => {
    expect(page("business/rates-and-availability/managing-rate-plans.mdx")).toContain(
      `must be at least ${NON_REFUNDABLE_MIN_DISCOUNT_PERCENT}% cheaper`,
    );
  });

  test("no page states another gap", () => {
    const stated = sweep(/at least (\d+)\s?% (?:cheaper|lower|below|less|under)/gi);
    const wrong = stated.filter((s) => Number(s.groups[0]) !== NON_REFUNDABLE_MIN_DISCOUNT_PERCENT);
    expect(wrong.map((s) => s.where)).toEqual([]);
  });

  test("the test data's Non-refundable prices would be offered next to the flexible ones", () => {
    // "Flexible €165 and Non-refundable €148": the seed must not ship a rate
    // the guest side hides.
    const pairs = sweep(/Flexible €(\d+) and Non-refundable €(\d+)/g);
    expect(pairs.length).toBeGreaterThan(0);
    const hidden = pairs.filter((p) => !nonRefundableQualifies(Number(p.groups[1]) * 100, [Number(p.groups[0]) * 100]));
    expect(hidden.map((p) => p.where)).toEqual([]);
  });
});

describe("day-of-week rules", () => {
  test("the pricing page states how far a percentage and the day's rules together can lower a night", () => {
    const text = page("business/rates-and-availability/how-pricing-works.mdx");
    expect(text).toContain(`A percentage can be at most ${MAX_PRICE_LOWERING_PERCENT}%`);
    expect(text).toContain(`together never lower it by more than ${MAX_PRICE_LOWERING_PERCENT}%`);
    expect(text).toContain("a second rule for a day a switched-on rule already prices is refused");
  });

  test("no page gives another limit", () => {
    const stated = sweep(/(?:percentage can be at most|lower it by more than) (\d+)\s?%/gi);
    const wrong = stated.filter((s) => Number(s.groups[0]) !== MAX_PRICE_LOWERING_PERCENT);
    expect(wrong.map((s) => s.where)).toEqual([]);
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

describe("early departure", () => {
  test("the reservations page states how many unused nights are kept", () => {
    expect(page("business/reservations/cancellations-and-no-shows.mdx")).toContain(
      `Of the unused nights, the next ${EARLY_DEPARTURE_KEPT_NIGHTS} are`,
    );
  });

  test("no page keeps another number of nights", () => {
    const stated = sweep(/(?:unused nights, the next|leaves? early[^.\n]*?the next) (\d+)\b/gi);
    const wrong = stated.filter((s) => Number(s.groups[0]) !== EARLY_DEPARTURE_KEPT_NIGHTS);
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
    expect(text).toContain(`The security log (sign-ins, team changes, payout account changes and opened guest details) is kept for ${SECURITY_LOG_RETENTION_YEARS} years`);
    expect(text).toContain(`Support conversations are deleted ${SUPPORT_CONVERSATION_RETENTION_YEARS} years after their last message`);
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
