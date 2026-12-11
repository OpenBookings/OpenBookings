import { describe, expect, test } from "bun:test";
import {
  MASKED_TEXT,
  MODERATION_DEADLINE_HOURS,
  REVIEW_RULES,
  REVIEW_RULE_IDS,
  fragmentRanges,
  isReviewRuleId,
  maskFragments,
  authorNotice,
  ILLEGAL_CONTENT,
  isReportReason,
  REPORT_EXPLANATION_MIN,
  REPORT_GOOD_FAITH_STATEMENT,
  reportReasonTitle,
  statementOfReasons,
  type AuthorModeration,
  type ReviewRuleId,
} from "./moderation";

describe("fragmentRanges", () => {
  test("every occurrence, overlapping and touching ones merged, in order", () => {
    expect(fragmentRanges("ab cd ab", ["ab", "b c", "d"])).toEqual([
      [0, 5],
      [6, 8],
    ]);
  });

  test("empty fragments and ones that aren't in the text are ignored", () => {
    expect(fragmentRanges("lovely stay", ["", "rude"])).toEqual([]);
  });
});

describe("maskFragments", () => {
  test("masks every occurrence of a fragment", () => {
    expect(maskFragments("call 0612345678 or 0612345678", ["0612345678"])).toBe(
      `call ${MASKED_TEXT} or ${MASKED_TEXT}`,
    );
  });

  test("masks the longer of two overlapping fragments in one piece", () => {
    expect(maskFragments("call 0612345678", ["0612345678", "call 0612345678"])).toBe(MASKED_TEXT);
    expect(maskFragments("call 0612345678", ["call 0612345678", "0612345678"])).toBe(MASKED_TEXT);
  });

  test("ignores a fragment that is not in the text", () => {
    expect(maskFragments("lovely stay", ["rude"])).toBe("lovely stay");
  });

  test("leaves the text unchanged with no fragments", () => {
    expect(maskFragments("lovely stay", [])).toBe("lovely stay");
  });

  test("a short fragment never matches inside an earlier mask", () => {
    expect(maskFragments("rude man, they moved my bags", ["rude man", "move"])).toBe(
      "[removed], they [removed]d my bags",
    );
  });

  test("a fragment that is part of the mask text is harmless", () => {
    expect(maskFragments("rude man", ["rude man", "removed"])).toBe("[removed]");
    expect(maskFragments("a removed b", ["[removed]", "removed"])).toBe("a [removed] b");
    expect(maskFragments("x [removed] y", ["[removed]"])).toBe("x [removed] y");
  });

  test("partially overlapping fragments mask in one piece", () => {
    expect(maskFragments("call 0612 x", ["call 06", "612 x"])).toBe("[removed]");
  });

  test("treats metacharacters literally", () => {
    expect(maskFragments("a.b axb (x) $1 foo", ["a.b", "(x)", "$1", ".*"])).toBe(
      "[removed] axb [removed] [removed] foo",
    );
  });

  test("ignores empty fragments", () => {
    expect(maskFragments("lovely stay", [""])).toBe("lovely stay");
  });
});

describe("review rules", () => {
  test("every rule has a title and description", () => {
    for (const id of REVIEW_RULE_IDS) {
      expect(REVIEW_RULES[id].title.length).toBeGreaterThan(0);
      expect(REVIEW_RULES[id].description.length).toBeGreaterThan(0);
    }
  });

  test("personal_details allows first names and bans surnames and accusations", () => {
    const text = REVIEW_RULES.personal_details.description.toLowerCase();
    expect(text).toContain("first name");
    expect(text).toContain("surname");
    expect(text).toContain("crime or misconduct");
  });

  test("no rule mentions the score", () => {
    for (const id of REVIEW_RULE_IDS) {
      expect(JSON.stringify(REVIEW_RULES[id]).toLowerCase()).not.toMatch(/score|rating|stars/);
    }
  });

  test("isReviewRuleId accepts known ids only", () => {
    expect(isReviewRuleId("abuse")).toBe(true);
    expect(isReviewRuleId("score")).toBe(false);
    expect(isReviewRuleId(3)).toBe(false);
  });

  test("MODERATION_DEADLINE_HOURS is 72", () => {
    expect(MODERATION_DEADLINE_HOURS).toBe(72);
  });
});

describe("authorNotice", () => {
  const base: AuthorModeration = {
    written: "Lovely stay. Call Jan on 0612345678.",
    flaggedRules: ["links_contact"],
    decision: null,
    decisionRules: [],
    decisionNote: null,
    decidedAt: null,
    publishedByDeadline: false,
    maskedBody: null,
    textPurged: false,
    deadlineMay: true,
    heldSince: "2026-11-20T10:00:00.000Z",
    decisionIllegal: false,
    decisionTrigger: null,
    checkRan: true,
  };

  test("held: waiting for a person, with the deadline 72 hours after it was written", () => {
    expect(authorNotice("pending", base)).toEqual({
      state: "held",
      deadline: new Date("2026-11-23T10:00:00.000Z"),
      publishesAtDeadline: true,
      rules: ["links_contact"],
      checkRan: true,
    });
    // The deadline can't publish it (deadlineMaySql): it waits for a person.
    expect(authorNotice("pending", { ...base, deadlineMay: false })).toMatchObject({ state: "held", publishesAtDeadline: false });
  });

  test("removed: the rules and note the person gave, and when", () => {
    const m = { ...base, decision: "removed" as const, decisionRules: ["abuse", "threat"] as ReviewRuleId[], decisionNote: "No insults.", decidedAt: "2026-11-21T09:00:00.000Z" };
    expect(authorNotice("removed", m)).toEqual({
      state: "removed",
      rules: ["abuse", "threat"],
      note: "No insults.",
      decidedAt: new Date("2026-11-21T09:00:00.000Z"),
      illegal: false,
      trigger: null,
    });
    expect(authorNotice("removed", { ...m, decisionIllegal: true, decisionTrigger: "report" })).toMatchObject({ illegal: true, trigger: "report" });
  });

  test("removed before moderation recorded decisions: no rules, note or date", () => {
    expect(authorNotice("removed", base)).toEqual({ state: "removed", rules: [], note: null, decidedAt: null, illegal: false, trigger: null });
  });

  test("published with parts removed by the deadline: the check's rules, not a decision's", () => {
    const m = { ...base, publishedByDeadline: true, maskedBody: "Lovely stay. Call Jan on [removed]." };
    expect(authorNotice("published", m)).toEqual({
      state: "masked",
      rules: ["links_contact"],
      published: "Lovely stay. Call Jan on [removed].",
      written: "Lovely stay. Call Jan on 0612345678.",
    });
  });

  test("published as written, kept, or published by the deadline with nothing to mask: nothing to say", () => {
    expect(authorNotice("published", base)).toBeNull();
    expect(authorNotice("published", { ...base, decision: "kept", publishedByDeadline: true, maskedBody: "x [removed]" })).toBeNull();
    expect(authorNotice("published", { ...base, publishedByDeadline: true })).toBeNull();
    expect(authorNotice("hidden", base)).toBeNull();
    expect(authorNotice("deleted", base)).toBeNull();
  });
});

describe("report reasons (DSA notices)", () => {
  test("a reason is a review rule or illegal content, nothing else", () => {
    for (const id of REVIEW_RULE_IDS) expect(isReportReason(id)).toBe(true);
    expect(isReportReason(ILLEGAL_CONTENT)).toBe(true);
    expect(isReportReason("spam")).toBe(false);
    expect(isReportReason(undefined)).toBe(false);
  });

  test("titles: the rule's, or Illegal content", () => {
    expect(reportReasonTitle("abuse")).toBe(REVIEW_RULES.abuse.title);
    expect(reportReasonTitle(ILLEGAL_CONTENT)).toBe("Illegal content");
  });

  test("illegal content needs an explanation, and every report a good-faith statement", () => {
    expect(REPORT_EXPLANATION_MIN).toBeGreaterThanOrEqual(20);
    expect(REPORT_GOOD_FAITH_STATEMENT).toBe(
      "I confirm the information in this report is accurate and complete, to the best of my knowledge.",
    );
  });
});

describe("statementOfReasons (DSA art. 17)", () => {
  const REDRESS =
    "Think we got it wrong? Reply to our email, or write to support@openbookings.co, and a person will look at it again. If they agree, we put it back and tell you. You can also take the matter to court.";

  test("held by the check: what, why, automated detection, a person decides, redress", () => {
    const s = statementOfReasons({ state: "held", deadline: new Date(), publishesAtDeadline: true, rules: ["abuse"], checkRan: true }, "review");
    expect(s).toEqual({
      restriction: `Held: your review isn't shown until a person at OpenBookings has checked it. If nobody has by the deadline, it is published with the flagged parts replaced by "${MASKED_TEXT}".`,
      facts: "Our automatic check flagged it when it was posted. Nobody reported it.",
      automation:
        "The check is automated: it can only hold a text, and replace the flagged parts at the deadline. Keeping or removing it is a person's decision.",
      ground: "It may break these review rules:",
      rules: ["abuse"],
      redress: REDRESS,
    });
  });

  test("held because the check couldn't run, waiting for a person", () => {
    const s = statementOfReasons({ state: "held", deadline: new Date(), publishesAtDeadline: false, rules: [], checkRan: false }, "answer");
    expect(s.restriction).toBe("Held: your answer isn't shown until a person at OpenBookings has checked it.");
    expect(s.facts).toBe("Our automatic check couldn't run when it was posted, so it is held until it can be checked. Nobody reported it.");
    expect(s.automation).toBe("The check is automated: it can only hold a text. Keeping or removing it is a person's decision.");
    expect(s.ground).toBe("Nothing has been found to break our review rules yet.");
  });

  test("masked at the deadline: automatic, nobody decided yet", () => {
    const s = statementOfReasons({ state: "masked", rules: ["links_contact"], published: "x", written: "y" }, "reply");
    expect(s.restriction).toBe(`Published with parts removed: the parts of your reply that seemed to break a rule are replaced by "${MASKED_TEXT}".`);
    expect(s.facts).toBe(`Our automatic check flagged it when it was posted, and nobody had checked it within ${MODERATION_DEADLINE_HOURS} hours.`);
    expect(s.automation).toBe("Flagging it and replacing the parts were both automatic. No person has decided on it yet, and a person may still keep it as written or remove it.");
    expect(s.ground).toBe("The replaced parts seemed to break these review rules:");
  });

  test("removed on a report, for breaking rules: a person decided, no automated means", () => {
    const s = statementOfReasons({ state: "removed", rules: ["abuse"], note: null, decidedAt: null, illegal: false, trigger: "report" }, "review");
    expect(s.restriction).toBe("Removed: your review is no longer shown.");
    expect(s.facts).toBe("Someone reported it to us.");
    expect(s.automation).toBe("A person at OpenBookings decided to remove it. No automated means were used to make that decision.");
    expect(s.ground).toBe("It broke these review rules:");
    expect(s.redress).toBe(REDRESS);
  });

  test("removed after the check held it, judged illegal", () => {
    const s = statementOfReasons({ state: "removed", rules: [], note: "Defamation.", decidedAt: null, illegal: true, trigger: "check" }, "answer");
    expect(s.facts).toBe("Our automatic check flagged it for a person to look at.");
    expect(s.automation).toBe(
      "The flag was automatic. A person at OpenBookings decided to remove it. No automated means were used to make that decision.",
    );
    expect(s.ground).toBe("A person judged it illegal under applicable law. The note below says why.");
    expect(s.rules).toEqual([]);
    const both = statementOfReasons({ state: "removed", rules: ["threat"], note: "x", decidedAt: null, illegal: true, trigger: null }, "review");
    expect(both.ground).toBe("A person judged it illegal under applicable law (the note below says why), and it broke these review rules:");
    expect(both.facts).toBe("Our automatic check flagged it, or someone reported it to us.");
  });
});
