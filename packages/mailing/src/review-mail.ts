import {
  ILLEGAL_CONTENT,
  REVIEW_RULES,
  reportReasonTitle,
  type ReportReason,
  type StatementOfReasons,
} from "@openbookings/pricing";
import { composeActionMail, type ActionMail } from "./action-mail";
import { formatStayDate } from "./format";
import { escapeHtml } from "./template";

/**
 * Review emails (roadmap 6.3): the wording only. Loading and sending is in
 * ./review-send. Guest-facing mails never show more than the property name
 * and the month of the stay.
 */

const STRONG = (text: string) => `<strong style="color:#DDDDDD;">${escapeHtml(text)}</strong>`;
const LINK = (url: string, text: string) =>
  `<a href="${escapeHtml(url)}" style="color:#AAAAAA;text-decoration:underline;">${escapeHtml(text)}</a>`;
const SUPPORT = 'Questions? Email <a href="mailto:support@openbookings.co" style="color:#AAAAAA;text-decoration:underline;">support@openbookings.co</a>.';

const month = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
/** "November 2031" from a YYYY-MM-DD date. */
export function formatStayMonth(date: string): string {
  const [y, m] = date.split("-").map(Number);
  return month.format(new Date(Date.UTC(y!, m! - 1, 1)));
}

const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });

/** The footnote of every invitation and reminder: why they got it, how to stop it. */
function guestFootnote(optOutUrl: string): string {
  return [
    "You're getting this because you stayed here through OpenBookings. Only guests who completed a stay can review it.",
    `${LINK(optOutUrl, "Don't send me review requests")}. ${SUPPORT}`,
  ].join("<br /><br />");
}

export type ReviewInvitationInput = {
  guestFirstName: string;
  propertyName: string;
  /** `YYYY-MM-DD` */
  checkOutDate: string;
  reviewUrl: string;
  optOutUrl: string;
  closesAt: Date;
};

export function guestReviewInvitation(i: ReviewInvitationInput): ActionMail {
  return composeActionMail({
    subject: `How was your stay at ${i.propertyName}?`,
    preheader: "One score from 1 to 10 is enough. A few words help other guests even more.",
    eyebrow: "Review",
    headline: `How was your stay,<br />${escapeHtml(i.guestFirstName)}?`,
    body: `You stayed at ${STRONG(i.propertyName)} in ${escapeHtml(formatStayMonth(i.checkOutDate))}. Tell the next guests what it was like: a score from 1 to 10 is enough, a few words help even more. Your review is shown with your first name and country, never your dates.`,
    ctaUrl: i.reviewUrl,
    ctaLabel: "Write a review",
    footnote: `The link works until ${escapeHtml(day.format(i.closesAt))} and only for this stay.<br /><br />${guestFootnote(i.optOutUrl)}`,
  });
}

export function guestReviewReminder(i: ReviewInvitationInput): ActionMail {
  return composeActionMail({
    subject: `Still a moment for ${i.propertyName}?`,
    preheader: "Your review helps the next guests choose. This is the only reminder.",
    eyebrow: "Review",
    headline: "A minute for<br />the next guests?",
    body: `There's still time to review your stay at ${STRONG(i.propertyName)} in ${escapeHtml(formatStayMonth(i.checkOutDate))}. A score is enough. This is the only reminder we send.`,
    ctaUrl: i.reviewUrl,
    ctaLabel: "Write a review",
    footnote: `The link works until ${escapeHtml(day.format(i.closesAt))}.<br /><br />${guestFootnote(i.optOutUrl)}`,
  });
}

/**
 * Sent to the account's own address after a review written through the
 * emailed link is published, so a review written through a forwarded email
 * gets noticed by the real guest. A held one gets the hold notice instead
 * (moderationHeldNotice, with `viaLink`).
 */
export function guestReviewPosted(i: { propertyName: string; manageUrl: string }): ActionMail {
  return composeActionMail({
    subject: `Your review of ${i.propertyName}`,
    preheader: "Thanks for helping the next guests.",
    eyebrow: "Review",
    headline: "Thanks for<br />your review.",
    body: `Your review of ${STRONG(i.propertyName)} is posted. You can see it, and delete it, in your account.`,
    ctaUrl: i.manageUrl,
    ctaLabel: "See your review",
    footnote: `${NOT_YOU} ${SUPPORT}`,
  });
}

const NOT_YOU = "Didn't write this? Sign in and delete it, then let us know.";

/**
 * To the guest, once, when the property publishes a public reply to their
 * review. The reply is public already, so the mail quotes it in full.
 */
export function guestReviewReplied(i: {
  guestFirstName: string;
  propertyName: string;
  replyBody: string;
  manageUrl: string;
  settingsUrl: string;
}): ActionMail {
  return composeActionMail({
    subject: `${i.propertyName} replied to your review`,
    preheader: "Read their reply, and answer it if you like.",
    eyebrow: "Review",
    headline: `${escapeHtml(i.propertyName)} replied<br />to your review.`,
    body: `Hi ${escapeHtml(i.guestFirstName)}, ${STRONG(i.propertyName)} answered the review you wrote. Their reply is public, under your review on their page:`,
    details: `<p style="margin:0;border-left:2px solid #444444;padding-left:12px;font-size:14px;line-height:1.6;color:#CCCCCC;white-space:pre-line;">${escapeHtml(i.replyBody)}</p>`,
    ctaUrl: i.manageUrl,
    ctaLabel: "See the reply",
    footnote: `You can answer once, under your review. Your answer is public too.<br /><br />${LINK(i.settingsUrl, "Turn off review emails")}. ${SUPPORT}`,
  });
}

export type UnconfirmedStay = { guestName: string; checkInDate: string; checkOutDate: string };

/**
 * Check-out day, for stays never marked as arrived: the host's last chance to
 * mark a no-show before the guest is invited to review.
 */
export function hostUnconfirmedStays(i: {
  propertyName: string;
  stays: UnconfirmedStay[];
  /** "Tue 13 Nov, 11:00" on the property's clock. */
  invitesAt: string;
  reservationsUrl: string;
}): ActionMail {
  const n = i.stays.length;
  const list = i.stays
    .map(
      (s) =>
        `${STRONG(s.guestName)} · ${escapeHtml(formatStayDate(s.checkInDate))} to ${escapeHtml(formatStayDate(s.checkOutDate))}`,
    )
    .join("<br />");
  return composeActionMail({
    subject: `${n === 1 ? "1 stay" : `${n} stays`} at ${i.propertyName} not marked as arrived`,
    preheader: "Review invitations go out tomorrow. Mark any no-shows before then.",
    eyebrow: "Reviews",
    headline: "Did these<br />guests arrive?",
    body: `${n === 1 ? "This stay was" : "These stays were"} never marked as arrived. If a guest didn't show up, mark the booking as a no-show before ${STRONG(i.invitesAt)}. After that, every guest here is invited to review their stay, and only OpenBookings support can change it.`,
    details: `<p style="margin:0;font-size:14px;line-height:1.6;color:#AAAAAA;">${list}</p>`,
    ctaUrl: i.reservationsUrl,
    ctaLabel: "Open reservations",
    footnote: `Guests who did stay need nothing from you. ${SUPPORT}`,
  });
}

// ── Moderation (statement of reasons and report outcomes) ────────────────────

const NOUN = { review: "review", reply: "reply" } as const;
type ItemKind = keyof typeof NOUN;

type NoticeInput = {
  itemKind: ItemKind;
  /** Who gets it: a guest links to their review page, a host to the business Reviews page. */
  audience: "guest" | "host";
  propertyName: string;
  pageUrl: string;
  /** What we did and why (statementOfReasons in @openbookings/pricing): the same words as the page. */
  statement: StatementOfReasons;
};

const noticeCta = (i: NoticeInput) => (i.audience === "host" ? "Open reviews" : i.itemKind === "review" ? "See your review" : "See your answer");

const DETAIL = (text: string) => `<p style="margin:0;font-size:14px;line-height:1.6;color:#AAAAAA;">${text}</p>`;

/**
 * The statement of reasons (DSA art. 17), short: how it came up, whether
 * automated means were used, and the ground with the rules' titles. The page
 * the button opens adds the rules' wording, any note, and what they wrote.
 */
function statementDetails(st: StatementOfReasons): string {
  const rules = st.rules.map((id) => REVIEW_RULES[id].title).join(", ");
  return DETAIL(
    [
      `${STRONG("How it came up:")} ${escapeHtml(st.facts)}`,
      `${STRONG("Automated means:")} ${escapeHtml(st.automation)}`,
      `${STRONG("Why:")} ${escapeHtml(st.ground)}${rules ? ` ${escapeHtml(rules)}.` : ""}`,
    ].join("<br /><br />"),
  );
}

/** The way to object, and court: every notice's footnote. */
const redress = (st: StatementOfReasons, extra = "") => `${escapeHtml(st.redress)}${extra ? ` ${extra}` : ""}`;

/**
 * To the author of a review or reply a moderator removed: that it was
 * removed, why, how it came up, that a person decided, and how to object.
 * The rules' wording, the note and what they wrote are on the page it links.
 */
export function moderationRemovedNotice(i: NoticeInput): ActionMail {
  const noun = NOUN[i.itemKind];
  return composeActionMail({
    subject: `Your ${noun} of ${i.propertyName} was removed`,
    preheader: "Why, and how to object. Details are on your review page.",
    eyebrow: "Review",
    headline: `Your ${noun} was<br />removed.`,
    body: `${escapeHtml(i.statement.restriction)} It was about ${STRONG(i.propertyName)}. The details are on the page below.`,
    details: statementDetails(i.statement),
    ctaUrl: i.pageUrl,
    ctaLabel: noticeCta(i),
    footnote: redress(i.statement),
  });
}

/**
 * To the author of a review or reply the 72-hour deadline published with some
 * parts removed automatically. Same shape as the removal notice.
 */
export function moderationMaskedNotice(i: NoticeInput): ActionMail {
  const noun = NOUN[i.itemKind];
  return composeActionMail({
    subject: `Your ${noun} of ${i.propertyName} is live with some parts removed`,
    preheader: "Why, and how to object. Details are on your review page.",
    eyebrow: "Review",
    headline: `Your ${noun} is live,<br />with some parts removed.`,
    body: `${escapeHtml(i.statement.restriction)} It is about ${STRONG(i.propertyName)}. The details are on the page below.`,
    details: statementDetails(i.statement),
    ctaUrl: i.pageUrl,
    ctaLabel: noticeCta(i),
    footnote: redress(i.statement),
  });
}

/**
 * To the author of a review or reply the automatic check held: that it isn't
 * shown yet, why, and what happens next. `viaLink`: a review written through
 * the emailed link, so the account's owner may not have written it.
 */
export function moderationHeldNotice(i: NoticeInput & { viaLink?: boolean }): ActionMail {
  const noun = NOUN[i.itemKind];
  return composeActionMail({
    subject: `Your ${noun} of ${i.propertyName} is being checked`,
    preheader: "A person looks at it first. Why, and what happens next.",
    eyebrow: "Review",
    headline: "Thanks. We'll<br />take a look first.",
    body: `${escapeHtml(i.statement.restriction)} It is about ${STRONG(i.propertyName)}.`,
    details: statementDetails(i.statement),
    ctaUrl: i.pageUrl,
    ctaLabel: noticeCta(i),
    footnote: redress(i.statement, i.viaLink ? NOT_YOU : ""),
  });
}

/**
 * To the author of a removed review or reply a moderator put back after
 * their objection: it is shown again, as written.
 */
export function moderationRestoredNotice(i: Omit<NoticeInput, "statement">): ActionMail {
  const noun = NOUN[i.itemKind];
  return composeActionMail({
    subject: `Your ${noun} of ${i.propertyName} is back`,
    preheader: "A person looked at it again and put it back.",
    eyebrow: "Review",
    headline: `Your ${noun} is<br />back.`,
    body: `After your objection, a person at OpenBookings looked at it again and decided your ${noun} of ${STRONG(i.propertyName)} follows our review rules. It is shown again, as you wrote it.`,
    ctaUrl: i.pageUrl,
    ctaLabel: noticeCta(i as NoticeInput),
    footnote: SUPPORT,
  });
}

/**
 * To whoever reported a review or reply that went before anyone decided on
 * it: its author deleted it (or the review it was under), or the guest wrote
 * a removed review again, which deletes the old thread. No decision was
 * made: there is nothing left to decide.
 */
export function reportClosed(i: {
  propertyName: string;
  itemKind: ItemKind;
  reason: "deleted" | "rewritten";
  /** A reply report: the review it was under was deleted (by the guest), not only the reply. */
  reviewDeleted: boolean;
}): ActionMail {
  const noun = NOUN[i.itemKind];
  const what =
    i.reason === "rewritten"
      ? `The guest wrote their review again after it was removed, so the replies under the old one were deleted, including the ${noun} you reported.`
      : i.itemKind === "reply" && i.reviewDeleted
        ? "The guest deleted their review, and the replies under it with it, including the reply you reported."
        : `Its author deleted the ${noun} you reported.`;
  return composeActionMail({
    subject: `Your report about ${i.propertyName} is closed`,
    preheader: "What you reported was deleted.",
    eyebrow: "Review",
    headline: "What you reported<br />is gone.",
    body: `Thanks for your report about a ${noun} at ${STRONG(i.propertyName)}. ${escapeHtml(what)} It is no longer shown, so there is nothing left for us to decide, and your report is closed.`,
    ctaUrl: "mailto:support@openbookings.co",
    ctaLabel: "Reply to us",
    footnote: SUPPORT,
  });
}

/** The line every report outcome carries (DSA art. 16(5)): removal and keep decisions are a person's. */
export const REPORT_DECIDED_BY_PERSON = "A person at OpenBookings made this decision. No automated means were used to make it.";

/**
 * To whoever reported a review or reply, as soon as the report is stored
 * (DSA art. 16(4)): what they reported, for what, and what happens next.
 */
export function reportReceived(i: { propertyName: string; itemKind: ItemKind; reason: ReportReason }): ActionMail {
  const noun = NOUN[i.itemKind];
  const illegal = i.reason === ILLEGAL_CONTENT;
  return composeActionMail({
    subject: `We received your report about ${i.propertyName}`,
    preheader: "A person will check it. We'll email you the outcome.",
    eyebrow: "Review",
    headline: "We received<br />your report.",
    body: `Thanks for your report about a ${noun} at ${STRONG(i.propertyName)}. A person at OpenBookings will check it against our review rules${illegal ? " and the law" : ""}. It stays visible while we check. We'll email you the outcome.`,
    details: DETAIL(`You reported it as: ${STRONG(reportReasonTitle(i.reason))}`),
    ctaUrl: "mailto:support@openbookings.co",
    ctaLabel: "Add something",
    footnote: `To add to your report, reply to this email. ${SUPPORT}`,
  });
}

/**
 * To whoever reported a review or reply: what the person who decided did,
 * and that a person decided it (DSA art. 16(5)). `reason`: what they
 * reported it as (an illegal-content report hears about the law too).
 */
export function reportOutcome(i: {
  upheld: boolean;
  propertyName: string;
  itemKind?: ItemKind;
  reason?: ReportReason | null;
  /** Upheld: the person judged it illegal under applicable law (decision_illegal), rather than only against the rules. */
  judgedIllegal?: boolean;
}): ActionMail {
  const noun = NOUN[i.itemKind ?? "review"];
  const illegal = i.reason === ILLEGAL_CONTENT;
  return composeActionMail({
    subject: `Your report about ${i.propertyName}`,
    preheader: i.upheld ? "We removed it." : "We looked, and it stays.",
    eyebrow: "Review",
    headline: i.upheld ? "We removed<br />what you reported." : "We looked at<br />your report.",
    body: i.upheld
      ? `Thanks for your report about a ${noun} at ${STRONG(i.propertyName)}. A person looked at it and removed it because ${
          i.judgedIllegal ? "they judged it illegal under applicable law" : "it broke our review rules"
        }.`
      : `Thanks for your report about a ${noun} at ${STRONG(i.propertyName)}. A person looked at it and decided it ${illegal ? "isn't illegal and follows" : "follows"} our review rules, so it stays.`,
    details: DETAIL(REPORT_DECIDED_BY_PERSON),
    ctaUrl: "mailto:support@openbookings.co",
    ctaLabel: "Reply to us",
    footnote: `If you disagree, reply to this email and tell us why. ${SUPPORT}`,
  });
}
