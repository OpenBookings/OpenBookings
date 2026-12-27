/** @jsxImportSource react */
import { BRAND_NAME, SUPPORT_EMAIL } from "@openbookings/site-config";
import {
  ILLEGAL_CONTENT,
  REVIEW_RULES,
  reportReasonTitle,
  type ReportReason,
  type StatementOfReasons,
} from "@openbookings/pricing";
import type { ReactNode } from "react";
import { composeMail, type ActionMail } from "./compose";
import { formatStayDates } from "./format";
import { MailLink, Para, Small } from "./layout";

/**
 * Review emails (roadmap 6.3): the wording only. Loading and sending is in
 * ./review-send. Guest-facing mails never show more than the property name
 * and the month of the stay.
 */

const month = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
/** "November 2031" from a YYYY-MM-DD date. */
export function formatStayMonth(date: string): string {
  const [y, m] = date.split("-").map(Number);
  return month.format(new Date(Date.UTC(y!, m! - 1, 1)));
}

const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });

/** Under every invitation and reminder: why they got it, how to stop it. */
const invitationNotes = (optOutUrl: string) => (
  <>
    <Small>You're getting this because you stayed here through {BRAND_NAME}. Only guests who completed a stay can review it.</Small>
    <Small>
      <MailLink href={optOutUrl}>Don't send me review requests</MailLink>
    </Small>
  </>
);

export type ReviewInvitationInput = {
  propertyName: string;
  /** `YYYY-MM-DD` */
  checkOutDate: string;
  reviewUrl: string;
  optOutUrl: string;
  closesAt: Date;
};

export function guestReviewInvitation(i: ReviewInvitationInput): Promise<ActionMail> {
  return composeMail({
    subject: `How was your stay at ${i.propertyName}?`,
    preheader: "One score from 1 to 10 is enough. A few words help other guests even more.",
    headline: "review-invitation",
    facts: [
      <>
        Tell us about <strong>{i.propertyName}</strong>
      </>,
    ],
    button: { href: i.reviewUrl, label: "Write a review" },
    details: (
      <>
        <Para>You stayed in {formatStayMonth(i.checkOutDate)}. A score from 1 to 10 is enough.</Para>
        <Para>Your review shows your first name and country, never your dates.</Para>
        <Small>The link works until {day.format(i.closesAt)} and only for this stay.</Small>
        {invitationNotes(i.optOutUrl)}
      </>
    ),
  });
}

export function guestReviewReminder(i: ReviewInvitationInput): Promise<ActionMail> {
  return composeMail({
    subject: `Still a moment for ${i.propertyName}?`,
    preheader: "Your review helps the next guests choose. This is the only reminder.",
    headline: "review-reminder",
    facts: [
      <>
        A score is enough for <strong>{i.propertyName}</strong>
      </>,
    ],
    button: { href: i.reviewUrl, label: "Write a review" },
    details: (
      <>
        <Para>You stayed in {formatStayMonth(i.checkOutDate)}. This is the only reminder.</Para>
        <Small>The link works until {day.format(i.closesAt)}.</Small>
        {invitationNotes(i.optOutUrl)}
      </>
    ),
  });
}

/**
 * Sent to the account's own address after a review written through the
 * emailed link is published, so a review written through a forwarded email
 * gets noticed by the real guest. A held one gets the hold notice instead
 * (moderationHeldNotice, with `viaLink`).
 */
export function guestReviewPosted(i: { propertyName: string; manageUrl: string }): Promise<ActionMail> {
  return composeMail({
    subject: `Your review of ${i.propertyName}`,
    preheader: "Thanks for helping the next guests.",
    headline: "review-posted",
    facts: [
      <>
        Your review of <strong>{i.propertyName}</strong> is posted.
      </>,
    ],
    button: { href: i.manageUrl, label: "See your review" },
    details: <Para>{NOT_YOU}</Para>,
  });
}

const NOT_YOU = "Didn't write this? Sign in and delete it, then let us know.";

/**
 * To the guest, once, when the property publishes a public reply to their
 * review. The reply is public already, so the mail quotes it in full.
 */
export function guestReviewReplied(i: {
  propertyName: string;
  replyBody: string;
  manageUrl: string;
  settingsUrl: string;
}): Promise<ActionMail> {
  return composeMail({
    subject: `${i.propertyName} replied to your review`,
    preheader: "Read their reply, and answer it if you like.",
    headline: "replied",
    facts: [
      <>
        <strong>{i.propertyName}</strong> answered your review.
      </>,
    ],
    button: { href: i.manageUrl, label: "See the reply" },
    details: (
      <>
        {/* One <br /> per line: Outlook ignores white-space. */}
        <Para>{i.replyBody.split("\n").flatMap((line, n) => (n ? [<br key={n} />, line] : [line]))}</Para>
        <Small>You can answer once. Your answer is public too.</Small>
        <Small>
          <MailLink href={i.settingsUrl}>Turn off review emails</MailLink>
        </Small>
      </>
    ),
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
}): Promise<ActionMail> {
  const n = i.stays.length;
  return composeMail({
    subject: `${n === 1 ? "1 stay" : `${n} stays`} at ${i.propertyName} not marked as arrived`,
    preheader: "Review invitations go out tomorrow. Mark any no-shows before then.",
    headline: "not-arrived",
    facts: [
      <>
        Mark no-shows before <strong>{i.invitesAt}</strong>
      </>,
    ],
    button: { href: i.reservationsUrl, label: "Open reservations" },
    details: (
      <>
        <Para>
          <strong>{i.propertyName}</strong>
        </Para>
        {i.stays.map((s, k) => (
          <Para key={k}>
            {s.guestName}
            <br />
            {formatStayDates(s.checkInDate, s.checkOutDate)}
          </Para>
        ))}
        <Small>After that, every guest here is invited to review their stay, and only {BRAND_NAME} support can change it.</Small>
      </>
    ),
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

const noticeCta = (i: Pick<NoticeInput, "audience" | "itemKind">) => (i.audience === "host" ? "Open reviews" : i.itemKind === "review" ? "See your review" : "See your answer");

/**
 * The statement of reasons (DSA art. 17), short: how it came up, whether
 * automated means were used, the ground with the rules' titles, and how to
 * object. `first`: what we did, when it is too long to stand above the button.
 * The page the button opens adds the rules' wording, any note, and what they wrote.
 */
function statementDetails(st: StatementOfReasons, first?: ReactNode, extra?: ReactNode) {
  const rules = st.rules.map((id) => REVIEW_RULES[id].title).join(", ");
  return (
    <>
      {first}
      <Para>
        <strong>How it came up:</strong> {st.facts}
      </Para>
      <Para>
        <strong>Automated means:</strong> {st.automation}
      </Para>
      <Para>
        <strong>Why:</strong> {st.ground}
        {rules && ` ${rules}.`}
      </Para>
      {/* The way to object, and court: on every notice. */}
      <Small>{st.redress}</Small>
      {extra}
    </>
  );
}

/**
 * To the author of a review or reply a moderator removed: that it was
 * removed, why, how it came up, that a person decided, and how to object.
 * The rules' wording, the note and what they wrote are on the page it links.
 */
export function moderationRemovedNotice(i: NoticeInput): Promise<ActionMail> {
  const noun = NOUN[i.itemKind];
  return composeMail({
    subject: `Your ${noun} of ${i.propertyName} was removed`,
    preheader: "Why, and how to object. Details are on your review page.",
    headline: i.itemKind === "review" ? "review-removed" : "reply-removed",
    facts: [i.statement.restriction, <strong>{i.propertyName}</strong>],
    button: { href: i.pageUrl, label: noticeCta(i) },
    details: statementDetails(i.statement),
  });
}

/**
 * To the author of a review or reply the 72-hour deadline published with some
 * parts removed automatically. Same shape as the removal notice.
 */
export function moderationMaskedNotice(i: NoticeInput): Promise<ActionMail> {
  const noun = NOUN[i.itemKind];
  return composeMail({
    subject: `Your ${noun} of ${i.propertyName} is live with some parts removed`,
    preheader: "Why, and how to object. Details are on your review page.",
    headline: "partly-removed",
    facts: ["Shown, with some parts replaced.", <strong>{i.propertyName}</strong>],
    button: { href: i.pageUrl, label: noticeCta(i) },
    details: statementDetails(i.statement, <Para>{i.statement.restriction}</Para>),
  });
}

/**
 * To the author of a review or reply the automatic check held: that it isn't
 * shown yet, why, and what happens next. `viaLink`: a review written through
 * the emailed link, so the account's owner may not have written it.
 */
export function moderationHeldNotice(i: NoticeInput & { viaLink?: boolean }): Promise<ActionMail> {
  const noun = NOUN[i.itemKind];
  return composeMail({
    subject: `Your ${noun} of ${i.propertyName} is being checked`,
    preheader: "A person looks at it first. Why, and what happens next.",
    headline: "being-checked",
    facts: ["Not shown until a person has checked it.", <strong>{i.propertyName}</strong>],
    button: { href: i.pageUrl, label: noticeCta(i) },
    details: statementDetails(i.statement, <Para>{i.statement.restriction}</Para>, i.viaLink && <Small>{NOT_YOU}</Small>),
  });
}

/**
 * To the author of a removed review or reply a moderator put back after
 * their objection: it is shown again, as written.
 */
export function moderationRestoredNotice(i: Omit<NoticeInput, "statement">): Promise<ActionMail> {
  const noun = NOUN[i.itemKind];
  return composeMail({
    subject: `Your ${noun} of ${i.propertyName} is back`,
    preheader: "A person looked at it again and put it back.",
    headline: "restored",
    facts: [
      <>
        Your {noun} of <strong>{i.propertyName}</strong> is shown again, as you wrote it.
      </>,
    ],
    button: { href: i.pageUrl, label: noticeCta(i) },
    details: <Para>After your objection, a person at {BRAND_NAME} looked at it again and decided it follows our review rules.</Para>,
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
}): Promise<ActionMail> {
  const noun = NOUN[i.itemKind];
  const what =
    i.reason === "rewritten"
      ? `The guest wrote their review again after it was removed, so the replies under the old one were deleted, including the ${noun} you reported.`
      : i.itemKind === "reply" && i.reviewDeleted
        ? "The guest deleted their review, and the replies under it with it, including the reply you reported."
        : `Its author deleted the ${noun} you reported.`;
  return composeMail({
    subject: `Your report about ${i.propertyName} is closed`,
    preheader: "What you reported was deleted.",
    headline: "report-closed",
    facts: ["It is no longer shown."],
    button: { href: `mailto:${SUPPORT_EMAIL}`, label: "Reply to us" },
    details: (
      <>
        <Para>
          Your report about a {noun} at <strong>{i.propertyName}</strong>.
        </Para>
        <Para>{what} There is nothing left for us to decide.</Para>
      </>
    ),
  });
}

/** The line every report outcome carries (DSA art. 16(5)): removal and keep decisions are a person's. */
export const REPORT_DECIDED_BY_PERSON = `A person at ${BRAND_NAME} made this decision. No automated means were used to make it.`;

/**
 * To whoever reported a review or reply, as soon as the report is stored
 * (DSA art. 16(4)): what they reported, for what, and what happens next.
 */
export function reportReceived(i: { propertyName: string; itemKind: ItemKind; reason: ReportReason }): Promise<ActionMail> {
  const noun = NOUN[i.itemKind];
  const illegal = i.reason === ILLEGAL_CONTENT;
  return composeMail({
    subject: `We received your report about ${i.propertyName}`,
    preheader: "A person will check it. We'll email you the outcome.",
    headline: "report-received",
    facts: ["A person will check it. We'll email you the outcome."],
    button: { href: `mailto:${SUPPORT_EMAIL}`, label: "Add something" },
    details: (
      <>
        <Para>
          Your report about a {noun} at <strong>{i.propertyName}</strong>.
          <br />
          You reported it as: {reportReasonTitle(i.reason)}
        </Para>
        <Para>It stays visible while we check it against our review rules{illegal && " and the law"}.</Para>
      </>
    ),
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
}): Promise<ActionMail> {
  const noun = NOUN[i.itemKind ?? "review"];
  const illegal = i.reason === ILLEGAL_CONTENT;
  return composeMail({
    subject: `Your report about ${i.propertyName}`,
    preheader: i.upheld ? "We removed it." : "We looked, and it stays.",
    headline: i.upheld ? "report-removed" : "report-kept",
    facts: [
      i.upheld
        ? `A person looked at it and removed it because ${i.judgedIllegal ? "they judged it illegal under applicable law" : "it broke our review rules"}.`
        : `A person looked at it and decided it ${illegal ? "isn't illegal and follows" : "follows"} our review rules, so it stays.`,
    ],
    button: { href: `mailto:${SUPPORT_EMAIL}`, label: "Reply to us" },
    details: (
      <>
        <Para>
          Your report about a {noun} at <strong>{i.propertyName}</strong>.
        </Para>
        <Para>{REPORT_DECIDED_BY_PERSON}</Para>
        <Small>If you disagree, reply to this email and tell us why.</Small>
      </>
    ),
  });
}
