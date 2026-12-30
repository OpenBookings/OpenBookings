import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  EXCEPTION_REQUEST_ANSWER_HOURS,
  FREE_CANCELLATION_HOURS,
  GUEST_PROBLEM_REPORT_HOURS,
  HOST_FIX_WINDOWS,
  HOST_REFUND_REVIEW_DAYS,
  LEGACY_EARLY_DEPARTURE_KEPT_NIGHTS,
  MASKED_TEXT,
  MODERATION_DEADLINE_HOURS,
  NON_REFUNDABLE_RECOMMENDED_DISCOUNT_PERCENT,
  RATE_MEALS,
  REVIEW_OPENS_AFTER_MS,
  REVIEW_WINDOW_DAYS,
  formatCancellationWindow,
} from "@openbookings/pricing";
import { COMMISSION_CHANGE_NOTICE_DAYS, DEFAULT_COMMISSION_LABEL } from "@openbookings/stripe/commission-rate";
import { HOST_AGREEMENT_VERSION, HOST_TERMINATION_NOTICE_DAYS } from "@openbookings/authz/host-agreement";
import { HOST_PRIVACY_PATH } from "@openbookings/authz/host-privacy";
import { HOST_AGREEMENT_VERSIONS, currentHostAgreement, getHostAgreementVersion } from "./host-agreement";

const text = (version: string) =>
  readFileSync(join(import.meta.dir, "../../content/legal/host-agreement", version, "en.mdx"), "utf8");

describe("Host Agreement registry", () => {
  test("the version hosts accept has published text", () => {
    expect(currentHostAgreement().version).toBe(HOST_AGREEMENT_VERSION);
    expect(text(HOST_AGREEMENT_VERSION)).toContain('export const title = "Host Agreement"');
  });

  test("versions are unique, dated and newest first", () => {
    const versions = HOST_AGREEMENT_VERSIONS.map((v) => v.version);
    expect(new Set(versions).size).toBe(versions.length);
    for (const v of HOST_AGREEMENT_VERSIONS) {
      expect(v.effectiveFrom).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(v.lastUpdated).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    const dates = HOST_AGREEMENT_VERSIONS.map((v) => v.effectiveFrom);
    expect([...dates].sort().reverse()).toEqual(dates);
  });
});

describe("In short (the onboarding agreement step)", () => {
  test("the version hosts accept has four lines, from its own Lead", () => {
    const { inShort } = currentHostAgreement();
    expect(inShort).toHaveLength(4);
  });

  test("the commission line states the commission constant, as the Lead does", () => {
    const { inShort } = currentHostAgreement();
    const line = inShort!.find((l) => l.includes("%"));
    expect(line).toBe(`${DEFAULT_COMMISSION_LABEL} of the room price incl. VAT`);
    expect(text(HOST_AGREEMENT_VERSION)).toContain(`Our commission is ${DEFAULT_COMMISSION_LABEL} of the room price including VAT`);
  });

  test("each line says something the Lead says", () => {
    const lead = text(HOST_AGREEMENT_VERSION).split("</Lead>")[0]!;
    expect(lead).toContain("Guests pay you directly");
    expect(lead).toContain("Never on tourist tax");
    expect(lead).toContain("Search ranks by price. Nothing is for sale.");
    expect(currentHostAgreement().inShort).toEqual([
      "Guests pay you directly",
      `${DEFAULT_COMMISSION_LABEL} of the room price incl. VAT`,
      "Never on tourist tax",
      "Ranked by price, nothing for sale",
    ]);
  });
});

// The facts the agreement states, checked against the code that implements
// them, so the text cannot quietly drift from the product again.
describe("Host Agreement registry keeps old versions", () => {
  test("1.8 stays registered, with the 10% minimum and the right to hide a Non-refundable rate", () => {
    expect(getHostAgreementVersion("1.8")).toBeDefined();
    // 10 is what 1.8 said, typed here because the constant it was checked
    // against (NON_REFUNDABLE_MIN_DISCOUNT_PERCENT) is gone: 1.9 made the
    // 10% a recommendation (NON_REFUNDABLE_RECOMMENDED_DISCOUNT_PERCENT).
    expect(text("1.8")).toContain("must be at least 10% lower than the price of at least one such refundable Rate Plan");
    expect(text("1.8")).toContain("on their own or at least 10% below a refundable rate");
    expect(text("1.8")).toContain("OpenBookings may hide or suspend a Non-refundable Rate Plan that does not meet B.4.2 until it does.");
  });

  test("1.7 stays registered, with the acceptance clause that had no link or emailed copy", () => {
    expect(getHostAgreementVersion("1.7")).toBeDefined();
    expect(text("1.7")).toContain("the Host account identifier, the name and role of the person accepting, and the IP address");
  });

  test("1.6 stays registered, with the report clause that had no illegal-content reason", () => {
    expect(getHostAgreementVersion("1.6")).toBeDefined();
    expect(text("1.6")).toContain("The Host may report a review, or a Guest's answer to its reply,");
  });

  test("1.5 stays registered, with the report clause that named no route", () => {
    expect(getHostAgreementVersion("1.5")).toBeDefined();
    expect(text("1.5")).toContain(
      "The Host may report a review that it considers breaches the Platform's review rules, and OpenBookings will assess it within a commercially reasonable time;",
    );
  });

  test("1.4 stays registered, with the rule that a Non-refundable rate needs a refundable one", () => {
    expect(getHostAgreementVersion("1.4")).toBeDefined();
    expect(text("1.4")).toContain("may only be offered for a room type and dates for which the Host also offers");
  });

  test("1.3 stays registered as an archived version", () => {
    const old = getHostAgreementVersion("1.3");
    expect(old).toBeDefined();
    expect(old!.version).not.toBe(HOST_AGREEMENT_VERSION);
    expect(text("1.3")).toContain("in the same proportion as the refunded amount bears to the total amount paid");
  });
});

describe("Host Agreement 1.12 states what the code does", () => {
  const body = text("1.12");
  const reviews = body.slice(body.indexOf("### 6.5 Guest Reviews"), body.indexOf("### 6.6"));

  test("names the licence the code is under", () => {
    expect(body).toContain("AGPL-3.0-only");
    expect(body).not.toMatch(/Mozilla|MPL/);
  });

  test("describes direct charges, not collecting or holding guest money", () => {
    expect(body).not.toMatch(/destination charge|payment collection agent|Reconciliation Period|rolling reserve/i);
    expect(body).toContain("OpenBookings never receives, holds, or controls Guest payments");
  });

  test("states the commission and its base", () => {
    expect(body).toContain(`${DEFAULT_COMMISSION_LABEL} of the Accommodation Price`);
    expect(body).toMatch(/never charged on Tourist Tax or on Pay-at-Property Extras/);
  });

  test("uses the cancellation tiers the code has", () => {
    expect(body).toContain(`**Flex** | ${formatCancellationWindow(FREE_CANCELLATION_HOURS.flex)} before Check-in Time`);
    expect(body).toContain(
      `**Standard** | ${formatCancellationWindow(FREE_CANCELLATION_HOURS.standard)} before Check-in Time`,
    );
    expect(body).not.toMatch(/Moderate|Strict/);
  });

  test("returns commission in proportion to the room price refunded, never counting tourist tax", () => {
    expect(body).not.toMatch(/refunded amount bears to the total amount paid|in proportion to the amount refunded/);
    expect(body).toContain(
      "in the same proportion as the refunded part of the Accommodation Price bears to the full Accommodation Price",
    );
    expect(body).toContain("Tourist Tax is never part of this proportion");
    expect(body).toMatch(/80% of the Accommodation Price back, OpenBookings returns 80% of its Commission/);
  });

  test("refunds made in Stripe return no commission; lost disputes count against the whole payment", () => {
    expect(body).toContain("directly in its own Stripe Dashboard (Section 5.1), return no Commission");
    expect(body).toContain(
      "OpenBookings returns its Commission in the same proportion as the amount lost bears to the full amount the Guest paid",
    );
    expect(body).toContain("The Host remains responsible for the Tourist Tax on such refunds");
    expect(body).toContain("OpenBookings never holds it");
  });

  test("3.5 and B.5.1: a no-show keeps the room price and gets the tourist tax back (calculateRefund, no_show)", () => {
    expect(body).toContain("The Host keeps the Accommodation Price, and the Commission on the Booking stands");
    expect(body).toContain("the Accommodation Price and Non-Delivered Services are not refunded. Tourist Tax is refunded as set out in B.5.3.");
  });

  test("B.5.2: on leaving early the Host decides, from nothing up to all of it (earlyDepartureRange)", () => {
    expect(body).toContain(
      "the Host decides how much of the Accommodation Price of the Unused Nights to refund, from nothing up to all of it",
    );
  });

  test("5.1: a goodwill refund is any room price up to what is left, and all tourist tax left or none (planGoodwill)", () => {
    expect(body).toContain(
      "give a goodwill refund of any part of the Accommodation Price up to what is left of it, all Tourist Tax that is left, or both, through the business portal",
    );
  });

  test("B.5.3 and 4.6: tourist tax follows the stay unless the town taxes nights not stayed (taxesUnstayedNights)", () => {
    expect(body).toContain("Tourist Tax for nights the Guest does not stay is refunded in full, including after a no-show or an early departure");
    expect(body).toContain("Tourist Tax after a no-show or an early departure is refunded only for nights whose Accommodation Price is refunded, and in the same proportion");
    expect(body).toContain("The Host warrants that each of its rules says this only where the municipality's rules require it");
  });

  test("B.5.3A: bookings made under the old rules keep them (isLegacyPolicy)", () => {
    expect(body).toContain("**B.5.3A Bookings made before 18 December 2026.**");
    expect(body).toContain(`the next ${LEGACY_EARLY_DEPARTURE_KEPT_NIGHTS} Unused Nights are not refunded and any further Unused Nights are refunded in full`);
    expect(body).toContain("after a no-show, no amount is refunded, including Tourist Tax.");
  });

  test("B.6: the no-show rows match the refund code (€15 tax back, or nothing where the town taxes it)", () => {
    expect(body).toContain("| Any Tier, no-show | €500 | €15 (Tourist Tax) |");
    expect(body).toContain("| Any Tier, no-show, where the town also taxes nights not stayed | €515 | €0 |");
  });

  test("5.1: the host gets a first chance to fix a problem (HOST_FIX_WINDOWS) and can ask for a review (HOST_REFUND_REVIEW_DAYS)", () => {
    const refunds = body.slice(body.indexOf("### 5.1"), body.indexOf("### 5.2"));
    const { arrivalDayMinutes, weekDays, withinWeekHours, earlierHours } = HOST_FIX_WINDOWS;
    expect(refunds).toContain("OpenBookings never pays a refund from its own funds.");
    expect(refunds).toContain("offering the Guest an equal or better alternative");
    expect(refunds).toContain(`- ${arrivalDayMinutes} minutes, if the problem is raised on the arrival day or during the stay;`);
    expect(refunds).toContain(`- ${withinWeekHours} hours, if it is raised 1 to ${weekDays} days before the arrival day;`);
    expect(refunds).toContain(`- ${earlierHours} hours, if it is raised more than ${weekDays} days before the arrival day.`);
    expect(refunds).toContain(`within ${HOST_REFUND_REVIEW_DAYS} days of being told about it`);
    expect(refunds).toContain("A person at OpenBookings looks at the request and answers it.");
  });

  test("B.5.5: the guest reports within GUEST_PROBLEM_REPORT_HOURS and keeps their legal rights", () => {
    const b55 = body.split("\n").find((l) => l.startsWith("**B.5.5 "))!;
    expect(b55).toContain(`within ${GUEST_PROBLEM_REPORT_HOURS} hours of finding it, unless the Guest could not reasonably report it sooner, and gives the Host the chance to fix it`);
    expect(b55).toContain("This does not affect the Guest's rights under the law.");
  });

  test("B.5.6: declared events need no individual evidence, and an event mid-stay refunds the nights not yet stayed", () => {
    const b56 = body.slice(body.indexOf("**B.5.6 "), body.indexOf("**B.5.6A "));
    expect(b56).toContain("OpenBookings may declare an event for an area and dates");
    expect(b56).toContain("gets the refund on request, without giving individual evidence");
    expect(b56).toContain("a person at OpenBookings reviews it");
    expect(b56).toContain("the nights not yet stayed are then refunded in full, including their Tourist Tax");
  });

  test("B.5.6A: the host answers an exception request within EXCEPTION_REQUEST_ANSWER_HOURS; silence is a no", () => {
    const b56a = body.split("\n").find((l) => l.startsWith("**B.5.6A "))!;
    expect(b56a).toContain(`within ${EXCEPTION_REQUEST_ANSWER_HOURS} hours after OpenBookings passes the request on, or by the Check-in Time if that comes first`);
    expect(b56a).toContain("No answer counts as declined. OpenBookings tells the Guest the outcome either way.");
    expect(b56a).toContain("through a goodwill refund in the business portal");
  });

  test("1.9 stays registered with the 7-night early departure", () => {
    expect(getHostAgreementVersion("1.9")).toBeDefined();
    expect(text("1.9")).toContain(`the next ${LEGACY_EARLY_DEPARTURE_KEPT_NIGHTS} Unused Nights are not refunded`);
  });

  test("1.10's Lead adds only the leaving-early line", () => {
    const old = text("1.9").split("</Lead>")[0]!.split("\n");
    const changed = body.split("</Lead>")[0]!.split("\n").filter((l) => !old.includes(l));
    expect(changed).toEqual([
      "- If a guest leaves early, you decide how much of the unused nights to refund. Tourist tax for nights not stayed goes back to the guest, also after a no-show, unless your town taxes those nights too and your tourist tax rule says so.",
    ]);
  });

  test("4.2 and 11.2 give the commission change notice the homepage states (COMMISSION_CHANGE_NOTICE_DAYS)", () => {
    expect(body).toContain(
      `OpenBookings may change the Commission rate by giving at least thirty (${COMMISSION_CHANGE_NOTICE_DAYS}) days' written notice in accordance with Section 11.2.`,
    );
    expect(body).toContain(`A change to the Commission rate requires at least thirty (${COMMISSION_CHANGE_NOTICE_DAYS}) days' notice (Section 4.2).`);
  });

  test("8.2 gives the termination notice the homepage FAQ states (HOST_TERMINATION_NOTICE_DAYS)", () => {
    expect(body).toContain(`Either Party may terminate this Agreement by providing thirty (${HOST_TERMINATION_NOTICE_DAYS}) days' written notice`);
  });

  test("6.5 opens and closes reviews when the review code does (reviewWindow)", () => {
    expect(reviews).toContain(
      `A review opens twenty-four (${REVIEW_OPENS_AFTER_MS / 3_600_000}) hours after the booked check-out time and stays open for thirty (${REVIEW_WINDOW_DAYS}) days.`,
    );
  });

  test("6.5 links the review rules and describes the check, the deadline and the masking", () => {
    expect(reviews).toContain("](https://openbookings.co/legal/review-rules)");
    expect(reviews).toContain(`(${MODERATION_DEADLINE_HOURS}) hours`);
    expect(reviews).toContain(`"${MASKED_TEXT}"`);
    expect(reviews).toContain("provider based in the EU");
    expect(reviews).toContain("If OpenBookings cannot tell which words broke a rule, the text waits for a person instead of being published automatically");
  });

  test("6.5 says a deleted review takes its thread with it (deleteGuestReview)", () => {
    expect(reviews).toContain("A Guest may delete their own review at any time; the Host's replies to it, and the Guest's answers to them, are deleted with it.");
  });

  test("6.5 says a rewritten review starts a new thread", () => {
    expect(reviews).toContain(
      "The Host's replies to the removed review, and the Guest's answers to them, are deleted when the Guest writes it again, and the Host may reply to the new review",
    );
  });

  test("6.5 names the report route, for reviews and guests' answers; a reported review stays visible while it is assessed", () => {
    expect(reviews).toContain("The Host may report a review, or a Guest's answer to its reply,");
    expect(reviews).toContain("using **Report** on it in **Reviews**");
    expect(reviews).toContain("A reported review stays visible while OpenBookings assesses it");
    expect(reviews).toContain("OpenBookings confirms receipt by email");
    expect(reviews).toContain("If the reported content is deleted before OpenBookings decides, the report closes and OpenBookings tells the Host why");
    expect(reviews).toContain("tells the Host the outcome by email and on its **Reviews** page, including whether automated means were used to decide it");
  });

  test("6.5 lets the host report illegal content with an explanation, and asks for the good-faith statement", () => {
    expect(reviews).toContain("that it considers breaches the review rules or is illegal");
    expect(reviews).toContain("A report of illegal content must explain why the content is illegal");
    expect(reviews).toContain("every report must confirm that it is accurate and complete to the best of the Host's knowledge");
  });

  test("6.5 keeps the host out of moderation, and nobody edits a review", () => {
    expect(reviews).toContain("The Host cannot approve, hold, or remove reviews");
    expect(reviews).toContain("never edits");
    expect(reviews).toContain("never removes a review for its score");
    expect(reviews).toContain("only for breaking the review rules, or where the law requires it");
  });

  test("6.5 tells authors of removed and deadline-masked content by email, with the details on their page", () => {
    expect(reviews).toContain("When content is held by the automatic check, removed, or published at the deadline with parts replaced");
    expect(reviews).toContain("sends its author a short email, as a statement of reasons under the EU Digital Services Act");
    expect(reviews).toContain("for the Host on its **Reviews** page");
    expect(reviews).toContain("whether a report or the automatic check brought it up");
    expect(reviews).toContain("whether automated means were used, which they are only to hold content and to replace parts at the deadline, never to remove it");
    expect(reviews).toContain("or that OpenBookings judged the content illegal under applicable law");
    expect(reviews).toContain("The author may also take the matter to court.");
    expect(reviews).toContain("looks at it again and, if they agree, puts it back and tells the author");
    expect(reviews).toContain("When content is kept, OpenBookings does not email its author; anyone who reported it is told the outcome");
  });

  test("names Mistral for the review checks as well as support", () => {
    expect(body).toContain("Mistral (AI support assistant and review checks)");
  });

  test("names no retired providers", () => {
    expect(body).not.toMatch(/Postmark|Google Cloud/);
  });
});

describe("Host Agreement 1.12 keeps the onboarding of 1.8", () => {
  const body = text("1.12");
  const clause = (from: string, to: string) => body.slice(body.indexOf(from), body.indexOf(to));
  const onboarding = clause("### 2.2", "### 2.3");
  const taxes = clause("### 4.6", "### 4.7");
  const acceptance = clause("### 11.6", "### 11.7");
  const providers = clause("### A.4", "### A.5");

  test("is the version hosts accept now", () => {
    expect(HOST_AGREEMENT_VERSION).toBe("1.12");
  });

  test("1.11 changed only who hosts the apps", () => {
    expect(text("1.11").replace("[HOSTING] (hosting)", "Scaleway (hosting)")).toBe(text("1.10"));
  });

  test("1.12 changed only what a goodwill refund can be", () => {
    expect(getHostAgreementVersion("1.11")).toBeDefined();
    const now = "a goodwill refund of any part of the Accommodation Price up to what is left of it, all Tourist Tax that is left, or both,";
    expect(body.replace(now, "a goodwill refund of any amount up to what is left on the Booking,")).toBe(text("1.11"));
  });

  test("2.2: the portal opens once Stripe has the details; going live needs a connected account (completeOnboarding, goLiveBlockers)", () => {
    expect(onboarding).toContain("The business portal opens to the Host once Stripe has the Host's details, before Stripe's verification is complete");
    expect(onboarding).toContain("A Listing cannot go live, and Bookings cannot be made, until the Host's Stripe Account is connected");
    expect(onboarding).not.toContain("completing Stripe's verification;");
  });

  test("2.2 and 4.6: the rates confirmation is given on the rates page, by an owner or admin, before setting rates", () => {
    expect(onboarding).toContain("through an owner or administrator of the Host's organisation and on the rates page of the business portal");
    expect(onboarding).toContain("do not include Tourist Tax");
    expect(taxes).toContain("on the rates page of the business portal, before it can set its rates");
  });

  test("4.6: DAC7 names the TIN/RSIN and registered address collected at onboarding", () => {
    expect(taxes).toContain("its tax identification number (for a Dutch company, its RSIN) and its registered address, which the Host gives during onboarding");
    expect(onboarding).toContain("tax identification number (for a Dutch company, its RSIN) and registered address");
  });

  test("11.6: an authorised signatory may accept through a personal link; what is recorded; a copy is emailed", () => {
    expect(acceptance).toContain("by an authorised signatory of the Host, such as a director, through a personal link that a user of the Host's account sends to the signatory from the business portal");
    expect(acceptance).toContain("the timestamp, the IP address, the name, role and email address of the person accepting");
    expect(acceptance).toContain("the identifier of the Host account that accepted or, for acceptance through a link, that asked for it");
    expect(acceptance).toContain("OpenBookings emails a copy of the accepted version to the person accepting and, for acceptance through a link, to the Host account that asked for it");
    expect(body).toContain("or through a personal link sent from it, as set out in Section 11.6");
  });

  test("A.4 points to the Privacy notice for hosts for the host's own people", () => {
    expect(providers).toContain(`[Privacy notice for hosts](https://business.openbookings.co${HOST_PRIVACY_PATH})`);
  });

  test("1.8's Lead was unchanged from 1.7", () => {
    expect(text("1.8").split("</Lead>")[0]).toBe(text("1.7").split("</Lead>")[0]!);
  });
});

// Annex B B.4 as packages/pricing applies it: comparableRefundableCents,
// checkNonRefundable, NON_REFUNDABLE_RECOMMENDED_DISCOUNT_PERCENT, and the
// rate inclusions of rate-inclusions.ts.
describe("Host Agreement 1.9: Non-refundable rates and what a rate may include (Annex B B.4)", () => {
  const body = text("1.9");
  const lead = body.split("</Lead>")[0]!;
  const b4 = body.slice(body.indexOf("### B.4"), body.indexOf("### B.5"));
  const clause = (n: number) => b4.slice(b4.indexOf(`**B.4.${n}`), b4.indexOf(`**B.4.${n + 1}`) === -1 ? undefined : b4.indexOf(`**B.4.${n + 1}`));

  test("B.4.1: a Non-refundable rate may stand alone", () => {
    expect(clause(1)).toContain("A Non-refundable Rate Plan may be offered on its own");
    expect(body).not.toContain("may only be offered for a room type and dates for which the Host also offers");
  });

  test("B.4.2: compared with the cheapest available refundable rate with every meal it has; nothing else counts", () => {
    const meals = RATE_MEALS.slice(0, -1).join(", ") + " and " + RATE_MEALS.at(-1);
    expect(clause(2)).toContain(`includes every meal (${meals}) that the Non-refundable Rate Plan includes`);
    expect(clause(2)).toContain("For a given room type, stay and number of guests");
    expect(clause(2)).toContain("available for booking for that stay");
    expect(clause(2)).toContain("parking, spa access, early check-in, late check-out, a welcome drink, or anything the Host describes in its own words");
    expect(clause(2)).toContain("lower than the price of the cheapest comparable refundable Rate Plan");
    expect(b4).not.toContain("at least one such refundable Rate Plan");
  });

  test("B.4.2 and the Lead: the gap is a recommendation, with the number the dashboard suggests", () => {
    expect(clause(2)).toContain(`OpenBookings recommends at least ${NON_REFUNDABLE_RECOMMENDED_DISCOUNT_PERCENT}% lower.`);
    expect(lead).toContain(`We recommend at least ${NON_REFUNDABLE_RECOMMENDED_DISCOUNT_PERCENT}% lower.`);
    expect(b4).not.toMatch(/must be at least \d+%/);
    expect(lead).not.toMatch(/at least \d+% below a refundable rate/);
  });

  test("B.4.3: side by side, chosen explicitly, a saving shown only against exactly the same meals", () => {
    expect(clause(3)).toContain("displays the Non-refundable and refundable Rate Plans side by side, with both prices");
    expect(clause(3)).toContain("requires the Guest to select the Non-refundable Rate Plan explicitly before paying");
    expect(clause(3)).toContain("only against a refundable Rate Plan for the same room type and stay that includes exactly the same meals, and only where the Non-refundable Rate Plan is lower");
  });

  test("B.4.4 and B.4.6: OpenBookings warns, and never hides or refuses a rate for its price", () => {
    expect(clause(4)).toContain("does not hide, suspend or refuse a Non-refundable Rate Plan because of its price");
    expect(clause(4)).toContain("OpenBookings warns the Host and the Non-refundable Rate Plan stays available for booking");
    expect(clause(6)).toContain("received from a channel manager or another connected system");
    expect(clause(6)).toContain("as a notice to the Host for a price received from a connected system");
    expect(body).not.toContain("may hide or suspend a Non-refundable Rate Plan");
    expect(lead).toContain("If it isn't lower, we warn you, but guests can still book it.");
  });

  test("B.4.5: no value the Host gives an inclusion is used", () => {
    expect(clause(5)).toContain("does not use any value the Host gives to an inclusion");
  });

  test("B.4.7: meals, drinks and the property's own facilities, but no transport or other tourist services (Package Travel Directive)", () => {
    expect(clause(7)).toContain("A Rate Plan may include meals, drinks and access to the property's own facilities.");
    expect(clause(7)).toContain(
      "It may not include transport of passengers, car rental, or other tourist services such as tickets to events, excursions, guided tours, spa treatments, ski passes or equipment rental, unless OpenBookings has approved it in writing under clause 6.7.",
    );
    expect(clause(7)).toContain("OpenBookings may review a Rate Plan that appears to include them and ask the Host to remove them.");
    expect(lead).toContain("It may not include transport, tickets, tours, treatments or other tourist services.");
  });

  test("the In short lines still hold: the Lead changed only its Non-refundable lines", () => {
    const old = text("1.8").split("</Lead>")[0]!;
    const changed = lead.split("\n").filter((l) => !old.split("\n").includes(l));
    expect(changed.every((l) => /Non-refundable|rate may include|tourist services/.test(l))).toBe(true);
  });
});
