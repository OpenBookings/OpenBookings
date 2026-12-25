import { REVIEW_RULES, statementOfReasons } from "@openbookings/pricing";
import { describe, expect, test } from "bun:test";
import {
  formatStayMonth,
  guestReviewInvitation,
  guestReviewPosted,
  guestReviewReplied,
  hostUnconfirmedStays,
  moderationMaskedNotice,
  moderationRemovedNotice,
  moderationHeldNotice,
  moderationRestoredNotice,
  reportClosed,
  reportOutcome,
  reportReceived,
} from "./review-mail";
import { readable } from "./test-html";
import type { ActionMail } from "./index";

/** One mail, its html as it reads. */
async function read<I>(compose: (input: I) => Promise<ActionMail>, input: I): Promise<ActionMail> {
  const { subject, html } = await compose(input);
  return { subject, html: readable(html) };
}

const invitation = {
  propertyName: "Hotel <Test>",
  checkOutDate: "2031-11-12",
  reviewUrl: "https://openbookings.co/review/abc",
  optOutUrl: "https://openbookings.co/review/abc/stop",
  closesAt: new Date("2031-12-12T10:00:00Z"),
};

describe("review mails", () => {
  test("the invitation names the month, never the dates, and escapes the property name", async () => {
    const mail = await read(guestReviewInvitation, invitation);
    expect(mail.subject).toBe("How was your stay at Hotel <Test>?");
    expect(mail.html).toContain("November 2031");
    expect(mail.html).not.toContain("12 Nov");
    expect(mail.html).toContain("Hotel &lt;Test&gt;");
    expect(mail.html).not.toContain("Hotel <Test>");
  });

  test("the invitation links to the review and to the opt-out", async () => {
    const mail = await read(guestReviewInvitation, invitation);
    expect(mail.html).toContain("https://openbookings.co/review/abc");
    expect(mail.html).toContain("https://openbookings.co/review/abc/stop");
    expect(mail.html).toContain("12 December");
  });

  test("the posted mail (emailed link, published) says it is posted and how to delete it", async () => {
    const posted = await read(guestReviewPosted, { propertyName: "Hotel", manageUrl: "https://x/y" });
    expect(posted.html).toContain("is posted");
    expect(posted.html).toContain("Didn't write this?");
  });

  test("the host warning lists each stay and the deadline", async () => {
    const mail = await read(hostUnconfirmedStays, {
      propertyName: "Hotel",
      stays: [
        { guestName: "Anna de Vries", checkInDate: "2031-11-10", checkOutDate: "2031-11-12" },
        { guestName: "Ben <b>", checkInDate: "2031-11-11", checkOutDate: "2031-11-12" },
      ],
      invitesAt: "Thu 13 Nov, 11:00",
      reservationsUrl: "https://business.openbookings.co/dashboard/bookings/reservations",
    });
    expect(mail.subject).toBe("2 stays at Hotel not marked as arrived");
    expect(mail.html).toContain("Anna de Vries");
    expect(mail.html).toContain("Ben &lt;b&gt;");
    expect(mail.html).toContain("Mon 10 Nov 2031 – Wed 12 Nov 2031");
    expect(mail.html).toContain("Thu 13 Nov, 11:00");
  });

  const replied = {
    propertyName: "Hotel",
    replyBody: "Thanks <b>Anna</b>",
    manageUrl: "https://openbookings.co/bookings/b1/review",
    settingsUrl: "https://openbookings.co/account/privacy",
  };

  test("the reply mail quotes the reply and escapes it", async () => {
    const mail = await read(guestReviewReplied, replied);
    expect(mail.subject).toBe("Hotel replied to your review");
    expect(mail.html).toContain("Thanks &lt;b&gt;Anna&lt;/b&gt;");
    expect(mail.html).not.toContain("<b>Anna</b>");
    // Line breaks as the hotel typed them.
    expect((await read(guestReviewReplied, { ...replied, replyBody: "One\nTwo" })).html).toMatch(/One<br\/?>Two/);
  });

  test("the reply mail links to the review page and the email setting", async () => {
    const mail = await read(guestReviewReplied, replied);
    expect(mail.html).toContain("https://openbookings.co/bookings/b1/review");
    expect(mail.html).toContain("See the reply");
    expect(mail.html).toContain("https://openbookings.co/account/privacy");
    expect(mail.html).toContain("Turn off review emails");
  });

  test("formatStayMonth", async () => {
    expect(formatStayMonth("2031-01-31")).toBe("January 2031");
  });
});

describe("moderation mails", () => {
  const removedNotice = { state: "removed" as const, rules: ["abuse" as const], note: null, decidedAt: null, illegal: false, trigger: "report" as const };
  const notice = {
    itemKind: "review" as const,
    audience: "guest" as const,
    propertyName: "Hotel <Test>",
    pageUrl: "https://openbookings.co/bookings/b1/review",
    statement: statementOfReasons(removedNotice, "review"),
  };

  test("the removal notice: what, how it came up, a person decided, the rule, how to object and court; links the page", async () => {
    const mail = await read(moderationRemovedNotice, notice);
    expect(mail.subject).toBe("Your review of Hotel <Test> was removed");
    expect(mail.html).toContain("Hotel &lt;Test&gt;");
    expect(mail.html).toContain("https://openbookings.co/bookings/b1/review");
    expect(mail.html).toContain("Removed: your review is no longer shown.");
    expect(mail.html).toContain("Someone reported it to us.");
    expect(mail.html).toContain("No automated means were used to make that decision.");
    expect(mail.html).toContain(`It broke these review rules: ${REVIEW_RULES.abuse.title}.`);
    expect(mail.html).toContain("You can also take the matter to court.");
    // Short: the note and the words are on the page, not in the mail.
    expect(mail.html).not.toContain("border-left");
    expect(mail.html).not.toContain(REVIEW_RULES.abuse.description);
  });

  test("illegal content: the ground says a person judged it illegal", async () => {
    const st = statementOfReasons({ ...removedNotice, rules: [], illegal: true, note: "Defamation." }, "review");
    expect((await read(moderationRemovedNotice, { ...notice, statement: st })).html).toContain("A person judged it illegal under applicable law.");
  });

  test("the masked notice says it is live with some parts removed, automatically", async () => {
    const st = statementOfReasons({ state: "masked", rules: ["links_contact"], published: "x", written: "y" }, "review");
    const mail = await read(moderationMaskedNotice, { ...notice, statement: st });
    expect(mail.subject).toBe("Your review of Hotel <Test> is live with some parts removed");
    expect(mail.html).toContain("https://openbookings.co/bookings/b1/review");
    expect(mail.html).toContain("Flagging it and replacing the parts were both automatic.");
  });

  test("the hold notice: not shown until a person checks it; via the emailed link, it asks who wrote it", async () => {
    const st = statementOfReasons({ state: "held", deadline: new Date(), publishesAtDeadline: true, rules: ["abuse"], checkRan: true }, "review");
    const mail = await read(moderationHeldNotice, { ...notice, statement: st });
    expect(mail.subject).toBe("Your review of Hotel <Test> is being checked");
    expect(mail.html).toContain("isn't shown until a person at OpenBookings has checked it");
    expect(mail.html).toContain("Our automatic check flagged it when it was posted.");
    expect(mail.html).not.toContain("Didn't write this?");
    expect((await read(moderationHeldNotice, { ...notice, statement: st, viaLink: true })).html).toContain("Didn't write this?");
  });

  test("the restored notice: it's back, after a person looked again", async () => {
    const mail = await read(moderationRestoredNotice, { itemKind: "review", audience: "guest", propertyName: "Hotel <Test>", pageUrl: notice.pageUrl });
    expect(mail.subject).toBe("Your review of Hotel <Test> is back");
    expect(mail.html).toContain("After your objection, a person at OpenBookings looked at it again");
    expect(mail.html).toContain("https://openbookings.co/bookings/b1/review");
  });

  test("a report closed because the item went says why, and that nothing is left to decide", async () => {
    const review = await read(reportClosed, { propertyName: "Hotel", itemKind: "review", reason: "deleted", reviewDeleted: true });
    expect(review.subject).toBe("Your report about Hotel is closed");
    expect(review.html).toContain("Its author deleted the review you reported.");
    expect(review.html).toContain("There is nothing left for us to decide.");
    expect(review.html).toContain("It is no longer shown.");
    expect((await read(reportClosed, { propertyName: "Hotel", itemKind: "reply", reason: "deleted", reviewDeleted: true })).html).toContain(
      "The guest deleted their review, and the replies under it with it",
    );
    expect((await read(reportClosed, { propertyName: "Hotel", itemKind: "reply", reason: "deleted", reviewDeleted: false })).html).toContain(
      "Its author deleted the reply you reported.",
    );
    expect((await read(reportClosed, { propertyName: "Hotel", itemKind: "reply", reason: "rewritten", reviewDeleted: false })).html).toContain(
      "The guest wrote their review again after it was removed",
    );
  });

  test("a reply is called a reply, and a host gets the reviews button", async () => {
    const reply = { ...notice, itemKind: "reply" as const, audience: "host" as const, pageUrl: "https://business.openbookings.co/dashboard/bookings/reviews" };
    expect((await read(moderationRemovedNotice, reply)).subject).toBe("Your reply of Hotel <Test> was removed");
    expect((await read(moderationMaskedNotice, reply)).subject).toBe("Your reply of Hotel <Test> is live with some parts removed");
    expect((await read(moderationRemovedNotice, reply)).html).toContain("Open reviews");
  });

  test("an upheld report that was judged illegal says so", async () => {
    expect((await read(reportOutcome, { upheld: true, propertyName: "Hotel", reason: "illegal", judgedIllegal: true })).html).toContain(
      "removed it because they judged it illegal under applicable law",
    );
  });

  test("the receipt confirms the report right away: what, where, the reason, what happens next", async () => {
    const rule = await read(reportReceived, { propertyName: "Hotel <Test>", itemKind: "review", reason: "abuse" });
    expect(rule.subject).toBe("We received your report about Hotel <Test>");
    expect(rule.html).toContain("Hotel &lt;Test&gt;");
    expect(rule.html).toContain(`You reported it as: ${REVIEW_RULES.abuse.title}`);
    expect(rule.html).toContain("A person at OpenBookings will check it");
    expect(rule.html).toContain("We'll email you the outcome");
    const illegal = await read(reportReceived, { propertyName: "Hotel", itemKind: "reply", reason: "illegal" });
    expect(illegal.html).toContain("Illegal content");
    expect(illegal.html).toContain("against our review rules and the law");
    expect(illegal.html).toContain("about a reply at");
  });

  test("the outcome says a person decided, with no automated means", async () => {
    for (const upheld of [true, false]) {
      const html = (await read(reportOutcome, { upheld, propertyName: "Hotel" })).html;
      expect(html).toContain("A person at OpenBookings made this decision. No automated means were used to make it.");
    }
  });

  test("an illegal-content report that isn't upheld says it was found neither illegal nor against the rules", async () => {
    const html = (await read(reportOutcome, { upheld: false, propertyName: "Hotel", reason: "illegal" })).html;
    expect(html).toContain("decided it isn't illegal and follows our review rules, so it stays");
  });

  test("the outcome email says upheld or not", async () => {
    expect((await read(reportOutcome, { upheld: true, propertyName: "Hotel" })).html).toContain("removed it because it broke our review rules");
    const no = (await read(reportOutcome, { upheld: false, propertyName: "Hotel" })).html;
    expect(no).toContain("so it stays");
    expect(no).not.toContain("removed it because");
  });

  test("every notice opens with what happened, then the button, then the reasons", async () => {
    const { html } = await read(moderationRemovedNotice, notice);
    const at = (text: string) => html.indexOf(text);
    expect(at("Removed: your review is no longer shown.")).toBeLessThan(at(">See your review<"));
    expect(at(">See your review<")).toBeLessThan(at("How it came up:"));
    expect(at("How it came up:")).toBeGreaterThan(-1);
    // A held or partly removed one has a long explanation: a short line above the button, all of it below.
    const st = statementOfReasons({ state: "held", deadline: new Date(), publishesAtDeadline: true, rules: ["abuse"], checkRan: true }, "review");
    const held = (await read(moderationHeldNotice, { ...notice, statement: st })).html;
    expect(held.indexOf("Not shown until a person has checked it.")).toBeLessThan(held.indexOf(">See your review<"));
    expect(held.indexOf("If nobody has by the deadline")).toBeGreaterThan(held.indexOf(">See your review<"));
  });
});
