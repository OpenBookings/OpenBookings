import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The review rules page states what the moderation code does. Read as source:
 * the statements sit in JSX, with &apos; for apostrophes.
 */
const source = readFileSync(join(import.meta.dir, "page.tsx"), "utf8").replace(/\s+/g, " ").replaceAll("&apos;", "'");

describe("review rules page", () => {
  test("§3: a held text whose flagged words couldn't be pinpointed waits for a person (publishOverdue)", () => {
    expect(source).toContain("If we can't tell which words broke a rule, it waits for a person instead of being published automatically.");
  });

  test("§4: a rewritten review starts a new thread (submitReview's closeOldThread)", () => {
    expect(source).toContain(
      "The property's replies to the removed review, and the guest's answers to them, are deleted when the guest writes it again: the property can reply to the new review.",
    );
  });

  test("§6: illegal content with an explanation, the good-faith statement, the location, an email for anyone (createReviewReport)", () => {
    expect(source).toContain("or because you believe it is illegal. If you report it as illegal, explain why");
    expect(source).toContain("confirm that it is accurate and complete to the best of your knowledge");
    expect(source).toContain("the review or reply and the page it is on");
    expect(source).toContain("If you're not signed in, you can leave an email address for them, or report without one");
    expect(source).not.toContain("tick to receive updates");
    // reportOutcome: REPORT_DECIDED_BY_PERSON.
    expect(source).toContain("The outcome email says whether automated means were used to decide: they never are.");
  });
});
