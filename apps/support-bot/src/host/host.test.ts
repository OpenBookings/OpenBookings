import { beforeEach, describe, expect, it } from "bun:test";
import { botTurns, chatwootCalls, contextCache, hostMessages, readsFirst, resetMocks, sqlCalls, sqlResults, stripePayment, supportTickets, typingCalls } from "../testing/mocks";
import type { ChatFn, ChatResponse } from "../agent/loop";

const { HOST_AGENT, HOST_TOOLS } = await import("./tools");
const { normalizeBookingReference } = await import("./queries");
const { hostTicketNote } = await import("./prompt");
const { processConversation } = await import("../process");
const { renderSupportReplyEmail } = await import("../support/notify");
const { requiredAtStartup } = await import("../env");

const BOOKING_ID = "0a1b2c3d-1111-4222-8333-444455556666";

function bookingRow(overrides: Record<string, unknown> = {}) {
  return {
    booking_id: BOOKING_ID,
    status: "confirmed",
    check_in_date: "2026-11-01",
    check_out_date: "2026-11-03",
    total_cents: 20700,
    rooms_total_cents: 19050,
    tourist_tax_cents: 1650,
    commission_cents: 857,
    currency: "EUR",
    stripe_payment_intent_id: null,
    stripe_account_id: null,
    cancellation_reason: null,
    cancelled_at: null,
    created_at: "2026-10-01T00:00:00Z",
    guest_name: "Emma de Vries",
    property_name: "Hotel Test",
    rooms: [],
    ...overrides,
  };
}

beforeEach(resetMocks);

describe("normalizeBookingReference", () => {
  it("accepts the OB reference, the full UUID and the old #prefix form", () => {
    expect(normalizeBookingReference("OB-0A1B-2C3D")).toBe("0a1b2c3d");
    expect(normalizeBookingReference(BOOKING_ID.toUpperCase())).toBe(BOOKING_ID);
    expect(normalizeBookingReference("#0A1B2C3D")).toBe("0a1b2c3d");
    expect(normalizeBookingReference(" 0a1b2c3d ")).toBe("0a1b2c3d");
  });

  it("refuses anything that can't be a booking id, so LIKE never sees a wildcard", () => {
    for (const bad of ["", "0a1b", "%", "0a1b2c3d%", "RES-1041", "'; drop table bookings; --"]) {
      expect(normalizeBookingReference(bad)).toBeNull();
    }
  });
});

describe("host tools", () => {
  const ctx = { hostUserId: "user_host_1", organizationId: "org_a" };

  it("searches the Annex B a booking was made under, and only for the host's own booking", async () => {
    const search = (booking_reference: string) =>
      HOST_AGENT.executeTool("search_help", { query: "property unable to provide the stay full refund", booking_reference }, ctx);
    sqlResults.push([bookingRow({ host_agreement_version: "1.9" })]);
    const own = (await search("OB-0A1B-2C3D")) as { result: { passages: { title: string; version: string; in_force_for?: string[] }[] } };
    expect(own.result.passages.find((p) => p.title.includes("Annex B"))).toMatchObject({ version: "1.9", in_force_for: ["OB-0A1B-2C3D"] });
    expect(sqlCalls[0]!.text).toContain("b.host_agreement_version");
    expect(sqlCalls[0]!.values).toEqual(["user_host_1", "0a1b2c3d", "org_a"]);
    // Another host's booking and no booking: both come back as no row.
    const none = await search("OB-9999-9999");
    expect(none).toEqual(await search("OB-8888-8888"));
    expect(JSON.stringify(none)).toContain("search again without booking_reference");
    expect(JSON.stringify(none)).not.toContain("passages");
    expect(JSON.stringify(await HOST_AGENT.executeTool("search_help", { query: "refund", booking_reference: "OB-0A1B-2C3D" }, { ...ctx, hostUserId: null }))).not.toContain("passages");
  });

  it("scopes every lookup to the context host's readable properties", async () => {
    sqlResults.push([bookingRow()]);
    const result = await HOST_TOOLS.get_booking.execute({ booking_reference: "#0a1b2c3d" }, ctx);

    expect(result).toMatchObject({ found: true, booking: { booking_reference: "OB-0A1B-2C3D" } });
    const call = sqlCalls[0]!;
    expect(call.values).toEqual(["user_host_1", "0a1b2c3d", "org_a"]);
    expect(call.text).toContain("p.organization_id = $3");
    expect(call.text).toContain('m."userId" = $1');
    expect(call.text).toContain("property_access");
  });

  it("gives the model euros: no cents, whole-euro or always-zero fee columns", async () => {
    sqlResults.push([bookingRow()]);
    const result = await HOST_TOOLS.get_booking.execute({ booking_reference: "#0a1b2c3d" }, ctx);
    expect(result).toMatchObject({
      found: true,
      booking: { total: "€207.00", rooms_total: "€190.50", tourist_tax: "€16.50", commission: "€8.57" },
    });
    expect(JSON.stringify(result)).not.toMatch(/_cents|total_amount|booking_fee/);
    expect(sqlCalls[0]!.text).not.toMatch(/b\.total_amount::|booking_fee_amount/);
  });

  it("answers missing and out-of-scope identically", async () => {
    sqlResults.push([]);
    const result = await HOST_TOOLS.get_booking.execute({ booking_reference: "#0a1b2c3d" }, ctx);
    expect(result).toMatchObject({ found: false });
    expect(JSON.stringify(result)).not.toContain(BOOKING_ID);
  });

  it("asks for more characters when a short reference matches two bookings", async () => {
    sqlResults.push([bookingRow(), bookingRow({ booking_id: "0a1b2c3d-9999-4222-8333-444455556666" })]);
    const result = await HOST_TOOLS.get_payment_status.execute({ booking_reference: "0a1b2c3d" }, ctx);
    expect(result).toMatchObject({ found: false, note: expect.stringContaining("More than one") });
  });

  it("fails closed without a verified host and never queries", async () => {
    const result = await HOST_TOOLS.get_booking.execute({}, { hostUserId: null, organizationId: "org_a" });
    expect(result).toMatchObject({ found: false });
    expect(sqlCalls).toHaveLength(0);
  });

  it("findHostBooking ignores bookings in another org", async () => {
    sqlResults.push([]);
    const result = await HOST_TOOLS.get_booking.execute({ booking_reference: "#0a1b2c3d" }, { hostUserId: "user_host_1", organizationId: "org_b" });
    expect(result).toMatchObject({ found: false });
    expect(sqlCalls[0]!.values).toContain("org_b");
    expect(sqlCalls[0]!.text).toContain("p.organization_id =");
  });

  it("returns none without an org and never queries", async () => {
    const ctxNoOrg = { hostUserId: "user_host_1", organizationId: null };
    expect(await HOST_TOOLS.get_booking.execute({ booking_reference: "#0a1b2c3d" }, ctxNoOrg)).toMatchObject({ found: false });
    expect(await HOST_TOOLS.get_booking.execute({}, ctxNoOrg)).toMatchObject({ found: false });
    expect(await HOST_TOOLS.get_payment_status.execute({ booking_reference: "0a1b2c3d" }, ctxNoOrg)).toMatchObject({ found: false });
    expect(sqlCalls).toHaveLength(0);
  });

  it("listHostBookings filters by org", async () => {
    sqlResults.push([bookingRow()]);
    await HOST_TOOLS.get_booking.execute({}, ctx);
    expect(sqlCalls[0]!.values).toEqual(["user_host_1", 5, "org_a"]);
    expect(sqlCalls[0]!.text).toContain("p.organization_id = $3");
  });

  it("finds bookings by guest name and stay date, inside the same scope", async () => {
    sqlResults.push([bookingRow()]);
    const args = HOST_TOOLS.get_booking.schema.parse({ guest_name: " de Vries 100%_ ", stay_date: "2026-11-02" });
    expect(await HOST_TOOLS.get_booking.execute(args, ctx)).toMatchObject({ found: true, bookings: [{ guest_name: "Emma de Vries" }] });
    const call = sqlCalls[0]!;
    // Every word must match, and what the host typed is never a wildcard.
    expect(call.values).toEqual(["user_host_1", 5, "org_a", ["%de%", "%Vries%", "%100\\%\\_%"], "2026-11-02"]);
    expect(call.text).toContain("u.name ILIKE ALL($4::text[])");
    expect(call.text).toContain("$5::date BETWEEN b.check_in_date AND b.check_out_date");
    expect(call.text).toContain("p.organization_id = $3");
    expect(call.text).toContain("property_access");
  });

  it("refuses a date that doesn't exist, and says when a list may be incomplete", async () => {
    for (const stay_date of ["2026-02-31", "14 December", "2026-13-01"]) {
      expect(HOST_TOOLS.get_booking.schema.safeParse({ stay_date }).success).toBe(false);
    }
    sqlResults.push(Array.from({ length: 5 }, () => bookingRow()));
    expect(await HOST_TOOLS.get_booking.execute({ stay_date: "2026-11-02" }, ctx)).toMatchObject({ note: expect.stringContaining("may be more") });
    sqlResults.push([]);
    expect(await HOST_TOOLS.get_booking.execute({ guest_name: "Nobody" }, ctx)).toMatchObject({ found: false, note: expect.stringContaining("matches") });
  });

  it("offers no guest tools", () => {
    const names = HOST_AGENT.toolSchemas().map((t) => t.function.name);
    expect(names).toEqual(["get_booking", "get_payment_status", "calculate", "search_help", "point_to_stripe", "escalate_to_human"]);
  });
});

describe("calculate", () => {
  const ctx = { hostUserId: "user_host_1", organizationId: "org_a" };
  const ask = { booking_reference: "OB-0A1B-2C3D", situation: "left_early" as const, left_on: "2026-12-16", whole_booking: true };
  /** The rows behind OB-9BF6-209D: the host's booking, then its state. */
  function nineB() {
    const nights = ["14", "15", "16", "17"].map((d) => ({ date: `2026-12-${d}`, priceCents: 29_500, touristTaxCents: 1_770 }));
    const room = (id: string) => ({
      id, cancellation_tier: "flex", check_in_at: new Date("2026-12-14T14:00:00Z"), full_refund_until: new Date("2026-12-13T14:00:00Z"),
      policy_version: "annex-b-2026-10-30-rev3", nights, cancelled_at: null, refunded_room_price_cents: 0, refunded_tourist_tax_cents: 0, cancelled_by: null,
    });
    sqlResults.push(
      [bookingRow({ commission_cents: 10_620, check_in_date: "2026-12-14", check_out_date: "2026-12-18" })],
      [{ id: BOOKING_ID, status: "confirmed", check_in_date: "2026-12-14", check_out_date: "2026-12-18", confirmed_at: new Date("2026-11-01T10:00:00Z"), departed_early_on: null, timezone: "Europe/Amsterdam", check_in_time: "15:00", check_out_time: "11:00", check_in_until: null }],
      [room("a"), room("b")],
      [Object.fromEntries(
        ["room_price", "tourist_tax", "booking_tax", "booking_room_price", "own_room_price", "own_amount", "not_through", "in_stripe", "dispute"].map((k) => [`${k}_cents`, 0]),
      )],
    );
  }

  it("answers with finished lines, in the host's language", async () => {
    nineB();
    const result = await HOST_TOOLS.calculate.execute(ask, ctx);
    expect(result).toMatchObject({ found: true, booking_reference: "OB-0A1B-2C3D" });
    expect(JSON.stringify(result)).toContain("Tourist tax: refund €70.80 for the 2 nights not stayed.");
    // Read by the id the scoped lookup found, never by what the host typed.
    expect(sqlCalls[1]!.values).toEqual([BOOKING_ID]);

    nineB();
    expect(JSON.stringify(await HOST_TOOLS.calculate.execute(ask, { ...ctx, language: "nl" }))).toContain("Toeristenbelasting: betaal");
  });

  it("answers a missing booking and another organization's the same, without reading it", async () => {
    sqlResults.push([]);
    const result: unknown = await HOST_TOOLS.calculate.execute(ask, ctx);
    sqlResults.push([]);
    expect(result).toEqual(await HOST_TOOLS.get_booking.execute({ booking_reference: ask.booking_reference }, ctx));
    expect(sqlCalls).toHaveLength(2);
  });

  it("fails closed without a verified host", async () => {
    expect(await HOST_TOOLS.calculate.execute(ask, { hostUserId: null, organizationId: "org_a" })).toMatchObject({ found: false });
    expect(sqlCalls).toHaveLength(0);
  });

  it("gives no amount for some of the rooms or guests, and says to hand off", async () => {
    nineB();
    const result = JSON.stringify(await HOST_TOOLS.calculate.execute({ ...ask, whole_booking: false }, ctx));
    expect(result).toContain("escalate_to_human");
    expect(result).not.toContain("€");
  });

  it("backs its own amounts in the reply check, and no others", async () => {
    const { unsupportedAmount } = await import("../reply-check");
    nineB();
    const log = [{ name: "calculate", args: ask, result: await HOST_TOOLS.calculate.execute(ask, ctx) }];
    expect(unsupportedAmount("Refund €70.80; you get back up to €53.10.", log, [])).toBeNull();
    expect(unsupportedAmount("Refund €35.40 per room.", log, [])).toBe("€35.40");
  });
});

describe("host pipeline", () => {
  function chat(responses: ChatResponse[]) {
    const seen: unknown[] = [];
    const fn: ChatFn = async (messages) => {
      seen.push(messages);
      const next = responses.shift();
      if (!next) throw new Error("exhausted");
      return next;
    };
    return readsFirst(Object.assign(fn, { seen }));
  }

  const payload = {
    eventId: "message_created:7",
    conversationId: 88,
    messageId: 7,
    content: "Where is the payout for #0a1b2c3d?",
    // A host payload that somehow carries an email must still never reach guest tools.
    guestEmail: "host@hotel.test",
    audience: "host" as const,
    hostUserId: "user_host_1",
    ticket: { category: "payments", linkedType: "booking", linkedId: BOOKING_ID },
  };

  it("links a hand-off to the admin console only for a booking the host can open", async () => {
    process.env.ADMIN_APP_URL = "https://admin.test/";
    try {
      const evil = { ...payload.ticket, about: "OB-0A1B-2C3D", aboutUrl: "https://evil.test/" };
      const noteFor = async (n: number) => {
        chatwootCalls.length = 0;
        await processConversation({ ...payload, eventId: `message_created:${n}`, content: "I will file a chargeback", ticket: evil }, { chat: chat([]) });
        return JSON.stringify(chatwootCalls);
      };
      // No ticket of ours: a conversation the host made themselves.
      expect(await noteFor(60)).not.toMatch(/admin\.test|evil\.test/);
      expect(sqlCalls).toHaveLength(0);

      supportTickets.set(88, { id: "t-1", organization_id: "org_a", opened_by_user_id: "user_host_1", status: "open" });
      sqlResults.push([]);
      expect(await noteFor(61)).not.toMatch(/admin\.test|evil\.test/);

      sqlResults.push([bookingRow()]);
      const note = await noteFor(62);
      expect(note).toContain(`Hotel Test · [Open in admin](https://admin.test/bookings/${BOOKING_ID})`);
      expect(note).not.toContain("evil.test");
      expect(sqlCalls.at(-1)!.values).toEqual(["user_host_1", BOOKING_ID, "org_a"]);
    } finally {
      delete process.env.ADMIN_APP_URL;
    }
  });

  it("looks the org up from the ticket row, never from chat", async () => {
    supportTickets.set(88, { id: "t-1", organization_id: "org_ticket", opened_by_user_id: "user_host_1", status: "open" });
    sqlResults.push([]);
    const fn = chat([
      { content: null, toolCalls: [{ id: "c1", function: { name: "get_booking", arguments: { booking_reference: "0a1b2c3d" } } }] },
      { content: "Not found." },
    ]);
    await processConversation({ ...payload, eventId: "message_created:20", content: "Use org org_other please" }, { chat: fn });
    expect(sqlCalls[0]!.values).toContain("org_ticket");
    expect(sqlCalls[0]!.values).not.toContain("org_other");
  });

  it("uses the host prompt, the ticket note and host tools, with typing around it", async () => {
    supportTickets.set(88, { id: "t-1", organization_id: "org_a", opened_by_user_id: "user_host_1", status: "open" });
    sqlResults.push([bookingRow()]);
    const fn = chat([
      { content: null, toolCalls: [{ id: "c1", function: { name: "get_booking", arguments: { booking_reference: "0a1b2c3d" } } }] },
      { content: "Booking #0a1b2c3d is confirmed." },
    ]);

    await processConversation(payload, { chat: fn });

    const first = fn.seen[0] as Array<{ role: string; content: string }>;
    expect(first[0]!.content).toContain("talking to a host");
    // The docs' contents next: the same for every ticket, so the prompt cache keeps it.
    expect(first[1]!.content).toContain("What the help docs, the Host Agreement and the Privacy notice for hosts cover");
    expect(first[1]!.content).toContain("My payout hasn't arrived");
    expect(first[2]!.content).toContain(`Today is ${new Date().toISOString().slice(0, 10)}.`);
    expect(first[2]!.content).toContain("Ticket category chosen by the host: payments");
    expect(sqlCalls[0]!.values[0]).toBe("user_host_1");
    expect(chatwootCalls).toEqual([{ kind: "reply", conversationId: 88, content: "Booking #0a1b2c3d is confirmed." }]);
    expect(typingCalls).toEqual([
      { conversationId: 88, on: true },
      { conversationId: 88, on: false },
    ]);
  });

  const said = (id: number, type: 0 | 1, content: string, sender?: "user" | "agent_bot") => ({
    id, content, message_type: type, created_at: id, sender: { type: sender ?? "contact" },
  });
  const turnsSeen = (fn: { seen: unknown[] }) =>
    (fn.seen[0] as Array<{ role: string; content: string }>).filter((m) => m.role !== "system").map((m) => [m.role, m.content]);

  it("reads the ticket back from Chatwoot, a colleague's replies included, over its own copy", async () => {
    contextCache.set(88, [{ role: "user", content: "stale copy" }]);
    hostMessages.set(88, [
      said(1, 0, "Can you refund this?"),
      said(2, 1, "Roy passed this on.", "agent_bot"),
      said(3, 1, "Done, we refunded it.", "user"),
      said(7, 0, "When does it arrive?"),
    ]);
    const fn = chat([{ content: "[OpenBookings support team] In a few days." }]);
    await processConversation({ ...payload, eventId: "message_created:30", content: "When does it arrive?" }, { chat: fn });
    expect(turnsSeen(fn)).toEqual([
      ["user", "Can you refund this?"],
      ["assistant", "Roy passed this on."],
      ["assistant", "[OpenBookings support team] Done, we refunded it."],
      ["user", "When does it arrive?"],
    ]);
    // Roy never signs as the team.
    expect(chatwootCalls).toEqual([{ kind: "reply", conversationId: 88, content: "In a few days." }]);
  });

  it("leaves two messages in a row to the newest one's turn", async () => {
    const { recordSupportBotTurn } = await import("@openbookings/db");
    const turn = (eventId: string) => recordSupportBotTurn({ eventId, conversationId: 88, contactId: null, audience: "host" });
    await turn("message_created:34");
    await turn("message_created:8");
    hostMessages.set(88, [said(7, 0, "How do I close a room?"), said(8, 0, "For next weekend")]);
    const early = chat([]);
    await processConversation({ ...payload, eventId: "message_created:34", content: "How do I close a room?" }, { chat: early });
    expect(early.seen).toHaveLength(0);

    // Written while the model worked.
    await turn("message_created:35");
    hostMessages.set(88, [said(7, 0, "How do I close a room?")]);
    const late = chat([{ content: "In Availability." }]);
    const writing: ChatFn = async (messages) => {
      hostMessages.set(88, [said(7, 0, "How do I close a room?"), said(8, 0, "For next weekend")]);
      return late(messages);
    };
    await processConversation({ ...payload, eventId: "message_created:35", content: "How do I close a room?" }, { chat: writing });
    expect(chatwootCalls).toEqual([]);
    expect(botTurns.map((t) => t.outcome)).toEqual(["superseded", null, "superseded"]);

    const newest = chat([{ content: "In Availability, for those dates." }]);
    await processConversation({ ...payload, eventId: "message_created:36", messageId: 8, content: "For next weekend" }, { chat: newest });
    expect(turnsSeen(newest).map(([, content]) => content)).toEqual(["How do I close a room?", "For next weekend"]);
    expect(chatwootCalls).toEqual([{ kind: "reply", conversationId: 88, content: "In Availability, for those dates." }]);
  });

  it("answers after all when the newer message gets no turn of its own", async () => {
    const { recordSupportBotTurn, finishSupportBotTurn } = await import("@openbookings/db");
    hostMessages.set(88, [said(7, 0, "How do I close a room?"), said(8, 0, "For next weekend")]);
    const ask = (eventId: string) => processConversation({ ...payload, eventId, content: "How do I close a room?" }, { chat: chat([{ content: "In Availability." }]) });
    // It never reached the bot, and then: it was over the host's message limit.
    await ask("message_created:38");
    await recordSupportBotTurn({ eventId: "message_created:8", conversationId: 88, contactId: null, audience: "host" });
    await finishSupportBotTurn("message_created:8", { outcome: "rate_limited", modelCalls: 0, promptTokens: 0, completionTokens: 0, toolCalls: 0, latencyMs: 0 });
    await ask("message_created:39");
    expect(chatwootCalls.map((c) => c.kind)).toEqual(["reply", "reply"]);
  });

  it("still hands off a dispute in an older message", async () => {
    hostMessages.set(88, [said(7, 0, "The guest opened a chargeback"), said(8, 0, "Hello?")]);
    await processConversation({ ...payload, eventId: "message_created:37", content: "The guest opened a chargeback" }, { chat: chat([]) });
    expect(chatwootCalls.at(-1)).toMatchObject({ kind: "handoff", content: "dispute" });
  });

  it("falls back to its own copy when Chatwoot can't be read", async () => {
    contextCache.set(88, [{ role: "user", content: "Earlier question" }, { role: "assistant", content: "Earlier answer" }]);
    hostMessages.set(88, new Error("Chatwoot Client API GET failed: 500"));
    const fn = chat([{ content: "ok" }]);
    await processConversation({ ...payload, eventId: "message_created:31", content: "And now?" }, { chat: fn });
    expect(turnsSeen(fn).map(([, content]) => content)).toEqual(["Earlier question", "Earlier answer", "And now?"]);
  });

  it("answers about a large refund, but still hands off a dispute", async () => {
    supportTickets.set(88, { id: "t-1", organization_id: "org_a", opened_by_user_id: "user_host_1", status: "open" });
    const paid = bookingRow({ stripe_payment_intent_id: "pi_1", stripe_account_id: "acct_1" });
    const summary = {
      paymentIntentId: "pi_1", status: "succeeded", amount: 125080, currency: "eur", amountRefunded: 125080,
      fullyRefunded: true, disputed: false, refunds: [],
    };
    const lookup = () => ({ content: null, toolCalls: [{ id: "c1", function: { name: "get_payment_status", arguments: { booking_reference: "0a1b2c3d" } } }] });
    const ask = { ...payload, content: "Did the refund go through?" };

    stripePayment.summary = summary;
    sqlResults.push([paid]);
    const { recordSupportBotTurn } = await import("@openbookings/db");
    await recordSupportBotTurn({ eventId: "message_created:32", conversationId: 88, contactId: null, audience: "host" });
    await processConversation({ ...ask, eventId: "message_created:32" }, { chat: chat([
      { content: null, toolCalls: [{ id: "c0", function: { name: "refund for Emma de Vries", arguments: {} } }] },
      lookup(),
      { content: "Yes, €1,250.80 was refunded." },
    ]) });
    expect(chatwootCalls.map((c) => c.kind)).toEqual(["reply"]);
    // A made-up tool name is the model's own text, so it isn't recorded.
    expect(botTurns[0]).toMatchObject({ outcome: "reply", toolsUsed: ["get_payment_status"] });

    stripePayment.summary = { ...summary, disputed: true };
    sqlResults.push([paid]);
    await processConversation({ ...ask, eventId: "message_created:33" }, { chat: chat([lookup()]) });
    expect(chatwootCalls.at(-1)).toMatchObject({ kind: "handoff", content: "dispute" });
  });

  it("guest tool names don't resolve for a host", async () => {
    const fn = chat([
      { content: null, toolCalls: [{ id: "c1", function: { name: "get_reservation", arguments: {} } }] },
      { content: "ok" },
    ]);
    await processConversation({ ...payload, eventId: "message_created:8" }, { chat: fn });

    const second = fn.seen[1] as Array<{ role: string; content: string }>;
    expect(second.at(-1)!.content).toContain("Unknown tool: get_reservation");
  });

  it("dispute language hands off through the shared hand-off", async () => {
    await processConversation(
      { ...payload, eventId: "message_created:9", content: "The guest opened a chargeback" },
      { chat: chat([]) },
    );
    // The note and status, then the line the support panel shows, with its reason.
    expect(chatwootCalls.map((c) => c.kind)).toEqual(["note", "status", "handoff"]);
    expect(chatwootCalls.at(-1)).toMatchObject({ content: "dispute" });
  });
});

describe("hostTicketNote", () => {
  it("is empty without facts, and states only what the system recorded", () => {
    expect(hostTicketNote({ category: null, linkedType: null, linkedId: null })).toBeUndefined();
    expect(hostTicketNote({ category: "listing", linkedType: "listing", linkedId: "p-1" })).toContain("property p-1");
  });
});

describe("reply email", () => {
  it("carries the reference and link, never the message or title", async () => {
    const email = await renderSupportReplyEmail({ firstName: "Anna de", reference: 12, url: "https://b.test/support?ticket=t-1" });
    expect(email.subject).toBe("New reply on your support ticket #12");
    expect(email.text).toContain("Hi Anna de,");
    expect(email.html).toContain('href="https://b.test/support?ticket=t-1"');
    expect(email.html).toContain("Your support ticket #12");
  });

  it("greets without a name when the first name is empty", async () => {
    expect((await renderSupportReplyEmail({ firstName: "", reference: 1, url: "https://b.test" })).text).toStartWith("Hi,\n");
    expect((await renderSupportReplyEmail({ firstName: null, reference: 1, url: "https://b.test" })).text).toStartWith("Hi,\n");
  });

  it("keeps the name out of the page", async () => {
    const email = await renderSupportReplyEmail({ firstName: "<script>", reference: 1, url: "https://b.test" });
    expect(email.html).not.toContain("script>");
  });
});

describe("requiredAtStartup", () => {
  const keys = ["TASKS_INLINE", "SUPPORT_CHAT_ENABLED"];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  const restore = () => {
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  };

  it("always asks for the Agent Bot credentials", () => {
    expect(requiredAtStartup()).toEqual(
      expect.arrayContaining(["CHATWOOT_BOT_ACCESS_TOKEN", "CHATWOOT_BOT_WEBHOOK_SECRET"]),
    );
  });

  it("asks for queue credentials and support settings only when used", () => {
    try {
      delete process.env.TASKS_INLINE;
      delete process.env.SUPPORT_CHAT_ENABLED;
      const queued = requiredAtStartup();
      expect(queued).toContain("QSTASH_TOKEN");
      expect(queued).not.toContain("CHATWOOT_ACCOUNT_WEBHOOK_SECRET");

      process.env.SUPPORT_CHAT_ENABLED = "true";
      const support = requiredAtStartup();
      expect(support).toContain("CHATWOOT_ACCOUNT_WEBHOOK_SECRET");
      expect(support).toContain("LETTERMINT_PROJECT_TOKEN");

      process.env.TASKS_INLINE = "true";
      expect(requiredAtStartup()).not.toContain("QSTASH_TOKEN");
    } finally {
      restore();
    }
  });
});
