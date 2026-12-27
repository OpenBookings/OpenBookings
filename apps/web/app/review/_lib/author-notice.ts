import { BRAND_NAME, SUPPORT_EMAIL } from '@openbookings/site-config';
import {
  authorNotice,
  MASKED_TEXT,
  MODERATION_RECORD_RETENTION_MONTHS,
  REVIEW_RULES,
  statementOfReasons,
  type AuthorModeration,
  type ReviewEligibility,
  type StatementOfReasons,
} from '@openbookings/pricing';
import { bookingReference } from '@openbookings/db/booking-reference';
import type { ReplyStatus, ReviewStatus } from '@openbookings/db/reviews';
import { rewriteOf } from './removed-review';

/**
 * What the guest's review page says about their own review, or their own
 * answer in its thread, after moderation (Terms 10.12, /legal/review-rules §5):
 * held for a person until the deadline; removed by a person, with the rules,
 * the note and the one rewrite; or published by the deadline with parts
 * replaced, automatically. Published as written, or kept: nothing.
 *
 * Each carries the statement of reasons (DSA art. 17: statementOfReasons in
 * @openbookings/pricing), in the same words as the notice email.
 */

type Rule = { title: string; description: string };
type Objection = { href: string };

export type GuestNotice =
  | {
      state: 'held';
      /** When it publishes, in the property's time, or that it waits for a person. */
      text: string;
      statement: StatementOfReasons;
      rules: Rule[];
      objection: Objection;
    }
  | {
      state: 'removed';
      pill: 'Removed';
      byline: string;
      statement: StatementOfReasons;
      /** The statement's rules, worded: shown after its ground. */
      rules: Rule[];
      note: string | null;
      /**
       * Their own words, kept (not public) until the purge. Otherwise a line
       * (`placeholder`): the purge deleted them, or there were none (a score only).
       */
      written: { text: string; placeholder: boolean };
      objection: Objection;
      /** Only for a review: whether it may be written once more. */
      rewrite: { open: true; title: string; detail: string } | { open: false; detail: string } | null;
    }
  | {
      state: 'masked';
      pill: 'Published with parts removed';
      statement: StatementOfReasons;
      rules: Rule[];
      /** As published: the flagged parts replaced. */
      published: string;
      /** What they wrote: their own words, shown only to them. */
      written: string | null;
      objection: Objection;
    };

/** What the guest wrote: their review, or their answer to the property's reply. */
type Kind = 'review' | 'answer';

const day = (timeZone: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone });
const time = (timeZone: string) =>
  new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short', timeZone });
/** "23 Nov 2026, 11:00 CET" (built from two parts: one format's joining word differs between runtimes). */
const dayTime = (d: Date, timeZone: string) => `${day(timeZone).format(d)}, ${time(timeZone).format(d)}`;

/** support@openbookings.co, with a subject naming the booking (reply to the email is the other way). */
const objectionFor = (kind: Kind, bookingId: string): Objection => ({
  href: `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(
    `${kind === 'review' ? 'Review' : 'Answer'} decision, booking ${bookingReference(bookingId)}`,
  )}`,
});

export function guestNotice(i: {
  kind: Kind;
  status: ReviewStatus | ReplyStatus;
  moderation: AuthorModeration;
  bookingId: string;
  /** The property's: the deadline is shown in its local time. */
  timeZone: string;
  /** For a review: whether a removed one may be written once more. */
  eligibility?: ReviewEligibility;
  now: Date;
}): GuestNotice | null {
  const notice = authorNotice(i.status, i.moderation);
  if (!notice) return null;
  const statement = statementOfReasons(notice, i.kind);
  const rules = statement.rules.map((id) => REVIEW_RULES[id]);
  const objection = objectionFor(i.kind, i.bookingId);

  switch (notice.state) {
    case 'held':
      return {
        state: 'held',
        text: !notice.publishesAtDeadline
          ? "A person will check it before it's shown."
          : notice.deadline > i.now
            ? `Waiting for a person to check it. If nobody has by ${dayTime(notice.deadline, i.timeZone)}, it publishes with the flagged parts replaced by ${MASKED_TEXT}.`
            : "Waiting for a person to check it. It isn't shown yet.",
        statement,
        rules,
        objection,
      };
    case 'removed': {
      const rewrite = i.kind === 'review' && i.eligibility ? rewriteOf(i.eligibility) : null;
      return {
        state: 'removed',
        pill: 'Removed',
        byline: notice.decidedAt
          ? `by a person at ${BRAND_NAME} on ${day(i.timeZone).format(notice.decidedAt)}`
          : `by a person at ${BRAND_NAME}`,
        statement,
        rules,
        note: notice.note,
        written:
          i.moderation.written !== null
            ? { text: i.moderation.written, placeholder: false }
            : i.moderation.textPurged
              ? { text: `The text was deleted after ${MODERATION_RECORD_RETENTION_MONTHS} months.`, placeholder: true }
              : { text: 'You gave a score only, without a text.', placeholder: true },
        objection,
        rewrite: !rewrite
          ? null
          : rewrite.open
            ? {
                open: true,
                title: 'You can write your review once more',
                detail: `Until ${day(i.timeZone).format(rewrite.until)}. If this one is removed too, the stay can't be reviewed again.`,
              }
            : { open: false, detail: rewrite.reason },
      };
    }
    case 'masked':
      return {
        state: 'masked',
        pill: 'Published with parts removed',
        statement,
        rules,
        published: notice.published,
        written: notice.written,
        objection,
      };
  }
}
