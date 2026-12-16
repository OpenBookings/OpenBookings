import { describe, expect, test } from "bun:test";
import { closeStaleSupportDrafts, SUPPORT_DRAFT_GIVE_UP_MS } from "./drafts";

const now = new Date("2026-12-16T04:15:00Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);

function deps(stale: { conversationId: number; createdAt: Date }[], failing: number[] = []) {
  const forgotten: number[][] = [];
  return {
    forgotten,
    deps: {
      enabled: () => true,
      stale: async () => stale,
      close: async (id: number) => {
        if (failing.includes(id)) throw new Error("Chatwoot 502");
      },
      forget: async (ids: number[]) => {
        forgotten.push(ids);
        return ids.length;
      },
    },
  };
}

describe("closeStaleSupportDrafts", () => {
  test("forgets the drafts whose conversation closed", async () => {
    const { deps: d, forgotten } = deps([
      { conversationId: 1, createdAt: hoursAgo(2) },
      { conversationId: 2, createdAt: hoursAgo(5) },
    ]);
    expect(await closeStaleSupportDrafts(d, now)).toEqual({ closed: 2, failed: 0 });
    expect(forgotten).toEqual([[1, 2]]);
  });

  test("keeps a draft whose close failed, for the next run, and reports it", async () => {
    const { deps: d, forgotten } = deps(
      [
        { conversationId: 1, createdAt: hoursAgo(2) },
        { conversationId: 2, createdAt: hoursAgo(5) },
      ],
      [2],
    );
    expect(await closeStaleSupportDrafts(d, now)).toEqual({ closed: 1, failed: 1 });
    expect(forgotten).toEqual([[1]]);
  });

  test("gives up on one that kept failing for a week", async () => {
    const old = new Date(now.getTime() - SUPPORT_DRAFT_GIVE_UP_MS - 60_000);
    const { deps: d, forgotten } = deps([{ conversationId: 3, createdAt: old }], [3]);
    expect(await closeStaleSupportDrafts(d, now)).toEqual({ closed: 0, failed: 1 });
    expect(forgotten).toEqual([[3]]);
  });

  test("does nothing while support chat is off", async () => {
    const { deps: d, forgotten } = deps([{ conversationId: 1, createdAt: hoursAgo(2) }]);
    expect(await closeStaleSupportDrafts({ ...d, enabled: () => false }, now)).toEqual({ closed: 0, failed: 0 });
    expect(forgotten).toEqual([]);
  });
});
