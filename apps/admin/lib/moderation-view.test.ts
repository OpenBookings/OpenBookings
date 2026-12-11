import { describe, expect, test } from "bun:test";
import type { QueueRow } from "./moderation";
import { highlightSegments, itemView } from "./moderation-view";

const HOUR = 3_600_000;
const WRITTEN = new Date("2031-11-15T12:00:00Z");

const row = (over: Partial<QueueRow> = {}): QueueRow => ({
  kind: "review",
  id: "b7b02a1c-52c4-4c3e-9d1f-0a5b2c3d4e5f",
  replyAuthor: null,
  version: "1",
  propertyId: "p",
  propertyName: "Canal Lantern Hotel",
  bookingId: "b7b02a1c-52c4-4c3e-9d1f-0a5b2c3d4e5f",
  authorName: "Anna",
  authorCountry: "NL",
  stayMonth: "2031-11-01",
  score: 3,
  body: "The night man was a useless idiot. Text +31 6 12345678.",
  textPurged: false,
  maskedBody: null,
  fragments: ["useless idiot", "+31 6 12345678"],
  rules: ["abuse", "links_contact"],
  otherReasons: [],
  checkSource: "mistral",
  status: "pending",
  writtenAt: WRITTEN,
  deadline: new Date(WRITTEN.getTime() + 72 * HOUR),
  deadlineMay: true,
  publishedAt: null,
  publishedByDeadline: false,
  reviewStatus: null,
  authorReachable: true,
  rewriteUntil: new Date("2031-12-26T12:00:00Z"),
  rewriteUsed: false,
  reports: [],
  escalatedAt: null,
  reopened: false,
  decision: null,
  ...over,
});

describe("highlightSegments", () => {
  test("marks every occurrence, merging overlaps, ignoring what isn't there", () => {
    expect(highlightSegments("Jan Jansen and Jan Jansen", ["Jan Jansen", "Jansen and", "Piet"])).toEqual([
      { text: "Jan Jansen and", flagged: true },
      { text: " ", flagged: false },
      { text: "Jan Jansen", flagged: true },
    ]);
    expect(highlightSegments("Clean text.", [])).toEqual([{ text: "Clean text.", flagged: false }]);
    expect(highlightSegments("", ["x"])).toEqual([{ text: "", flagged: false }]);
  });
});

describe("itemView", () => {
  test("a held review: countdown, rules, the score aside, the removal spelled out", () => {
    const view = itemView(row(), new Date(WRITTEN.getTime() + 31 * HOUR));
    expect(view.kindLabel).toBe("Review");
    expect(view.context).toEqual({ before: "Canal Lantern Hotel · ", after: " · Anna, NL · stayed Nov 2031" });
    expect(view.bookingRef).toBe("OB-B7B0-2A1C");
    expect(view.badge).toEqual({ text: "Publishes masked in 41 h", tone: "amber" });
    expect(view.rules.map((r) => r.id)).toEqual(["abuse", "links_contact"]);
    expect(view.foundBy).toBe("Found by the contact check and Mistral");
    expect(view.text?.filter((s) => s.flagged).map((s) => s.text)).toEqual(["useless idiot", "+31 6 12345678"]);
    expect(view.footnote).toBe("Score 3/10 · not part of the decision");
    expect(view.actions?.remove).toMatchObject({
      title: "Remove Anna's review of Canal Lantern Hotel?",
      removing: "Removing Anna's review of Canal Lantern Hotel",
      preselected: ["abuse", "links_contact"],
    });
    expect(view.actions?.remove.summary).toBe(
      "It never appears on the property page. Anna gets a short email that it was removed; the review page shows the rules it broke and your note. Anna can write it once more before 26 Dec.",
    );
  });

  test("red under 12 hours; past the deadline it waits", () => {
    expect(itemView(row(), new Date(WRITTEN.getTime() + 66 * HOUR)).badge).toEqual({ text: "Publishes masked in 6 h", tone: "red" });
    expect(itemView(row({ checkSource: null, deadlineMay: false }), new Date(WRITTEN.getTime() + 80 * HOUR)).badge?.text).toBe(
      "Past the deadline · waits for you",
    );
  });

  test("a flagged item whose words couldn't be pinpointed stays in Held, waiting for a person", () => {
    const vague = row({ fragments: [], deadlineMay: false });
    const early = itemView(vague, new Date(WRITTEN.getTime() + 10 * HOUR));
    expect(early.badge).toEqual({ text: "Needs a person: the flagged words couldn't be pinpointed", tone: "amber" });
    expect(early.explanation).toContain("won't publish on its own at the deadline");
    expect(itemView(vague, new Date(WRITTEN.getTime() + 80 * HOUR)).badge).toEqual({
      text: "Needs a person: the flagged words couldn't be pinpointed",
      tone: "red",
    });
  });

  test("a missing text says whether it was purged or never written", () => {
    const decided = { decision: "removed" as const, rules: ["abuse" as const], illegal: false, trigger: null, note: null, decidedAt: WRITTEN, decidedBy: "staff@example.test", restoredAt: null };
    const purged = itemView(row({ status: "removed", body: null, textPurged: true, decision: decided }), WRITTEN);
    expect(purged.text).toBeNull();
    expect(purged.textNote).toBe("The text was deleted 12 months after the decision.");
    // Nothing left to put back.
    expect(purged.restore).toBeNull();
    const scoreOnly = itemView(row({ status: "removed", body: null, textPurged: false, decision: decided }), WRITTEN);
    expect(scoreOnly.textNote).toBe("No text: a score only.");
    expect(itemView(row(), WRITTEN).textNote).toBeNull();
  });

  test("an unchecked item says so", () => {
    const view = itemView(row({ checkSource: "unchecked", rules: [], fragments: [] }), WRITTEN);
    expect(view.badge).toEqual({ text: "Not checked yet · retrying every 15 min", tone: "grey" });
    expect(view.explanation).toContain("Nothing was found by the contact check.");
    expect(view.explanation).toContain("as written in 72 h");
  });

  test("a reported reply from the property", () => {
    const view = itemView(
      row({
        kind: "reply",
        replyAuthor: "host",
        status: "published",
        score: null,
        reviewStatus: "published",
        rules: [],
        fragments: [],
        checkSource: "regex",
        reports: [
          { id: "r1", reporterKind: "public", reason: "personal_details", note: null, goodFaith: true, pageUrl: "https://ob.example/p/hotel", name: "Pat Jansen", emailLeft: true, status: "open", createdAt: WRITTEN },
          { id: "r2", reporterKind: "public", reason: "illegal", note: "Defamation of a named employee under Dutch law.", goodFaith: false, pageUrl: null, name: null, emailLeft: false, status: "open", createdAt: WRITTEN },
        ],
      }),
      WRITTEN,
    );
    expect(view.kindLabel).toBe("Reply from the property");
    expect(view.badge).toEqual({ text: "Live while you look", tone: "blue" });
    expect(view.footnote).toBe("Reply · the review it answers is live");
    expect(view.reports).toEqual([
      { who: "Public", name: "Pat Jansen", rule: "No personal details", illegal: false, note: null, pageUrl: "https://ob.example/p/hotel", extra: "no note, email left for the outcome" },
      {
        who: "Public",
        name: null,
        rule: "Illegal content",
        illegal: true,
        note: "Defamation of a named employee under Dutch law.",
        pageUrl: null,
        extra: "no email left, no good-faith statement (made before it was asked)",
      },
    ]);
    expect(view.actions).toMatchObject({ keepLabel: "Keep · dismiss reports", removeLabel: "Remove · uphold…" });
    expect(view.actions?.remove.title).toBe("Remove Canal Lantern Hotel's reply to Anna's review?");
    expect(view.actions?.remove.summary).toBe(
      "It disappears from the review's thread. The property gets a short email that it was removed; its Reviews page shows the rules it broke and your note. Its 2 open reports close as upheld.",
    );
    expect(view.actions?.remove.preselected).toEqual(["personal_details"]);
  });

  test("a decided item has no actions", () => {
    const view = itemView(
      row({
        status: "removed",
        decision: { decision: "removed", rules: ["abuse"], illegal: true, trigger: "report", note: "No insults.", decidedAt: WRITTEN, decidedBy: "staff@example.test", restoredAt: null },
      }),
      WRITTEN,
    );
    expect(view.actions).toBeNull();
    // Removed by a decision, its text still there: it can be put back after an objection.
    expect(view.restore).toMatchObject({ title: expect.stringMatching(/^Restore /) });
    expect(view.badge).toEqual({ text: "Removed", tone: "red" });
    expect(view.decision).toMatchObject({
      label: "Removed",
      note: "No insults.",
      rules: [{ id: "abuse", title: "No abuse or hate" }],
      illegal: true,
      trigger: "Reported",
    });
    expect(view.text).toEqual([{ text: row().body!, flagged: false }]);
  });

  test("a kept item reported again shows the Keep, and can be decided once more", () => {
    const view = itemView(
      row({
        status: "published",
        decision: { decision: "kept", rules: [], illegal: false, trigger: "check", note: null, decidedAt: WRITTEN, decidedBy: "staff@example.test", restoredAt: null },
        reopened: true,
        reports: [
          { id: "r1", reporterKind: "host", reason: "personal_details", note: "Names our staff", goodFaith: true, pageUrl: null, name: null, emailLeft: false, status: "open", createdAt: new Date(WRITTEN.getTime() + 3_600_000) },
        ],
      }),
      WRITTEN,
    );
    expect(view.badge).toEqual({ text: "Kept · reported again", tone: "amber" });
    expect(view.decision).toMatchObject({ label: "Kept" });
    expect(view.actions).toMatchObject({ keepLabel: "Keep · dismiss reports", removeLabel: "Remove · uphold…" });
    expect(view.actions!.remove.preselected).toContain("personal_details");
  });

  test("an item staff told the police about says so", () => {
    expect(itemView(row(), WRITTEN).escalated).toBeNull();
    expect(itemView(row({ escalatedAt: new Date("2026-12-12T13:05:00Z") }), WRITTEN).escalated).toMatch(/^Police told on 12 Dec 2026(,| at) 14:05$/);
  });
});
