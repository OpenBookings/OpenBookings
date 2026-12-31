import { beforeEach, describe, expect, test } from "bun:test";
import { mockModules } from "@/lib/mock-modules";

/**
 * The fast path to Roy: "New ticket" makes the Chatwoot conversation while
 * the host types, and Send only posts the message. Chatwoot and the database
 * are fakes; every call is recorded.
 */

let notes: string[] = [];
let ticketLinked: { type: string; id: string; label: string } | null = null;
let lookupFails = false;

type Draft = {
  organization_id: string;
  conversation_id: number;
  attributes: Record<string, string>;
  created_at: Date;
  /** Set while a change holds the draft (claimSupportTicketDraft). */
  updating_until?: number;
};

let calls: string[];
let drafts: Map<string, Draft>;
let assistant: boolean;
let createdStatus: string;
let failAttributes: boolean;
let nextConversation: number;
let draftTableMissing: boolean;
/** Runs right after the draft is read: another tab acting in between. */
let afterDraftRead: (() => Promise<void>) | null;

await mockModules(
  import.meta.dir,
  {
    "@openbookings/db": () => ({
      applySupportTicketStatus: async () => true,
      getSupportContact: async () => ({ user_id: "u1", chatwoot_contact_id: 1, source_id: "src-1", pubsub_token: "pub-1" }),
      saveSupportContact: async () => {
        throw new Error("contact exists");
      },
      insertSupportTicket: async (row: { conversationId: number }) => {
        calls.push(`db:insert ${row.conversationId}`);
        return "ticket-1";
      },
      isSupportTicketStatus: (v: unknown) => ["pending", "open", "snoozed", "resolved"].includes(String(v)),
      markSupportTicketSeen: async () => {},
      recordSupportTicketMessage: async () => true,
      getSupportTicketDraft: async (userId: string) => {
        const d = drafts.get(userId) ?? null;
        const between = afterDraftRead;
        afterDraftRead = null;
        await between?.();
        return d;
      },
      claimSupportTicketDraft: async (userId: string, id: number, leaseMs: number) => {
        const d = drafts.get(userId);
        if (!d || d.conversation_id !== id || (d.updating_until ?? 0) > Date.now()) return null;
        d.updating_until = Date.now() + leaseMs;
        return d.attributes;
      },
      saveSupportTicketDraft: async (userId: string, d: { organizationId: string; conversationId: number; attributes: Record<string, string> }) => {
        drafts.set(userId, { organization_id: d.organizationId, conversation_id: d.conversationId, attributes: d.attributes, created_at: new Date() });
      },
      updateSupportTicketDraftAttributes: async (userId: string, id: number, attributes: Record<string, string>) => {
        const d = drafts.get(userId);
        if (d && d.conversation_id === id) drafts.set(userId, { ...d, attributes, created_at: new Date(), updating_until: undefined });
      },
      takeSupportTicketDraft: async (userId: string, orgId: string) => {
        if (draftTableMissing) throw new Error('relation "support_ticket_drafts" does not exist');
        const d = drafts.get(userId);
        if (!d || d.organization_id !== orgId || (d.updating_until ?? 0) > Date.now()) return null;
        drafts.delete(userId);
        return d;
      },
      dropSupportTicketDraft: async (userId: string) => {
        const d = drafts.get(userId);
        drafts.delete(userId);
        return d?.conversation_id ?? null;
      },
      SUPPORT_DRAFT_MAX_AGE_MS: 30 * 60 * 1000,
    }),
    "@openbookings/support": () => ({
      ClientApiError: class ClientApiError extends Error {},
      clientApi: {
        createContact: async () => {
          throw new Error("contact exists");
        },
        createConversation: async (_src: string, attrs: Record<string, string>) => {
          const id = nextConversation++;
          calls.push(`cw:create ${id} ${attrs.category}${attrs.linked_id ? ` ${attrs.linked_id}` : ""}${attrs.draft ? " (draft)" : ""}`);
          return { id, status: createdStatus };
        },
        createMessage: async (_src: string, id: number, message: { content: string; files?: unknown }) => {
          calls.push(`cw:message ${id}${"files" in message ? " FILES" : ""}`);
          return { id: 500, content: message.content, message_type: 0, created_at: 1792400000 };
        },
        resolveConversation: async (_src: string, id: number) => {
          calls.push(`cw:resolve ${id}`);
        },
      },
      setConversationCustomAttributes: async (id: number, patch: Record<string, string | null>) => {
        calls.push(`cw:attrs ${id} ${JSON.stringify(patch)}`);
        if (failAttributes) throw new Error("403");
      },
      setConversationStatus: async (id: number, status: string) => {
        calls.push(`cw:status ${id} ${status}`);
      },
      getConversationMeta: async () => null,
      handOffToHuman: async (_id: number, note: string) => {
        notes.push(note);
      },
      supportFlags: {
        get assistantEnabled() {
          return assistant;
        },
        chatEnabled: true,
      },
    }),
    "./tickets": () => ({
      defaultPropertyId: async () => "prop-1",
      resolveLinked: async (_scope: unknown, type: string, id: string) => {
        if (lookupFails) throw new Error("database down");
        return id === "b-1" ? { label: "Booking #b-1", propertyId: "prop-1", about: "OB-1 · Hotel One" } : null;
      },
      resolveFollowUp: async () => null,
      getTicketAccess: async () => ({ ticket: { id: "ticket-1", status: "pending", linked: ticketLinked }, conversationId: 0, openerSourceId: "src-1", canWrite: true }),
    }),
  },
  [],
);

const { createTicket, draftTicket, requestPerson } = await import("./service");

const scope = { userId: "u1", userName: "Host", userEmail: "h@example.test", orgId: "org-1" } as never;
const input = (over: Record<string, unknown> = {}) => ({
  category: "bookings",
  linkedType: null,
  linkedId: null,
  followUpOf: null,
  route: "/dashboard",
  replayUrl: null,
  appVersion: null,
  ...over,
});

beforeEach(() => {
  process.env.ADMIN_APP_URL = "https://admin.test/";
  notes = [];
  ticketLinked = null;
  lookupFails = false;
  calls = [];
  drafts = new Map();
  assistant = true;
  createdStatus = "pending";
  failAttributes = false;
  nextConversation = 70;
  draftTableMissing = false;
  afterDraftRead = null;
});

describe("draft, then send", () => {
  test("a topic makes the conversation; Send then only posts the message", async () => {
    expect(await draftTicket(scope, input())).toEqual({ drafted: true });
    expect(calls).toEqual(["cw:create 70 bookings (draft)"]);

    calls = [];
    await createTicket(scope, { ...input(), message: "Can she arrive a day later?" });
    // The draft mark comes off alongside the message, not before it.
    expect(calls).toEqual(['cw:attrs 70 {"draft":null}', "cw:message 70", "db:insert 70"]);
    expect(drafts.size).toBe(0);
  });

  test("a tag picked while typing updates the same conversation, so Send still only posts", async () => {
    await draftTicket(scope, input());
    await draftTicket(scope, input({ linkedType: "booking", linkedId: "b-1" }));
    expect(calls).toEqual(["cw:create 70 bookings (draft)", 'cw:attrs 70 {"linked_type":"booking","linked_id":"b-1","about":"OB-1 · Hotel One","about_url":"https://admin.test/bookings/b-1"}']);

    calls = [];
    await createTicket(scope, { ...input({ linkedType: "booking", linkedId: "b-1" }), message: "" });
    expect(calls).toEqual(['cw:attrs 70 {"draft":null}', "cw:message 70", "db:insert 70"]);
  });

  test("a change Send hasn't drafted yet goes out first, before the message the assistant reads", async () => {
    await draftTicket(scope, input());
    calls = [];
    await createTicket(scope, { ...input({ category: "other" }), message: "hi" });
    expect(calls).toEqual(['cw:attrs 70 {"category":"other","draft":null}', "cw:message 70", "db:insert 70"]);
  });

  test("when the draft can't be updated, Send closes it and starts a new conversation", async () => {
    await draftTicket(scope, input());
    failAttributes = true;
    calls = [];
    await createTicket(scope, { ...input({ category: "other" }), message: "hi" });
    expect(calls).toEqual(['cw:attrs 70 {"category":"other","draft":null}', "cw:resolve 70", "cw:create 71 other", "cw:message 71", "db:insert 71"]);
  });

  test("a refused send keeps the draft", async () => {
    await draftTicket(scope, input());
    await expect(createTicket(scope, { ...input({ linkedType: "booking", linkedId: "nope" }), message: "hi" })).rejects.toThrow();
    expect(drafts.get("u1")?.conversation_id).toBe(70);
  });

  test("a failed unmark doesn't cost the host their ticket", async () => {
    await draftTicket(scope, input());
    failAttributes = true;
    calls = [];
    await createTicket(scope, { ...input(), message: "hi" });
    expect(calls).toEqual(['cw:attrs 70 {"draft":null}', "cw:message 70", "db:insert 70"]);
  });

  test("the next New ticket reuses an unsent draft", async () => {
    await draftTicket(scope, input());
    await draftTicket(scope, input({ category: "payments" }));
    expect(calls).toEqual(["cw:create 70 bookings (draft)", 'cw:attrs 70 {"category":"payments"}']);
  });

  test("a change from another tab after Send took the draft leaves the sent ticket alone", async () => {
    await draftTicket(scope, input());
    // Read in one tab; Send in another tab takes the draft before the change goes out.
    afterDraftRead = async () => {
      await createTicket(scope, { ...input(), message: "hi" });
    };
    calls = [];
    expect(await draftTicket(scope, input({ linkedType: "booking", linkedId: "b-1" }))).toEqual({ drafted: false });
    expect(calls).toEqual(['cw:attrs 70 {"draft":null}', "cw:message 70", "db:insert 70"]);
  });

  test("Send leaves a draft that's being changed alone and starts its own conversation", async () => {
    await draftTicket(scope, input());
    drafts.get("u1")!.updating_until = Date.now() + 60_000;
    calls = [];
    await createTicket(scope, { ...input(), message: "hi" });
    expect(calls).toEqual(["cw:create 71 bookings", "cw:message 71", "db:insert 71"]);
    expect(drafts.get("u1")?.conversation_id).toBe(70);
  });

  test("a change patches from what's on the conversation now, not from an older read", async () => {
    await draftTicket(scope, input());
    // Another tab tags a booking between this request's read and its claim.
    afterDraftRead = async () => {
      await draftTicket(scope, input({ linkedType: "booking", linkedId: "b-1" }));
    };
    calls = [];
    expect(await draftTicket(scope, input())).toEqual({ drafted: true });
    expect(calls).toEqual([
      'cw:attrs 70 {"linked_type":"booking","linked_id":"b-1","about":"OB-1 · Hotel One","about_url":"https://admin.test/bookings/b-1"}',
      'cw:attrs 70 {"linked_type":null,"linked_id":null,"about":null,"about_url":null}',
    ]);
  });

  test("a draft from another hotel group is closed, not reused", async () => {
    drafts.set("u1", { organization_id: "org-2", conversation_id: 9, attributes: {}, created_at: new Date() });
    await draftTicket(scope, input());
    expect(calls).toEqual(["cw:resolve 9", "cw:create 70 bookings (draft)"]);
  });

  test("without the assistant nothing is drafted: an empty open conversation would reach the team", async () => {
    assistant = false;
    expect(await draftTicket(scope, input())).toEqual({ drafted: false });
    expect(calls).toEqual([]);
  });

  test("an inbox that opens new conversations straight away gets no draft", async () => {
    createdStatus = "open";
    expect(await draftTicket(scope, input())).toEqual({ drafted: false });
    expect(calls).toEqual(["cw:create 70 bookings (draft)", "cw:resolve 70"]);
    expect(drafts.size).toBe(0);
  });

  test("Send works without drafts, e.g. before their table exists", async () => {
    draftTableMissing = true;
    await createTicket(scope, { ...input(), message: "hi" });
    expect(calls).toEqual(["cw:create 70 bookings", "cw:message 70", "db:insert 70"]);
  });

  test("messages go out as text: no files", async () => {
    await createTicket(scope, { ...input(), message: "hi" });
    expect(calls.some((c) => c.includes("FILES"))).toBe(false);
  });
});

describe("what a ticket is about, for the support team", () => {
  const linked = { type: "booking", id: "b-1", label: "Booking OB-1" };

  test("the hand-off note names the linked booking and links to it", async () => {
    ticketLinked = linked;
    await requestPerson(scope, "ticket-1", "asked");
    expect(notes).toEqual([
      "**Hand-off from the support panel**\n\n**About:** OB\\-1 · Hotel One · [Open in admin](https://admin.test/bookings/b-1)\n\nThe host pressed “Talk to a person”.",
    ]);
  });

  test("a failed lookup doesn't cost the host their hand-off; no admin address, no link", async () => {
    ticketLinked = linked;
    lookupFails = true;
    delete process.env.ADMIN_APP_URL;
    await requestPerson(scope, "ticket-1", "asked");
    expect(notes[0]).toContain("**About:** Booking OB\\-1\n");
  });

  test("a ticket without a linked item says nothing about one", async () => {
    await requestPerson(scope, "ticket-1", "not_answered");
    expect(notes).toEqual(["**Hand-off from the support panel**\n\nThe host said the assistant's answer didn't help."]);
  });
});
