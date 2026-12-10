import { describe, expect, test } from "bun:test";
import { ASSISTANT_CARD_COPY, cardAttributes, cardText } from "@openbookings/support/assistant-card";
import { presence, SILENT_ASSISTANT_MS } from "./activity";
import { attachmentProblem } from "./attachments";
import { AI_COPY, lastMessagePrefix } from "./copy";
import { assigneeName, lastAssistantMessage, mapChatwootMessage, mergeMessages, timeline, type ChatMessage } from "./chat";
import { parseInline, parseMarkdown, resolveHref } from "./markdown";
import { isUuid, shortBookingRef, ticketRef } from "./references";
import { parseTicketTab, statusLabel, tabStatuses } from "./status";
import { structuredOpener, ticketTitle } from "./title";
import { availability, responseLine, waitEstimate, type InboxHours } from "./working-hours";

const BOOKING = "0a1b2c3d-1111-4222-8333-444455556666";

describe("references", () => {
  test("booking ref is the OB reference", () => {
    expect(shortBookingRef(BOOKING)).toBe("OB-0A1B-2C3D");
    expect(ticketRef(1234)).toBe("#1234");
    expect(isUuid(BOOKING)).toBe(true);
    expect(isUuid("RES-1041")).toBe(false);
  });
});

describe("ticketTitle", () => {
  test("category and linked item first", () => {
    expect(ticketTitle({ category: "payments", linkedLabel: "Booking #0a1b2c3d", message: "hi" })).toBe(
      "Payments & payouts · Booking #0a1b2c3d",
    );
  });

  test("then the first non-empty line of the message, up to 60 characters", () => {
    expect(ticketTitle({ category: "other", message: "\n  Calendar is empty  \nmore" })).toBe("Calendar is empty");
    const long = "The rates I set for the Garden Suite last week do not show up for guests at all";
    const title = ticketTitle({ category: "other", message: long });
    expect(title.length).toBeLessThanOrEqual(60);
    expect(title.endsWith("…")).toBe(true);
  });

  test("then the category alone; never Untitled", () => {
    expect(ticketTitle({ category: "account", message: "   " })).toBe("Account & access");
    expect(ticketTitle({ category: "gone" })).toBe("Support request");
  });

  test("structured opener for an empty message", () => {
    expect(structuredOpener({ category: "payments", linkedLabel: "Booking #0a1b2c3d" })).toBe(
      "Category: Payments & payouts · Booking #0a1b2c3d",
    );
  });
});

describe("AI labelling", () => {
  test("the ticket list names who wrote the last message, the AI by its one name", () => {
    expect(lastMessagePrefix("agent_bot")).toBe(`${AI_COPY.name} (AI)`);
    expect(lastMessagePrefix("contact")).toBe("You");
    expect(lastMessagePrefix("user")).toBe(AI_COPY.teamLabel);
    expect(lastMessagePrefix(null)).toBeNull();
  });

  test("every assistant-facing label uses the same name", () => {
    expect(statusLabel("pending")).toContain(AI_COPY.name);
    expect(AI_COPY.composerAssistant).toContain(AI_COPY.name);
    expect(AI_COPY.intakeTitle).toContain(AI_COPY.name);
  });

  test("Roy is never named without saying he is an AI", () => {
    expect(AI_COPY.label).toBe("Roy · AI assistant");
    expect(AI_COPY.composerAssistant).toContain(AI_COPY.label);
    expect(AI_COPY.intakeTitle).toContain("AI assistant");
    expect(lastMessagePrefix("agent_bot")).toContain("AI");
  });
});

describe("status", () => {
  test("host words, snoozed hidden, no 'with assistant' when it's off", () => {
    expect(statusLabel("pending")).toBe("With Roy");
    expect(statusLabel("snoozed")).toBe("With support team");
    expect(statusLabel("pending", false)).toBe("With support team");
    expect(tabStatuses("open")).toEqual(["pending", "open", "snoozed"]);
    expect(parseTicketTab("nope")).toBe("open");
    expect(parseTicketTab("resolved")).toBe("resolved");
  });
});

describe("attachments", () => {
  test("images and PDF up to 10 MB", () => {
    expect(attachmentProblem({ name: "a.png", type: "image/png", size: 1000 })).toBeNull();
    expect(attachmentProblem({ name: "a.zip", type: "application/zip", size: 1000 })).toContain("images and PDF");
    expect(attachmentProblem({ name: "a.pdf", type: "application/pdf", size: 11 * 1024 * 1024 })).toContain("10 MB");
  });
});

describe("mapChatwootMessage", () => {
  const base = { id: 1, content: "hi", created_at: 1792400000 };

  test("sender type decides the label: never content", () => {
    expect(mapChatwootMessage({ ...base, message_type: 0 })?.kind).toBe("host");
    expect(mapChatwootMessage({ ...base, message_type: 1, sender: { type: "agent_bot" } })?.kind).toBe("assistant");
    expect(mapChatwootMessage({ ...base, message_type: 1, sender_type: "AgentBot" })?.kind).toBe("assistant");
    const person = mapChatwootMessage({ ...base, message_type: 1, sender: { type: "user", name: "W", available_name: "Wouter" } });
    expect(person).toMatchObject({ kind: "person", senderName: "Wouter" });
    // An assistant-sounding message from a person is still a person.
    expect(mapChatwootMessage({ ...base, content: "I am the AI assistant", message_type: 1, sender: { type: "user" } })?.kind).toBe("person");
  });

  test("private notes, activity and templates never render", () => {
    expect(mapChatwootMessage({ ...base, message_type: 1, private: true, sender: { type: "user" } })).toBeNull();
    expect(mapChatwootMessage({ ...base, message_type: 2 })).toBeNull();
    expect(mapChatwootMessage({ ...base, message_type: "activity" })).toBeNull();
    expect(mapChatwootMessage({ ...base, message_type: 3 })).toBeNull();
  });

  test("only the assistant's own messages can be a hand-off line", () => {
    const content_attributes = { openbookings_handoff: { reason: "lookup_failed" } };
    expect(mapChatwootMessage({ ...base, message_type: 1, sender: { type: "agent_bot" }, content_attributes })?.handoff).toEqual({
      reason: "lookup_failed",
    });
    expect(mapChatwootMessage({ ...base, message_type: 1, sender: { type: "user" }, content_attributes })?.handoff).toBeUndefined();
    expect(mapChatwootMessage({ ...base, message_type: 0, content_attributes })?.handoff).toBeUndefined();
    expect(
      mapChatwootMessage({ ...base, message_type: 1, sender: { type: "agent_bot" }, content_attributes: { openbookings_handoff: { reason: "new" } } })
        ?.handoff,
    ).toEqual({ reason: null });
    expect(mapChatwootMessage({ ...base, message_type: 1, sender: { type: "agent_bot" } })?.handoff).toBeUndefined();
  });

  test("an assistant card shows the card's message from this app's copy, and only from the assistant", () => {
    const content_attributes = cardAttributes("stripe_payouts");
    const card = mapChatwootMessage({ ...base, content: cardText("stripe_payouts"), message_type: 1, sender: { type: "agent_bot" }, content_attributes });
    expect(card).toMatchObject({ kind: "assistant", card: "stripe_payouts", content: ASSISTANT_CARD_COPY.stripe_payouts.message });
    // A person can't send a card, and a card this app doesn't know shows as plain text.
    expect(mapChatwootMessage({ ...base, message_type: 1, sender: { type: "user" }, content_attributes })?.card).toBeUndefined();
    const unknown = mapChatwootMessage({
      ...base,
      message_type: 1,
      sender: { type: "agent_bot" },
      content_attributes: { openbookings_card: { card: "newer_card" } },
    });
    expect(unknown).toMatchObject({ content: "hi" });
    expect(unknown?.card).toBeUndefined();
  });

  test("timestamps in seconds or ISO, attachments limited to http(s)", () => {
    const m = mapChatwootMessage({
      ...base,
      message_type: 0,
      created_at: "2026-10-19T09:00:00Z",
      attachments: [
        { id: 1, file_type: "image", data_url: "https://chat.test/rails/active_storage/blobs/redirect/x/pixel.png" },
        { id: 2, file_type: "file", data_url: ["java", "script:alert(1)"].join("") },
      ],
    });
    expect(m?.createdAt).toBe(Date.parse("2026-10-19T09:00:00Z"));
    expect(m?.attachments).toHaveLength(1);
    expect(m?.attachments[0]).toMatchObject({ kind: "image", name: "pixel.png" });
    expect(mapChatwootMessage({ ...base, message_type: 0 })?.createdAt).toBe(1792400000 * 1000);
  });
});

function msg(overrides: Partial<ChatMessage>): ChatMessage {
  return {
    key: "cw:1",
    chatwootId: 1,
    kind: "host",
    content: "hi",
    createdAt: 1000,
    senderName: null,
    attachments: [],
    state: "sent",
    ...overrides,
  };
}

describe("mergeMessages", () => {
  test("dedupes by id and replaces the optimistic copy with the stored one", () => {
    const optimistic = msg({ key: "tmp:a", chatwootId: null, state: "sending", content: "hello", createdAt: 5000 });
    const stored = msg({ key: "cw:7", chatwootId: 7, content: "hello", createdAt: 5100 });
    const merged = mergeMessages([msg({}), optimistic], [stored, stored]);
    expect(merged.map((m) => m.key)).toEqual(["cw:1", "cw:7"]);
  });

  test("keeps a failed message and orders by time", () => {
    const failed = msg({ key: "tmp:b", chatwootId: null, state: "failed", content: "x", createdAt: 9000 });
    const merged = mergeMessages([failed], [msg({ key: "cw:2", chatwootId: 2, kind: "assistant", createdAt: 2000 })]);
    expect(merged.map((m) => m.key)).toEqual(["cw:2", "tmp:b"]);
  });
});

describe("timeline", () => {
  test("groups by sender within 5 minutes and places hand-off and resolve lines", () => {
    const items = timeline(
      [
        msg({ key: "cw:1", createdAt: 0 }),
        msg({ key: "cw:2", createdAt: 60_000 }),
        msg({ key: "cw:3", kind: "assistant", createdAt: 120_000 }),
        msg({ key: "cw:4", kind: "person", senderName: "Wouter", createdAt: 400_000 }),
        msg({ key: "cw:5", createdAt: 1_000_000 }),
      ],
      { handedOffAt: 300_000, resolvedAt: 900_000, status: "resolved" },
    );
    expect(items.map((i) => (i.type === "group" ? `${i.kind}:${i.messages.length}` : i.key))).toEqual([
      "host:2",
      "assistant:1",
      "handoff",
      "person:1",
      "resolved",
      "host:1",
    ]);
  });

  test("every hand-off message is a line with its reason; the ticket time only fills in for one without a message", () => {
    const items = timeline(
      [
        msg({ key: "cw:1", createdAt: 0 }),
        msg({ key: "cw:2", kind: "person", senderName: "Wouter", createdAt: 200_000 }),
        msg({ key: "cw:3", createdAt: 2_000_000 }),
        msg({ key: "cw:4", kind: "assistant", createdAt: 2_100_000 }),
        msg({ key: "cw:5", createdAt: 2_200_000 }),
        // A second hand-off, posted as a marked message.
        msg({ key: "cw:6", kind: "assistant", createdAt: 2_300_000, handoff: { reason: "lookup_failed" } }),
      ],
      // Only the first hand-off (an older ticket, no message) is on the ticket.
      { handedOffAt: 100_000, resolvedAt: null, status: "open" },
    );
    expect(items.map((i) => (i.type === "group" ? `${i.kind}:${i.messages.length}` : i.key))).toEqual([
      "host:1",
      "handoff",
      "person:1",
      "host:1",
      "assistant:1",
      "host:1",
      "handoff:cw:6",
    ]);
    const last = items.at(-1)!;
    expect(last).toMatchObject({ type: "activity", text: "Roy passed this on", detail: expect.stringContaining("lookups") });
  });

  test("the ticket's hand-off time and the message right after it are one line", () => {
    const items = timeline(
      [msg({ key: "cw:1", createdAt: 0 }), msg({ key: "cw:2", kind: "assistant", createdAt: 5_000, handoff: { reason: "asked_for_person" } })],
      { handedOffAt: 4_000, resolvedAt: null, status: "open" },
    );
    expect(items.filter((i) => i.type === "activity").map((i) => i.key)).toEqual(["handoff:cw:2"]);
  });

  test("a hand-off with an unknown reason still draws the line, without a reason", () => {
    const items = timeline([msg({ kind: "assistant", handoff: { reason: null } })], { handedOffAt: null, resolvedAt: null, status: "open" });
    expect(items).toEqual([{ type: "activity", key: "handoff:cw:1", text: "Roy passed this on", at: 1000 }]);
  });

  test("the resolve line only shows while resolved", () => {
    const items = timeline([msg({})], { handedOffAt: null, resolvedAt: 50, status: "open" });
    expect(items.some((i) => i.type === "activity")).toBe(false);
  });
});

describe("lastAssistantMessage", () => {
  test("a hand-off line is not an answer to check", () => {
    expect(lastAssistantMessage([msg({ kind: "assistant" })])?.key).toBe("cw:1");
    expect(lastAssistantMessage([msg({ kind: "assistant", handoff: { reason: "dispute" } })])).toBeNull();
  });

  test("a card is, so the panel draws its buttons under it", () => {
    expect(lastAssistantMessage([msg({ kind: "assistant", card: "stripe_payouts" })])?.card).toBe("stripe_payouts");
  });
});

describe("assigneeName", () => {
  test("the person a conversation is assigned to, by the name they show customers", () => {
    expect(assigneeName({ assignee_type: "User", assignee: { name: "Wouter van der Wal", available_name: "Wouter" } })).toBe("Wouter");
    expect(assigneeName({ assignee: { name: "Wouter van der Wal" } })).toBe("Wouter van der Wal");
  });

  test("nobody, a bot or junk is no one", () => {
    expect(assigneeName({ assignee_type: "AgentBot", assignee: { name: "OpenBookings assistant" } })).toBeNull();
    expect(assigneeName({ assignee: null })).toBeNull();
    expect(assigneeName({ assignee: { name: "  " } })).toBeNull();
    expect(assigneeName(null)).toBeNull();
    expect(assigneeName("nope")).toBeNull();
  });
});

describe("presence", () => {
  const host = msg({ kind: "host" });
  const base = {
    assistantEnabled: true,
    status: "pending" as const,
    messages: [host],
    botTyping: false,
    personTyping: null,
    assignee: null,
    handedOff: false,
    lastHostAt: 0,
    waitEstimate: "within a few hours",
    now: 1000,
  };

  test("Roy looks, then writes, then offers a person after 30 s", () => {
    expect(presence(base)).toEqual({ who: "roy", mood: "search", status: "Looking into it…", offerPerson: false });
    expect(presence({ ...base, botTyping: true })).toMatchObject({ who: "roy", mood: "write", status: "Writing a reply…" });
    expect(presence({ ...base, now: SILENT_ASSISTANT_MS })).toMatchObject({
      mood: "stall",
      status: "Still working on it…",
      offerPerson: true,
    });
  });

  test("a hand-off line is not something the team waits on or Roy answered", () => {
    const line = msg({ key: "cw:2", kind: "assistant", handoff: { reason: "lookup_failed" } });
    // The team has it: the host's message is still what is waiting.
    expect(presence({ ...base, status: "open", handedOff: true, messages: [host, line] })).toMatchObject({
      who: "team",
      status: "Replies within a few hours",
    });
  });

  test("Roy only starts looking once Chatwoot has stored the host's message", () => {
    const sending = msg({ key: "tmp:a", chatwootId: null, state: "sending" });
    const failed = msg({ key: "tmp:a", chatwootId: null, state: "failed" });
    const waiting = { who: "roy", mood: "rest", status: "Waiting for your message", offerPerson: false } as const;
    expect(presence({ ...base, messages: [sending] })).toEqual(waiting);
    expect(presence({ ...base, messages: [failed] })).toEqual(waiting);
    // A follow-up puts him back to waiting until it is stored too.
    expect(presence({ ...base, messages: [host, sending] })).toEqual(waiting);
  });

  test("answered until the host writes again", () => {
    const answered = [host, msg({ key: "cw:2", chatwootId: 2, kind: "assistant" })];
    expect(presence({ ...base, messages: answered })).toMatchObject({ who: "roy", mood: "answer", status: "Answered" });
  });

  test("people take over the presence, by name when known", () => {
    expect(presence({ ...base, personTyping: "Maaike" })).toEqual({ who: "team", name: "Maaike", status: "Typing…" });
    expect(presence({ ...base, status: "open" })).toEqual({
      who: "team",
      name: null,
      status: "Replies within a few hours",
    });
    const replied = [host, msg({ key: "cw:3", chatwootId: 3, kind: "person", senderName: "Maaike" })];
    expect(presence({ ...base, status: "open", messages: replied })).toEqual({
      who: "team",
      name: "Maaike",
      status: "Business support team",
    });
    expect(presence({ ...base, assistantEnabled: false })?.who).toBe("team");
    // Nobody named yet and nothing waiting: the top line is the team, so the status says what they do.
    const answeredByRoy = [host, msg({ key: "cw:5", chatwootId: 5, kind: "assistant" })];
    expect(presence({ ...base, status: "open", messages: answeredByRoy })).toMatchObject({ name: null, status: "Looking after your ticket" });
    // Assigned in Chatwoot before anyone replied: the assignee, not "Support team".
    expect(presence({ ...base, status: "open", assignee: "Wouter" })).toMatchObject({ who: "team", name: "Wouter" });
    // The current assignee wins over whoever replied before.
    expect(presence({ ...base, status: "open", messages: replied, assignee: "Wouter" })).toMatchObject({ name: "Wouter" });
    // A message still sending never makes anyone look busy.
    const sending = msg({ key: "tmp:b", chatwootId: null, state: "sending" });
    expect(presence({ ...base, status: "open", messages: [sending] })).toMatchObject({ status: "Looking after your ticket" });
  });

  test("resolved: whoever had it last, at rest", () => {
    expect(presence({ ...base, status: "resolved" })).toEqual({ who: "roy", mood: "rest", status: "Ticket resolved", offerPerson: false });
    expect(presence({ ...base, status: "resolved", handedOff: true })).toMatchObject({ who: "team", status: "Ticket resolved" });
  });
});

describe("markdown", () => {
  test("bold, code, links and lists as tokens", () => {
    const blocks = parseMarkdown("Hi **there** `code`\n\n- one\n- [two](https://x.test)\n1. a\n2. b");
    expect(blocks.map((b) => b.type)).toEqual(["paragraph", "list", "list"]);
    expect(blocks[1]).toMatchObject({ ordered: false, items: [[{ type: "text" }], [{ type: "link", internal: false }]] });
    expect(blocks[2]).toMatchObject({ ordered: true });
    expect(parseInline("**b**")[0]).toMatchObject({ type: "bold" });
  });

  test("unsafe links stay text; app links are internal", () => {
    const unsafe = parseInline("[x](javascript:alert(1))");
    expect(unsafe.every((t) => t.type === "text")).toBe(true);
    expect(unsafe.map((t) => (t.type === "text" ? t.text : "")).join("")).toBe("[x](javascript:alert(1))");
    expect(resolveHref("//evil.test")).toBeNull();
    expect(resolveHref("/support")).toEqual({ href: "/support", internal: true });
    expect(resolveHref("https://business.openbookings.co/dashboard?x=1", "https://business.openbookings.co")).toEqual({
      href: "/dashboard?x=1",
      internal: true,
    });
    const bare = parseInline("See https://docs.test/a. Thanks");
    expect(bare[1]).toMatchObject({ type: "link", href: "https://docs.test/a" });
  });

  test("assistant replies only link to our own sites; other URLs stay text", () => {
    const trusted = ["https://docs.openbookings.co", "https://openbookings.co"];
    const app = "https://business.openbookings.co";
    // A link that would carry booking data off in its URL is not clickable.
    const exfil = parseInline("[Open](https://evil.test/?ref=OB-1234&total=207)", app, trusted);
    expect(exfil.every((t) => t.type === "text")).toBe(true);
    expect(parseInline("See https://evil.test/x for more", app, trusted).some((t) => t.type === "link")).toBe(false);
    // Our sites still link.
    expect(parseInline("[Payouts](https://docs.openbookings.co/business/payouts)", app, trusted)[0]).toMatchObject({
      type: "link",
      internal: false,
    });
    expect(resolveHref("https://business.openbookings.co/legal/host-agreement", app, trusted)).toEqual({
      href: "/legal/host-agreement",
      internal: true,
    });
    // A look-alike host is not ours.
    expect(resolveHref("https://docs.openbookings.co.evil.test/a", app, trusted)).toBeNull();
    // Without a list (people's messages), any http(s) link works as before.
    expect(resolveHref("https://stripe.com/docs", app)).toMatchObject({ internal: false });
  });

  test("html is just text", () => {
    expect(parseInline("<img src=x onerror=alert(1)>")).toEqual([{ type: "text", text: "<img src=x onerror=alert(1)>" }]);
  });
});

describe("working hours", () => {
  // Mon–Fri 09:00–17:00 Amsterdam.
  const hours: InboxHours = {
    timezone: "Europe/Amsterdam",
    workingHours: [0, 1, 2, 3, 4, 5, 6].map((day) => ({
      day_of_week: day,
      closed_all_day: day === 0 || day === 6,
      open_all_day: false,
      open_hour: day === 0 || day === 6 ? null : 9,
      open_minutes: 0,
      close_hour: day === 0 || day === 6 ? null : 17,
      close_minutes: 0,
    })),
  };

  test("open during the day, until closing", () => {
    // Monday 19 Oct 2026, 10:00 CEST = 08:00Z.
    const state = availability(hours, new Date("2026-10-19T08:00:00Z"));
    expect(state.kind).toBe("open");
    expect(responseLine(hours, new Date("2026-10-19T08:00:00Z"), "Europe/Amsterdam")).toBe(
      "The support team is in until 17:00.",
    );
  });

  test("names the next opening in the viewer's timezone", () => {
    // Friday 23 Oct 2026, 18:00 CEST → Monday 09:00.
    const friday = new Date("2026-10-23T16:00:00Z");
    expect(responseLine(hours, friday, "Europe/Amsterdam")).toBe("A person replies from Monday 09:00.");
    // Same moment for a host in London: Monday 08:00 their time.
    expect(responseLine(hours, friday, "Europe/London")).toBe("A person replies from Monday 08:00.");
    // Early Monday morning → today.
    expect(responseLine(hours, new Date("2026-10-19T05:00:00Z"), "Europe/Amsterdam")).toBe("A person replies from 09:00.");
    expect(waitEstimate(hours, friday, "Europe/Amsterdam")).toBe("from Monday 09:00");
  });

  test("survives the DST change (Sunday 25 Oct 2026)", () => {
    // Saturday 24 Oct, 12:00 CEST → Monday 09:00 CET = 08:00Z.
    const state = availability(hours, new Date("2026-10-24T10:00:00Z"));
    expect(state.kind === "closed" && state.opensAt.toISOString()).toBe("2026-10-26T08:00:00.000Z");
  });

  test("no hours configured: always, and a fallback without data", () => {
    expect(availability({ timezone: "UTC", workingHours: [] }).kind).toBe("always");
    expect(responseLine(null)).toBe("The support team replies during working hours.");
  });
});
