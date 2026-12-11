import { beforeEach, describe, expect, it } from "bun:test";
import { maskFragments } from "@openbookings/pricing";
import { normalizeReviewBody } from "@openbookings/db/reviews";
import { mockModules } from "@/lib/mock-modules";

/**
 * Every public host reply, new or edited, goes through the moderation check on
 * its way to the db layer. The db layer turns the check into a status (clean
 * publishes, anything else is held); the fakes here do the same, from the
 * check they were handed, so the assertion is on what reaches them.
 */

type Check = { verdict: string; rules: string[]; fragments: string[]; source: string };
const clean = (): Check => ({ verdict: "clean", rules: [], fragments: [], source: "mistral" });

let check: Check = clean();
const checked: string[] = [];
const posted: { body: string; check: Check }[] = [];
const edited: { body: string; check: Check }[] = [];
const repliedMail: string[] = [];
type Report = { item: unknown; reporter: unknown; rule: unknown; note: unknown; goodFaith?: unknown; siteUrl?: unknown; name?: unknown; now?: Date };
const reports: Report[] = [];
const receipts: unknown[] = [];
const holdNotices: unknown[] = [];
const closedReports: string[] = [];
const actorTargets: unknown[] = [];

const statusOf = (c: Check) => (c.verdict === "clean" ? "published" : "pending");

await mockModules(
  import.meta.dir,
  {
    "next/cache": () => ({ revalidatePath: () => {} }),
    "@sentry/nextjs": () => ({ captureException: () => {} }),
    "@openbookings/cache": () => ({ purge: async () => {}, propertyReviewsKey: (id: string) => `reviews:${id}` }),
    "@openbookings/db": () => ({ getPool: () => ({}), withTransaction: async (fn: (tx: unknown) => unknown) => fn({}) }),
    "@openbookings/db/reviews": () => ({
      deleteHostReply: async () => ({ ok: true, propertyId: "p", reportIds: ["report-1"] }),
      editHostReply: async (_tx: unknown, i: { body: string; check: Check }) => {
        edited.push(i);
        return { ok: true, status: statusOf(i.check), propertyId: "p" };
      },
      insertPrivateReviewReply: async () => ({ ok: false, error: "not_found" }),
      postReviewReply: async (_tx: unknown, i: { body: string; check: Check }) => {
        posted.push(i);
        return { ok: true, status: statusOf(i.check), propertyId: "p", replyId: "reply-new" };
      },
      setReplySkipped: async () => ({ ok: true }),
      createReviewReport: async (_db: unknown, i: Report) => {
        reports.push(i);
        return { ok: true, reportId: "report-1", propertyName: "Canal House" };
      },
      normalizeReviewBody,
    }),
    "@openbookings/mailing/review-send": () => ({
      sendReviewReplied: async (reviewId: string) => {
        repliedMail.push(reviewId);
      },
      sendReportReceipt: async (i: unknown) => void receipts.push(i),
      sendHoldNotice: async (item: unknown) => void holdNotices.push(item),
      sendReportsClosed: async (ids: string[]) => void closedReports.push(...ids),
    }),
    "@openbookings/messaging": () => ({ deliverMessageToRecipient: async () => {}, detectCircumvention: () => null }),
    "@openbookings/moderation": () => ({
      checkText: async (text: string) => {
        checked.push(text);
        // A contact detail, as the check would copy it out of the text it was given.
        return text.includes("0612") ? { ...check, verdict: "flagged", rules: ["links_contact"], fragments: [text.slice(text.indexOf("0612"))] } : check;
      },
    }),
    "@/lib/auth": () => ({ auth: { api: {} }, getServerSession: async () => ({ user: { id: "host-1", email: "host@example.test" } }) }),
    "@/lib/rateLimit": () => ({ checkRateLimit: () => ({ allowed: true }) }),
    "./actor": () => ({
      messageFor: (error: string) => `failed: ${error}`,
      // A review of a property this member can't see looks like no review at all.
      reviewActor: async (_session: unknown, target: { reviewId?: string; replyId?: string }) => {
        actorTargets.push(target);
        if (target.reviewId === "review-other" || target.replyId === "answer-other") return null;
        return { userId: "host-1", propertyId: "p", reviewId: target.reviewId ?? "review-1" };
      },
    }),
  },
  ["@/lib/auth"],
);

const { deleteReviewReply, editReviewReply, replyToReview, reportGuestAnswer, reportReview } = await import("./actions");

beforeEach(() => {
  check = clean();
  checked.length = 0;
  posted.length = 0;
  edited.length = 0;
  repliedMail.length = 0;
  reports.length = 0;
  receipts.length = 0;
  holdNotices.length = 0;
  closedReports.length = 0;
  actorTargets.length = 0;
});

describe("the moderation check on host replies", () => {
  it("a flagged check stores the reply as pending, and the guest isn't emailed yet", async () => {
    check = { verdict: "flagged", rules: ["personal_details"], fragments: ["Kees de Vries"], source: "mistral" };
    const result = await replyToReview("review-1", { mode: "public", body: "Kees de Vries says thanks" });
    expect(checked).toEqual(["Kees de Vries says thanks"]);
    expect(posted.map((p) => p.check)).toEqual([check]);
    expect(result).toEqual({ ok: true, status: "pending" });
    expect(repliedMail).toEqual([]);
    // The host hears it is held, and why (DSA art. 17).
    expect(holdNotices).toEqual([{ kind: "reply", id: "reply-new" }]);
  });

  it("an unchecked check stores it as pending", async () => {
    check = { verdict: "unchecked", rules: [], fragments: [], source: "regex" };
    const result = await replyToReview("review-1", { mode: "public", body: "Thank you for staying" });
    expect(posted.map((p) => p.check)).toEqual([check]);
    expect(result).toEqual({ ok: true, status: "pending" });
  });

  it("a clean check publishes and emails the guest", async () => {
    const result = await replyToReview("review-1", { mode: "public", body: "Thank you for staying" });
    expect(posted.map((p) => p.check)).toEqual([clean()]);
    expect(result).toEqual({ ok: true, status: "published" });
    expect(repliedMail).toEqual(["review-1"]);
    expect(holdNotices).toEqual([]);
  });

  it("an edited reply is checked again", async () => {
    check = { verdict: "flagged", rules: ["abuse"], fragments: ["liar"], source: "mistral" };
    const result = await editReviewReply("reply-1", "You are a liar");
    expect(checked).toEqual(["You are a liar"]);
    expect(edited.map((e) => e.check)).toEqual([check]);
    expect(result).toEqual({ ok: true, status: "pending" });
    expect(holdNotices).toEqual([{ kind: "reply", id: "reply-1" }]);
  });

  it("a private reply is a message, not checked by the moderation check", async () => {
    await replyToReview("review-1", { mode: "private", body: "Call me" });
    expect(checked).toEqual([]);
  });

  it("a reply that is too long isn't sent to the check", async () => {
    const result = await replyToReview("review-1", { mode: "public", body: "x".repeat(1001) });
    expect(result.ok).toBe(false);
    expect(await editReviewReply("reply-1", "x".repeat(1001))).toMatchObject({ ok: false });
    expect(checked).toEqual([]);
  });
});

describe("one normalised text", () => {
  it("a new reply's fragment next to a trailing line break still masks", async () => {
    await replyToReview("review-1", { mode: "public", body: "Call 0612345678\r\nKees\r\n" });
    expect(checked).toEqual(["Call 0612345678\nKees"]);
    expect(maskFragments(normalizeReviewBody(posted[0]!.body)!, posted[0]!.check.fragments)).toBe("Call [removed]");
  });

  it("an edited reply's fragment next to a trailing line break still masks", async () => {
    await editReviewReply("reply-1", "  Call 0612345678\r\nKees\r\n");
    expect(checked).toEqual(["Call 0612345678\nKees"]);
    expect(maskFragments(normalizeReviewBody(edited[0]!.body)!, edited[0]!.check.fragments)).toBe("Call [removed]");
  });
});

describe("reporting a review", () => {
  it("reports the review as the member, for the review the actor check found", async () => {
    expect(await reportReview("review-1", { rule: "abuse", note: "Insults our staff.", goodFaith: true })).toEqual({ ok: true });
    expect(reports).toEqual([
      {
        item: { kind: "review", id: "review-1" },
        reporter: { kind: "host", userId: "host-1" },
        rule: "abuse",
        note: "Insults our staff.",
        goodFaith: true,
        name: undefined,
        siteUrl: expect.stringMatching(/^https?:\/\//),
        now: expect.any(Date),
      },
    ]);
  });

  it("a host may report illegal content too; the good-faith statement goes to the db layer as given", async () => {
    const why = "It names our receptionist and accuses her of theft: defamation.";
    expect(await reportReview("review-1", { rule: "illegal", note: why, goodFaith: false })).toEqual({ ok: true });
    expect(reports[0]).toMatchObject({ rule: "illegal", note: why, goodFaith: false });
  });

  it("passes the name the dialog sends", async () => {
    await reportReview("review-1", { rule: "abuse", note: "", goodFaith: true, name: "Anna de Vries" });
    expect(reports[0]).toMatchObject({ name: "Anna de Vries" });
  });

  it("confirms receipt to the reporting member's own address", async () => {
    await reportGuestAnswer("answer-1", { rule: "abuse", note: "", goodFaith: true });
    expect(receipts).toEqual([{ to: "host@example.test", propertyName: "Canal House", itemKind: "reply", reason: "abuse" }]);
  });

  it("a host cannot report another property's review", async () => {
    const result = await reportReview("review-other", { rule: "abuse", note: "", goodFaith: true });
    expect(result).toMatchObject({ ok: false });
    expect(reports).toEqual([]);
  });

  it("a guest's answer is checked by the reply's property, and reported as that reply", async () => {
    expect(await reportGuestAnswer("answer-1", { rule: "abuse", note: "", goodFaith: true })).toEqual({ ok: true });
    expect(actorTargets).toEqual([{ replyId: "answer-1" }]);
    expect(reports[0]).toMatchObject({ item: { kind: "reply", id: "answer-1" }, reporter: { kind: "host", userId: "host-1" } });
  });

  it("a host cannot report an answer on another property's review", async () => {
    expect(await reportGuestAnswer("answer-other", { rule: "abuse", note: "", goodFaith: true })).toMatchObject({ ok: false });
    expect(reports).toEqual([]);
  });
});

describe("deleting a reply", () => {
  it("tells the reporters of the deleted reply that their report closed", async () => {
    expect(await deleteReviewReply("reply-1")).toEqual({ ok: true, status: "published" });
    expect(closedReports).toEqual(["report-1"]);
  });
});
