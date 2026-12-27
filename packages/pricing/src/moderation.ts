import { BRAND_NAME, SUPPORT_EMAIL } from "@openbookings/site-config";
/**
 * Review and reply moderation: the rules, the deadline and the masking of
 * flagged text. Moderation is about the words only. The score is never part of
 * a rule and never changes how a review is treated.
 */

export const REVIEW_RULE_IDS = [
  "abuse",
  "threat",
  "personal_details",
  "links_contact",
  "off_topic",
  "conflict_of_interest",
] as const;

export type ReviewRuleId = (typeof REVIEW_RULE_IDS)[number];

/** The public wording: the rules page, removal emails and the admin picker. */
export const REVIEW_RULES: Record<ReviewRuleId, { title: string; description: string }> = {
  abuse: {
    title: "No abuse or hate",
    description:
      "Criticise the stay, not the people. Insults, slurs, harassment and hate towards anyone, including hate based on who they are, are not allowed.",
  },
  threat: {
    title: "No threats",
    description: "Threats of harm, violence or revenge against a person or a property are not allowed.",
  },
  personal_details: {
    title: "No personal details",
    description:
      "First names of staff are fine, in praise or criticism. Surnames, full names, and contact details of staff or other guests (phone numbers, email addresses, home addresses) are not allowed. Accusing a named person of a crime or misconduct is not allowed either.",
  },
  links_contact: {
    title: "No links or contact details for promotion",
    description:
      "Links, phone numbers, email addresses and social media handles used to advertise or to move people elsewhere are not allowed.",
  },
  off_topic: {
    title: "Stay on topic",
    description:
      "Write about the stay itself. Spam, advertising and text that has nothing to do with the property are not allowed.",
  },
  conflict_of_interest: {
    title: "No conflicts of interest",
    description:
      "Don't write about your own property or a competitor's, and don't write on behalf of someone who has been offered something in return.",
  },
};

// ── Reports (notices under the EU Digital Services Act, art. 16) ────────────

/**
 * A report's reason besides the review rules: the reporter believes the
 * content is illegal. It needs an explanation of why (at least
 * REPORT_EXPLANATION_MIN characters), as a notice under DSA art. 16(2)(a)
 * must explain why the content is illegal.
 */
export const ILLEGAL_CONTENT = "illegal" as const;

export type ReportReason = ReviewRuleId | typeof ILLEGAL_CONTENT;

export const ILLEGAL_CONTENT_LABEL = {
  title: "Illegal content",
  description: "It breaks the law, for example defamation, a criminal threat or someone else's private data. Explain which law and why.",
} as const;

/** The fewest characters an illegal-content report's explanation has (also a CHECK in migration 0068). */
export const REPORT_EXPLANATION_MIN = 30;

/** The longest name a reporter may leave (optional, DSA art. 16(2)(c); also a CHECK in migration 0068). */
export const REPORTER_NAME_MAX = 100;

/** What every reporter confirms before a report is sent (DSA art. 16(2)(d)). */
export const REPORT_GOOD_FAITH_STATEMENT =
  "I confirm the information in this report is accurate and complete, to the best of my knowledge.";

export function isReportReason(x: unknown): x is ReportReason {
  return x === ILLEGAL_CONTENT || isReviewRuleId(x);
}

/** A report reason's title, as the forms, the emails and the admin queue name it. */
export function reportReasonTitle(reason: ReportReason): string {
  return reason === ILLEGAL_CONTENT ? ILLEGAL_CONTENT_LABEL.title : REVIEW_RULES[reason].title;
}

/** The date on the public rules page (/legal/review-rules). Change it with REVIEW_RULES' wording or the process the page describes. */
export const REVIEW_RULES_LAST_UPDATED = "2026-12-12";

/** A held item publishes this many hours after submission if nobody decided. */
export const MODERATION_DEADLINE_HOURS = 72;

/** Reports and the original text of removed or masked items are deleted this long after the decision. */
export const MODERATION_RECORD_RETENTION_MONTHS = 12;

/** Replaces each flagged fragment in text that publishes at the deadline. */
export const MASKED_TEXT = "[removed]";

/** The outcome of checking one text, by the regex screen or by Mistral. */
export type TextCheck = {
  verdict: "clean" | "flagged" | "unchecked";
  rules: ReviewRuleId[];
  fragments: string[];
  source: "regex" | "mistral";
};

export function isReviewRuleId(x: unknown): x is ReviewRuleId {
  return typeof x === "string" && (REVIEW_RULE_IDS as readonly string[]).includes(x);
}

/**
 * Where the fragments are in the text: every occurrence of each fragment,
 * found in the original, with overlapping or touching ranges merged, sorted.
 * Fragments are matched literally; empty ones, and ones that aren't in the
 * text, are ignored. maskFragments masks these ranges, and the admin queue
 * highlights them, so the two never disagree.
 */
export function fragmentRanges(text: string, fragments: string[]): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  for (const fragment of new Set(fragments)) {
    if (typeof fragment !== "string" || fragment.length === 0) continue;
    for (let from = text.indexOf(fragment); from !== -1; from = text.indexOf(fragment, from + 1)) {
      ranges.push([from, from + fragment.length]);
    }
  }
  ranges.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const merged: Array<[number, number]> = [];
  for (const [s, e] of ranges) {
    const last = merged.at(-1);
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else merged.push([s, e]);
  }
  return merged;
}

/**
 * Replaces every occurrence of each fragment with MASKED_TEXT. Each merged
 * range (fragmentRanges) is replaced once, so a fragment can never match
 * inside an earlier mask and overlaps mask in one piece. Fragments that
 * aren't in the text (or are empty) are ignored; it never throws.
 */
export function maskFragments(body: string, fragments: string[]): string {
  let out = "";
  let cursor = 0;
  for (const [start, end] of fragmentRanges(body, fragments)) {
    out += body.slice(cursor, start) + MASKED_TEXT;
    cursor = end;
  }
  return out + body.slice(cursor);
}

// ── What the author is told ──────────────────────────────────────────────────

/**
 * What the author of a review or reply may see about its moderation, on their
 * own page (the guest's review page, the host's Reviews page). Times are ISO
 * strings: the business app hands them to client components.
 */
export type AuthorModeration = {
  /** Their words as written (null when there were none, or after the purge). */
  written: string | null;
  /** What the automated check flagged (flagged_reason): known rules only. */
  flaggedRules: ReviewRuleId[];
  decision: "kept" | "removed" | null;
  decisionRules: ReviewRuleId[];
  decisionNote: string | null;
  decidedAt: string | null;
  publishedByDeadline: boolean;
  /** As the deadline published it, flagged parts replaced; null otherwise (a Keep clears it). */
  maskedBody: string | null;
  /** The 12-month purge deleted the original text (written is null then; null without it means there was none). */
  textPurged: boolean;
  /**
   * While held: whether the deadline publishes it with the flagged parts
   * masked (deadlineMaySql in @openbookings/db). False: it waits for a
   * person, e.g. the flagged words couldn't be pinpointed.
   */
  deadlineMay: boolean;
  /** When its words were written: the deadline counts from here. */
  heldSince: string;
  /** A removal's ground: a person judged it illegal under applicable law (besides, or instead of, the rules). */
  decisionIllegal: boolean;
  /** What brought it to the person who decided: the automatic check or a report. Null before 0068. */
  decisionTrigger: "check" | "report" | null;
  /** Whether the automatic check ran (check_source isn't 'unchecked'): held because it flagged, or because it couldn't run. */
  checkRan: boolean;
};

/** What happened to it, for its author. Nothing to say when it is published as written, or kept. */
export type AuthorNotice =
  | { state: "held"; deadline: Date; publishesAtDeadline: boolean; rules: ReviewRuleId[]; checkRan: boolean }
  | {
      state: "removed";
      rules: ReviewRuleId[];
      note: string | null;
      decidedAt: Date | null;
      illegal: boolean;
      trigger: AuthorModeration["decisionTrigger"];
    }
  | { state: "masked"; rules: ReviewRuleId[]; published: string; written: string | null };

/**
 * Held: waiting for a person, until the deadline. Removed: what the person
 * decided (rules, note, when). Published with parts removed: nobody decided,
 * so the rules are the check's, not a decision's.
 */
export function authorNotice(
  status: "pending" | "published" | "hidden" | "removed" | "deleted",
  m: AuthorModeration,
): AuthorNotice | null {
  if (status === "pending") {
    return {
      state: "held",
      deadline: new Date(Date.parse(m.heldSince) + MODERATION_DEADLINE_HOURS * 60 * 60 * 1000),
      publishesAtDeadline: m.deadlineMay,
      rules: m.flaggedRules,
      checkRan: m.checkRan,
    };
  }
  if (status === "removed") {
    return {
      state: "removed",
      rules: m.decisionRules,
      note: m.decisionNote,
      decidedAt: m.decidedAt ? new Date(m.decidedAt) : null,
      illegal: m.decisionIllegal,
      trigger: m.decisionTrigger,
    };
  }
  if (status === "published" && m.publishedByDeadline && m.maskedBody !== null && m.decision !== "kept") {
    return { state: "masked", rules: m.flaggedRules, published: m.maskedBody, written: m.written };
  }
  return null;
}

// ── The statement of reasons (DSA art. 17) ───────────────────────────────────

/**
 * What the author of a held, masked or removed item is told, in one wording
 * for every place that tells them: the guest's review page, the host's
 * Reviews page and the notice emails. Each part answers one point of the
 * EU Digital Services Act, art. 17(3):
 *
 *   restriction  what we did to it (held / published with parts replaced / removed);
 *   facts        what brought it up: the automatic check, or a report;
 *   automation   whether automated means were used: the check flags and holds,
 *                and masks at the deadline; keeping or removing is a person's;
 *   ground       the review rules it (may have) broken, listed in `rules`, or
 *                for a removal that a person judged it illegal under
 *                applicable law (the note says why);
 *   redress      how to object, and that the author may go to court.
 */
export type StatementOfReasons = {
  restriction: string;
  facts: string;
  automation: string;
  /** Followed by `rules` when there are any (it ends in ":" then). */
  ground: string;
  rules: ReviewRuleId[];
  redress: string;
};

/** The way to object, the same everywhere (Terms 10.12, Host Agreement 6.5). */
export const MODERATION_REDRESS =
  `Think we got it wrong? Reply to our email, or write to ${SUPPORT_EMAIL}, and a person will look at it again. If they agree, we put it back and tell you. You can also take the matter to court.`;

const NO_AUTOMATED_DECISION = `A person at ${BRAND_NAME} decided to remove it. No automated means were used to make that decision.`;

export function statementOfReasons(notice: AuthorNotice, noun: "review" | "reply" | "answer"): StatementOfReasons {
  const redress = MODERATION_REDRESS;
  switch (notice.state) {
    case "held":
      return {
        restriction: `Held: your ${noun} isn't shown until a person at ${BRAND_NAME} has checked it.${
          notice.publishesAtDeadline
            ? ` If nobody has by the deadline, it is published with the flagged parts replaced by "${MASKED_TEXT}".`
            : ""
        }`,
        facts: notice.checkRan
          ? "Our automatic check flagged it when it was posted. Nobody reported it."
          : "Our automatic check couldn't run when it was posted, so it is held until it can be checked. Nobody reported it.",
        automation: `The check is automated: it can only hold a text${
          notice.publishesAtDeadline ? ", and replace the flagged parts at the deadline" : ""
        }. Keeping or removing it is a person's decision.`,
        ground:
          notice.rules.length > 0
            ? "It may break these review rules:"
            : notice.checkRan
              ? "It may break our review rules."
              : "Nothing has been found to break our review rules yet.",
        rules: notice.rules,
        redress,
      };
    case "masked":
      return {
        restriction: `Published with parts removed: the parts of your ${noun} that seemed to break a rule are replaced by "${MASKED_TEXT}".`,
        facts: `Our automatic check flagged it when it was posted, and nobody had checked it within ${MODERATION_DEADLINE_HOURS} hours.`,
        automation:
          "Flagging it and replacing the parts were both automatic. No person has decided on it yet, and a person may still keep it as written or remove it.",
        ground: notice.rules.length > 0 ? "The replaced parts seemed to break these review rules:" : "The replaced parts seemed to break our review rules.",
        rules: notice.rules,
        redress,
      };
    case "removed":
      return {
        restriction: `Removed: your ${noun} is no longer shown.`,
        facts:
          notice.trigger === "report"
            ? "Someone reported it to us."
            : notice.trigger === "check"
              ? "Our automatic check flagged it for a person to look at."
              : "Our automatic check flagged it, or someone reported it to us.",
        automation: notice.trigger === "check" ? `The flag was automatic. ${NO_AUTOMATED_DECISION}` : NO_AUTOMATED_DECISION,
        ground: notice.illegal
          ? notice.rules.length > 0
            ? "A person judged it illegal under applicable law (the note below says why), and it broke these review rules:"
            : "A person judged it illegal under applicable law. The note below says why."
          : notice.rules.length > 0
            ? "It broke these review rules:"
            : "It broke our review rules.",
        rules: notice.rules,
        redress,
      };
  }
}
