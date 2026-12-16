import { beforeEach, describe, expect, it } from "bun:test";
import { botTurns, chatwootCalls, resetMocks, supportTickets } from "../testing/mocks";
import type { ChatFn } from "../agent/loop";

const { cleanTicketTitle, nameTicket, TICKET_TITLE_MAX } = await import("./title");
const { processConversation } = await import("../process");

beforeEach(resetMocks);

const usage = { modelCalls: 1, promptTokens: 40, completionTokens: 6 };

describe("cleanTicketTitle", () => {
  it("keeps one plain line", () => {
    expect(cleanTicketTitle('"Guest wants to arrive a day later."')).toBe("Guest wants to arrive a day later");
    expect(cleanTicketTitle("Title: payout missing\nmore text")).toBe("Payout missing");
    expect(cleanTicketTitle("**Rates won't save**")).toBe("Rates won't save");
  });

  it("is nothing when the model wrote nothing", () => {
    expect(cleanTicketTitle("  \n ")).toBeNull();
    expect(cleanTicketTitle('""')).toBeNull();
  });

  it("cuts a long title at a word", () => {
    const title = cleanTicketTitle("word ".repeat(40))!;
    expect(title.length).toBeLessThanOrEqual(TICKET_TITLE_MAX);
    expect(title.endsWith("…")).toBe(true);
    expect(title).not.toContain("wor…");
  });
});

describe("nameTicket", () => {
  it("saves the title and returns the call's usage", async () => {
    const saved: string[] = [];
    const used = await nameTicket(5, "msg", {
      model: async () => ({ text: "Payout missing", usage }),
      save: async (_id, title) => (saved.push(title), true),
    });
    expect(saved).toEqual(["Payout missing"]);
    expect(used).toEqual(usage);
  });

  it("waits for the ticket row the business app writes after the message", async () => {
    let tries = 0;
    await nameTicket(5, "msg", {
      model: async () => ({ text: "Payout missing", usage }),
      save: async () => ++tries === 3,
      waitMs: 1,
    });
    expect(tries).toBe(3);
  });

  it("never throws: a failed model keeps the app's title", async () => {
    const used = await nameTicket(5, "msg", {
      model: async () => {
        throw new Error("model down");
      },
      save: async () => {
        throw new Error("should not save");
      },
    });
    expect(used).toBeNull();
  });
});

describe("host pipeline: ticket title", () => {
  const payload = {
    eventId: "message_created:31",
    conversationId: 91,
    messageId: 31,
    content: "A guest wants to arrive a day later, can I move the booking?",
    guestEmail: null,
    audience: "host" as const,
    hostUserId: "user_host_1",
    ticket: { category: "bookings", linkedType: null, linkedId: null },
  };
  const reply: ChatFn = async () => ({ content: "Yes, you can." });

  it("names the ticket from the first message, beside the reply", async () => {
    supportTickets.set(91, { id: "t-1", organization_id: "org_a", opened_by_user_id: "user_host_1", status: "open", title: "Booking" });
    // The row the webhook opens for the turn.
    botTurns.push({
      eventId: payload.eventId, conversationId: 91, contactId: null, audience: "host", receivedAt: 0,
      outcome: null, promptTokens: 0, completionTokens: 0, modelCalls: 0, toolCalls: 0,
    });
    const asked: string[] = [];
    await processConversation(payload, {
      chat: reply,
      title: async (message) => (asked.push(message), { text: "Guest wants to arrive a day later", usage }),
    });
    expect(asked).toEqual([payload.content]);
    expect(supportTickets.get(91)!.title).toBe("Guest wants to arrive a day later");
    expect(chatwootCalls.map((c) => c.kind)).toEqual(["reply"]);
    // Its tokens count towards the turn.
    expect(botTurns[0]).toMatchObject({ outcome: "reply", promptTokens: 40, completionTokens: 6 });
  });

  it("leaves the title alone after the first message", async () => {
    supportTickets.set(91, { id: "t-1", organization_id: "org_a", opened_by_user_id: "user_host_1", status: "open", title: "Mine" });
    botTurns.push({ conversationId: 91, modelRef: "mistral:small" } as (typeof botTurns)[number]);
    let asked = 0;
    await processConversation(
      { ...payload, eventId: "message_created:32" },
      { chat: reply, title: async () => (asked++, { text: "Other", usage }) },
    );
    expect(asked).toBe(0);
    expect(supportTickets.get(91)!.title).toBe("Mine");
  });

  it("a failed title call still gets the host their answer", async () => {
    supportTickets.set(91, { id: "t-1", organization_id: "org_a", opened_by_user_id: "user_host_1", status: "open", title: "Booking" });
    await processConversation(payload, {
      chat: reply,
      title: async () => {
        throw new Error("model down");
      },
    });
    expect(chatwootCalls).toEqual([{ kind: "reply", conversationId: 91, content: "Yes, you can." }]);
    expect(supportTickets.get(91)!.title).toBe("Booking");
  });
});
