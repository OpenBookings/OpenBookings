import { BRAND_NAME, SUPPORT_EMAIL } from "@openbookings/site-config";
import {
  authorNotice,
  MASKED_TEXT,
  MODERATION_DEADLINE_HOURS,
  MODERATION_RECORD_RETENTION_MONTHS,
  REVIEW_RULES,
  statementOfReasons,
  type AuthorModeration,
  type StatementOfReasons,
} from "@openbookings/pricing";
import { bookingReference } from "@openbookings/db/booking-reference";
import type { ReplyStatus } from "@openbookings/db/reviews";
import type { StatusTone } from "@/components/ui/status-badge";

/**
 * What the Reviews page says about the host's own public reply after
 * moderation (Host Agreement 6.5, /legal/review-rules §5): held for a person
 * until the deadline; removed by a person, with the rules and the note; or
 * published by the deadline with parts replaced, automatically. Published as
 * written, or kept: nothing. Each carries the statement of reasons (DSA art.
 * 17). The way to object is support@openbookings.co (or replying to the
 * email), or court.
 */
export type HostReplyNotice = {
  state: "held" | "removed" | "masked";
  pill: "Being checked" | "Removed" | "Published with parts removed";
  tone: StatusTone;
  /** When it publishes (held), who removed it and when, or that it happened automatically. */
  line: string;
  /** The statement of reasons (DSA art. 17), in the same words as the notice email. */
  statement: StatementOfReasons;
  /** The statement's rules, worded. */
  rules: { title: string; description: string }[];
  note: string | null;
  /**
   * The reply as the host wrote it, not public: under a removed reply (kept
   * until the purge; after it, a line saying so), or under one published
   * masked (the page shows it as published). Null while held (the page shows it).
   */
  written: { text: string; purged: boolean } | null;
  /** mailto: support, with a subject naming the booking. */
  objection: string;
};

const day = (timeZone: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone });
const time = (timeZone: string) =>
  new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZoneName: "short", timeZone });

export function hostReplyNotice(i: {
  status: ReplyStatus;
  moderation: AuthorModeration;
  bookingId: string;
  /** The property's: dates are its local dates. */
  timeZone: string;
  now: Date;
}): HostReplyNotice | null {
  const notice = authorNotice(i.status, i.moderation);
  if (!notice) return null;
  const statement = statementOfReasons(notice, "reply");
  const shared = {
    statement,
    rules: statement.rules.map((id) => REVIEW_RULES[id]),
    objection: `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(`Reply decision, booking ${bookingReference(i.bookingId)}`)}`,
  };
  if (notice.state === "held") {
    const { deadline } = notice;
    return {
      state: "held",
      pill: "Being checked",
      tone: "attention",
      line: !notice.publishesAtDeadline
        ? "A person will check it before it's shown."
        : deadline > i.now
          ? `Waiting for a person to check it. If nobody has by ${day(i.timeZone).format(deadline)}, ${time(i.timeZone).format(deadline)}, it publishes with the flagged parts replaced by ${MASKED_TEXT}.`
          : "Waiting for a person to check it. It isn't shown yet.",
      note: null,
      written: null,
      ...shared,
    };
  }
  if (notice.state === "removed") {
    return {
      state: "removed",
      pill: "Removed",
      tone: "stopped",
      line: `Removed by a person at ${BRAND_NAME}${notice.decidedAt ? ` on ${day(i.timeZone).format(notice.decidedAt)}` : ""}. It's no longer on your page.`,
      note: notice.note,
      written:
        i.moderation.written !== null
          ? { text: i.moderation.written, purged: false }
          : { text: `The text was deleted after ${MODERATION_RECORD_RETENTION_MONTHS} months.`, purged: true },
      ...shared,
    };
  }
  return {
    state: "masked",
    pill: "Published with parts removed",
    tone: "attention",
    line: `This happened automatically after ${MODERATION_DEADLINE_HOURS} hours because nobody had checked it yet.`,
    note: null,
    written: notice.written === null ? null : { text: notice.written, purged: false },
    ...shared,
  };
}
