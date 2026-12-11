import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  EARLY_DEPARTURE_KEPT_NIGHTS,
  FREE_CANCELLATION_HOURS,
  MASKED_TEXT,
  MODERATION_DEADLINE_HOURS,
  NON_REFUNDABLE_MIN_DISCOUNT_PERCENT,
  formatCancellationWindow,
} from "@openbookings/pricing";
import { DEFAULT_COMMISSION_LABEL } from "@openbookings/stripe/commission-rate";
import { HOST_AGREEMENT_VERSION } from "@openbookings/authz/host-agreement";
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

describe("Host Agreement 1.8 states what the code does", () => {
  const body = text("1.8");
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

  test("keeps the no-show rule: nothing refunded, commission stands", () => {
    expect(body).toContain("The Host keeps the full amount paid, and the Commission on the Booking stands");
    expect(body).toContain("no amount is refunded, including Tourist Tax and Non-Delivered Services");
  });

  test("lets a Non-refundable rate stand alone, 10% under a refundable rate beside it", () => {
    expect(body).toContain("A Non-refundable Rate Plan may be offered on its own");
    expect(body).toContain(
      `must be at least ${NON_REFUNDABLE_MIN_DISCOUNT_PERCENT}% lower than the price of at least one such refundable Rate Plan`,
    );
    expect(body).toContain(`on their own or at least ${NON_REFUNDABLE_MIN_DISCOUNT_PERCENT}% below a refundable rate`);
    expect(body).not.toContain("may only be offered for a room type and dates for which the Host also offers");
  });

  test("keeps the same early-departure nights as the refund code", () => {
    expect(body).toContain(`the next ${EARLY_DEPARTURE_KEPT_NIGHTS} Unused Nights are not refunded`);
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

describe("Host Agreement 1.8: the new onboarding", () => {
  const body = text("1.8");
  const clause = (from: string, to: string) => body.slice(body.indexOf(from), body.indexOf(to));
  const onboarding = clause("### 2.2", "### 2.3");
  const taxes = clause("### 4.6", "### 4.7");
  const acceptance = clause("### 11.6", "### 11.7");
  const providers = clause("### A.4", "### A.5");

  test("is the version hosts accept now", () => {
    expect(HOST_AGREEMENT_VERSION).toBe("1.8");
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

  test("the Lead is unchanged from 1.7, so the In short lines still hold", () => {
    expect(body.split("</Lead>")[0]).toBe(text("1.7").split("</Lead>")[0]!);
  });
});
