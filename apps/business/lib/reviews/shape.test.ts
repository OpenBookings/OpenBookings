import { describe, expect, test } from "bun:test";
import type { ReviewReply } from "@openbookings/db/reviews";
import { filterHostReviews, hasHostReply, heldTextForHost, initialTab, lastHandling, needsReply, summarize, type HostReview } from "./shape";

const NOW = new Date("2031-11-20T12:00:00Z");

let n = 0;
function review(extra: Partial<HostReview> = {}): HostReview {
  n += 1;
  return {
    id: `r${n}`,
    bookingId: `b${n}`,
    propertyId: "p1",
    propertyName: "Canal House",
    timeZone: "Europe/Amsterdam",
    score: 8,
    body: "Nice.",
    authorName: "Anna",
    authorCountry: "NL",
    stayMonth: "2031-11-01",
    roomLabel: "Double",
    status: "published",
    flaggedReason: null,
    report: null,
    replyReports: {},
    postedAt: "2031-11-15T10:00:00.000Z",
    replies: [],
    privateReplyAt: null,
    skippedAt: null,
    nextRole: "host",
    threadLength: extra.replies?.length ?? 0,
    ...extra,
  };
}

const reply = (role: "host" | "guest"): ReviewReply => ({
  id: `x${role}`,
  role,
  body: "Thanks",
  status: "published",
  publishedAt: "2031-11-16T10:00:00.000Z",
  editedAt: null,
  createdAt: "2031-11-16T10:00:00.000Z",
});

describe("needsReply", () => {
  test("a fresh published review needs a reply", () => {
    expect(needsReply(review())).toBe(true);
  });
  test("not after a host reply", () => {
    expect(needsReply(review({ replies: [reply("host")], nextRole: "guest" }))).toBe(false);
  });
  test("again after the guest answered", () => {
    expect(needsReply(review({ replies: [reply("host"), reply("guest")], nextRole: "host" }))).toBe(true);
  });
  test("not after a private reply with no public thread", () => {
    expect(needsReply(review({ privateReplyAt: "2031-11-16T10:00:00.000Z" }))).toBe(false);
  });
  test("not after a private reply that came after the guest's answer", () => {
    const answered = [reply("host"), { ...reply("guest"), createdAt: "2031-11-17T10:00:00.000Z" }];
    expect(needsReply(review({ replies: answered, nextRole: "host", privateReplyAt: "2031-11-18T10:00:00.000Z" }))).toBe(false);
    expect(needsReply(review({ replies: answered, nextRole: "host", privateReplyAt: "2031-11-16T09:00:00.000Z" }))).toBe(true);
  });
  test("not when the host marked it as needing no reply", () => {
    expect(needsReply(review({ skippedAt: "2031-11-16T10:00:00.000Z" }))).toBe(false);
  });
  test("again when the guest answers after it was marked", () => {
    const answered = [reply("host"), { ...reply("guest"), createdAt: "2031-11-17T10:00:00.000Z" }];
    expect(needsReply(review({ replies: answered, skippedAt: "2031-11-16T12:00:00.000Z" }))).toBe(true);
  });
  test("not while the review is being checked", () => {
    expect(needsReply(review({ status: "pending" }))).toBe(false);
  });
  test("not when the guest's answer was removed: there is nothing the host can see to reply to", () => {
    // host, guest (removed): the host's turn on the server, but the host sees only its own reply.
    expect(needsReply(review({ replies: [reply("host")], nextRole: "host", threadLength: 2 }))).toBe(false);
  });
  test("not when its own reply was removed: the turn is the guest's", () => {
    expect(needsReply(review({ replies: [{ ...reply("host"), status: "removed" }], nextRole: "guest" }))).toBe(false);
  });
});

describe("hasHostReply", () => {
  test("a public reply counts; a removed one doesn't", () => {
    expect(hasHostReply(review({ replies: [reply("host")] }))).toBe(true);
    expect(hasHostReply(review({ replies: [{ ...reply("host"), status: "removed" }] }))).toBe(false);
    expect(hasHostReply(review({ replies: [reply("guest")] }))).toBe(false);
  });
});

describe("summarize", () => {
  test("no average below 3 recent reviews", () => {
    expect(summarize([review(), review()], "all", NOW).average).toBeNull();
  });
  test("averages the last 24 months and names the band", () => {
    const list = [
      review({ score: 9 }),
      review({ score: 8 }),
      review({ score: 9 }),
      review({ score: 1, postedAt: "2029-10-01T10:00:00.000Z" }),
    ];
    const s = summarize(list, "all", NOW);
    expect(s.average).toBe(8.7);
    expect(s.band).toBe("Great");
    expect(s.recentCount).toBe(3);
    expect(s.waiting).toBe(4);
    expect(s.bands.find((b) => b.id === "terrific")?.count).toBe(2);
  });
  test("one property only", () => {
    const list = [review({ propertyId: "p2" }), review()];
    expect(summarize(list, "p2", NOW).recentCount).toBe(1);
  });
  test("reviews being checked don't count", () => {
    expect(summarize([review({ status: "pending" })], "all", NOW)).toMatchObject({ recentCount: 0, waiting: 0 });
  });
  test("a review removed on the property's report doesn't count, and isn't waiting", () => {
    expect(summarize([review({ status: "removed", report: "upheld" })], "all", NOW)).toMatchObject({ recentCount: 0, waiting: 0 });
  });
});

describe("a review removed on the property's report", () => {
  test("is in All, with nothing to reply to", () => {
    const removed = review({ status: "removed", report: "upheld" });
    expect(filterHostReviews([removed], { tab: "all", propertyId: "all", band: "all", sort: "newest" })).toEqual([removed]);
    expect(filterHostReviews([removed], { tab: "reply", propertyId: "all", band: "all", sort: "newest" })).toEqual([]);
    expect(filterHostReviews([removed], { tab: "checking", propertyId: "all", band: "all", sort: "newest" })).toEqual([]);
  });
});

describe("filterHostReviews", () => {
  const list = [review({ score: 9 }), review({ score: 5 }), review({ score: 6, status: "pending" }), review({ score: 7, nextRole: "guest" })];
  test("tabs", () => {
    expect(filterHostReviews(list, { tab: "reply", propertyId: "all", band: "all", sort: "newest" })).toHaveLength(2);
    expect(filterHostReviews(list, { tab: "all", propertyId: "all", band: "all", sort: "newest" })).toHaveLength(3);
    expect(filterHostReviews(list, { tab: "checking", propertyId: "all", band: "all", sort: "newest" })).toHaveLength(1);
  });
  test("lowest first, and the okay band is 5 and 6", () => {
    const sorted = filterHostReviews(list, { tab: "all", propertyId: "all", band: "all", sort: "lowest" });
    expect(sorted.map((r) => r.score)).toEqual([5, 7, 9]);
    const okay = filterHostReviews(list, { tab: "all", propertyId: "all", band: "okay", sort: "newest" });
    expect(okay.map((r) => r.score)).toEqual([5]);
  });
});

describe("heldTextForHost", () => {
  test("the flagged parts are masked, every occurrence", () => {
    expect(
      heldTextForHost({ body: "Jan Jansen was rude. Ask Jan Jansen.", flaggedReason: "personal_details", fragments: ["Jan Jansen"] }),
    ).toBe("[removed] was rude. Ask [removed].");
  });

  test("a rule whose words couldn't be pinpointed withholds the whole text", () => {
    expect(heldTextForHost({ body: "The porter was awful.", flaggedReason: "abuse", fragments: ["the porter is awful"] })).toBe("[removed]");
    expect(heldTextForHost({ body: "The porter was awful.", flaggedReason: "abuse", fragments: [] })).toBe("[removed]");
    expect(heldTextForHost({ body: "The porter was awful.", flaggedReason: "abuse", fragments: null })).toBe("[removed]");
  });

  test("held for no rule (the check couldn't run and found nothing): as written", () => {
    expect(heldTextForHost({ body: "Quiet room.", flaggedReason: null, fragments: [] })).toBe("Quiet room.");
  });
});

describe("initialTab", () => {
  test("To reply when something waits", () => {
    expect(initialTab([review({ skippedAt: "2031-11-16T10:00:00.000Z" }), review()])).toBe("reply");
  });
  test("All when nothing waits", () => {
    expect(initialTab([review({ skippedAt: "2031-11-16T10:00:00.000Z" })])).toBe("all");
  });
  test("All for an empty list", () => {
    expect(initialTab([])).toBe("all");
  });
});

describe("lastHandling", () => {
  test("nothing done yet", () => {
    expect(lastHandling(review())).toBeNull();
  });
  test("a public reply", () => {
    expect(lastHandling(review({ replies: [reply("host")], nextRole: "guest" }))).toBe("public");
  });
  test("a removed public reply doesn't count", () => {
    expect(lastHandling(review({ replies: [{ ...reply("host"), status: "removed" }], nextRole: "guest" }))).toBeNull();
  });
  test("a private reply", () => {
    expect(lastHandling(review({ privateReplyAt: "2031-11-16T10:00:00.000Z" }))).toBe("private");
  });
  test("marked as no reply needed", () => {
    expect(lastHandling(review({ skippedAt: "2031-11-16T10:00:00.000Z" }))).toBe("skip");
  });
  test("the latest one wins", () => {
    const r = review({
      replies: [reply("host")],
      nextRole: "guest",
      privateReplyAt: "2031-11-18T10:00:00.000Z",
      skippedAt: "2031-11-17T10:00:00.000Z",
    });
    expect(lastHandling(r)).toBe("private");
  });
});

describe("summarize: who is waiting", () => {
  test("first names of the reviews waiting for a reply, newest first", () => {
    const list = [
      review({ authorName: "Pieter", postedAt: "2031-11-18T10:00:00.000Z" }),
      review({ authorName: "Elena", postedAt: "2031-11-19T10:00:00.000Z" }),
      review({ authorName: "Jan", skippedAt: "2031-11-16T10:00:00.000Z" }),
    ];
    expect(summarize(list, "all", NOW).waitingNames).toEqual(["Elena", "Pieter"]);
  });
});
