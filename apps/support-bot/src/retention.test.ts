import "./testing/mocks";
import { describe, expect, it } from "bun:test";

// Imported after the mocks are registered, like index.test.ts and process.test.ts:
// a static import is loaded before mocks.ts runs, so the real Chatwoot client
// would be cached for every later file in this bun process (index.test.ts's
// retention route then answers 503 when this file happens to run first).
const { MAX_PAGES, conversationCutoff, purgeOldSupportConversations } = await import("./retention");

/** A Chatwoot double with a fixed result per filter page. */
function fakeChatwoot(opts: {
  conversationPages?: { id: number; contactId: number | null }[][];
  contactPages?: number[][];
  withConversations?: number[];
  failDeleteConversation?: number[];
}) {
  const calls: string[] = [];
  return {
    calls,
    chatwoot: {
      inactiveConversations: async (cutoff: Date, page: number) => {
        calls.push(`list conversations ${cutoff.toISOString()} p${page}`);
        return opts.conversationPages?.[page - 1] ?? [];
      },
      inactiveContacts: async (cutoff: Date, page: number) => {
        calls.push(`list contacts ${cutoff.toISOString()} p${page}`);
        return opts.contactPages?.[page - 1] ?? [];
      },
      contactHasConversations: async (id: number) => (opts.withConversations ?? []).includes(id),
      deleteConversation: async (id: number) => {
        if (opts.failDeleteConversation?.includes(id)) throw new Error(`Chatwoot DELETE ${id} failed: 500`);
        calls.push(`delete conversation ${id}`);
      },
      deleteContact: async (id: number) => {
        calls.push(`delete contact ${id}`);
      },
    },
  };
}

const NOW = new Date("2026-12-11T04:30:00Z");

describe("support conversation retention", () => {
  it("is due 2 years after the last activity", () => {
    expect(conversationCutoff(NOW).toISOString()).toBe("2024-12-11T04:30:00.000Z");
  });

  it("deletes idle conversations, then idle contacts with nothing left, and our copies of both", async () => {
    const fake = fakeChatwoot({
      conversationPages: [[{ id: 1, contactId: 10 }, { id: 2, contactId: 11 }], [{ id: 3, contactId: null }]],
      contactPages: [[20, 21]],
      withConversations: [21],
    });
    const forgotten: string[] = [];
    const result = await purgeOldSupportConversations(NOW, {
      chatwoot: fake.chatwoot,
      forgetSupportConversations: async (ids) => (forgotten.push(`tickets ${ids.join(",")}`), ids.length),
      forgetSupportContacts: async (ids) => (forgotten.push(`contacts ${ids.join(",")}`), ids.length),
      purgeStaleSupportTickets: async () => 4,
      reportError: () => {},
    });

    expect(result).toEqual({ conversations: 3, contacts: 1, tickets: 7, failures: 0 });
    // Every page is listed before anything is deleted: Chatwoot deletes in
    // the background, so the pages must not shift under the loop.
    expect(fake.calls).toEqual([
      "list conversations 2024-12-11T04:30:00.000Z p1",
      "list conversations 2024-12-11T04:30:00.000Z p2",
      "list conversations 2024-12-11T04:30:00.000Z p3",
      "delete conversation 1",
      "delete conversation 2",
      "delete conversation 3",
      "list contacts 2024-12-11T04:30:00.000Z p1",
      "list contacts 2024-12-11T04:30:00.000Z p2",
      "delete contact 20",
    ]);
    expect(forgotten).toEqual(["tickets 1,2,3", "contacts 20"]);
  });

  it("skips a conversation Chatwoot refuses, counts it, and goes on", async () => {
    const fake = fakeChatwoot({ conversationPages: [[{ id: 1, contactId: null }, { id: 2, contactId: null }]] });
    const errors: unknown[] = [];
    const forgotten: number[][] = [];
    const result = await purgeOldSupportConversations(NOW, {
      chatwoot: { ...fake.chatwoot, deleteConversation: async (id) => { if (id === 1) throw new Error("500"); } },
      forgetSupportConversations: async (ids) => (forgotten.push(ids), ids.length),
      forgetSupportContacts: async () => 0,
      purgeStaleSupportTickets: async () => 0,
      reportError: (e) => errors.push(e),
    });
    expect(result).toMatchObject({ conversations: 1, failures: 1 });
    expect(forgotten).toEqual([[2]]);
    expect(errors).toHaveLength(1);
  });

  it(`stops after ${MAX_PAGES} pages a run`, async () => {
    const pages = Array.from({ length: MAX_PAGES + 5 }, (_, i) => [{ id: i + 1, contactId: null }]);
    const fake = fakeChatwoot({ conversationPages: pages });
    const result = await purgeOldSupportConversations(NOW, {
      chatwoot: fake.chatwoot,
      forgetSupportConversations: async (ids) => ids.length,
      forgetSupportContacts: async () => 0,
      purgeStaleSupportTickets: async () => 0,
      reportError: () => {},
    });
    expect(result.conversations).toBe(MAX_PAGES);
  });
});
