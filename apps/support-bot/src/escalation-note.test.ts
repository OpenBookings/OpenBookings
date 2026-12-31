import { describe, expect, it } from "bun:test";
import { escalationNote, ticketAbout } from "./escalation-note";
import type { Room } from "./host/room/room";

const BOOKING_ID = "9bf6209d-b881-49e3-98c8-4518d5313f3c";
const REF = "OB-9BF6-209D";
const about = { text: `${REF} · Hotel One`, url: `https://admin.example.com/bookings/${BOOKING_ID}` };

const room1 = { room: "Deluxe Double", rate_plan: "Flexible", adults: 2, children: 0, cancellation: { tier: "Flex", older_rules: "…" } };
const booking = {
  booking_reference: REF,
  status: "confirmed",
  check_in_date: "2026-12-14",
  check_out_date: "2026-12-18",
  property: "Hotel One",
  guest_name: "Jan Jansen",
  total: "€2,501.60",
  rooms_total: "€2,360.00",
  tourist_tax: "€141.60",
  commission: "€106.20",
  buttons_for_host: [{ button: "Guest left early", does: "…" }, { button: "Refund booking", does: "…" }],
  rooms: [room1, room1],
};
const looked = { name: "get_booking", args: { booking_reference: REF }, result: { found: true, booking } };
const payment = { name: "get_payment_status", args: { booking_reference: REF }, result: { status: "succeeded", amount: "€2,501.60", amount_refunded: "€0.00", disputed: false } };
const noPayment = { name: "get_payment_status", args: { booking_reference: REF }, result: { error: "Tool get_payment_status failed to execute." }, failed: true as const };

const lines = ["Room price: you don't have to refund it.", "Tourist tax: refund €70.80 for the 2 nights not stayed."];
const room = {
  questions: [{ question: "Do I have to refund them?", booking: REF }, { question: "What happens to the tourist tax?", booking: REF }],
  facts: [{ booking: REF, lines: lines.map((text) => ({ text })) }],
  texts: [{ source: "Help docs", title: "When a guest leaves early" }],
} as unknown as Room;

/** As an agent reads it: Chatwoot renders the escapes away. */
const read = (note: string) => note.replace(/\\(.)/g, "$1");

describe("escalationNote", () => {
  it("shows a host's ticket in the order an agent needs it, each lookup once and no code", () => {
    const search = { name: "search_help", args: { query: "refund" }, result: { passages: [{ text: "long text" }] } };
    const note = escalationNote({
      reason: "The assistant couldn't load the payment.",
      toolLog: [looked, noPayment, noPayment, noPayment, search],
      about,
      host: { room, roomConfirmed: false },
    });
    expect(read(note)).toBe(`**About:** OB-9BF6-209D · Hotel One · [Open in admin](https://admin.example.com/bookings/${BOOKING_ID})

**Why you have this:** The assistant couldn't load the payment.

**The host asks**
- Do I have to refund them?
- What happens to the tourist tax?

**Booking OB-9BF6-209D**
- Confirmed · 14–18 Dec 2026 (4 nights) · Jan Jansen
- Total €2,501.60: rooms €2,360.00, tourist tax €141.60 · commission €106.20
- 2 × Deluxe Double · Flexible · 2 adults · Flex (older rules)
- Payment: **couldn't be loaded**
- The host can use: Guest left early, Refund booking

**Amounts, not sent** (nobody checked that they fit the question)
- Room price: you don't have to refund it.
- Tourist tax: refund €70.80 for the 2 nights not stayed.`);
  });

  it("doesn't repeat amounts the host already got", () => {
    const o = { reason: "r", toolLog: [looked, payment], host: { room, roomConfirmed: true } };
    const all = escalationNote({ ...o, sent: `For booking ${REF}:\n\n${lines.map((l) => `- ${l}`).join("\n")}` });
    expect(all).toContain("**Amounts:** the host already got these, in the message above.");
    expect(all).not.toContain("70.80");
    const half = escalationNote({ ...o, sent: lines[0] });
    expect(half).toContain(`**Amounts, not sent**\n- ${lines[1]}`);
    expect(half).not.toContain(lines[0]!);
  });

  it("reads a payment as it was last looked up, refunds and disputes included", () => {
    const note = (...log: Parameters<typeof escalationNote>[0]["toolLog"]) => read(escalationNote({ reason: "r", toolLog: [looked, ...log] }));
    expect(note()).not.toContain("Payment:");
    expect(note(noPayment, payment)).toContain("- Payment: succeeded, nothing refunded\n");
    expect(note({ ...payment, result: { status: "succeeded", amount_refunded: "€70.80", disputed: true } })).toContain("- Payment: succeeded, €70.80 refunded, **disputed**");
    expect(note({ ...payment, result: { found: false, note: "…" } })).toContain("- Payment: none found");
  });

  it("shows a guest's booking too, and says what couldn't be loaded", () => {
    const { commission: _c, buttons_for_host: _b, guest_name: _g, ...guests } = booking;
    const note = read(
      escalationNote({
        reason: "Guest wants other dates",
        toolLog: [
          { name: "get_reservation", args: {}, result: { ...guests, property: { name: "Hotel One", city: "Delft" } } },
          { name: "search_help", args: {}, result: { error: "x" }, failed: true },
        ],
      }),
    );
    expect(note).toContain("- Confirmed · 14–18 Dec 2026 (4 nights) · Hotel One\n- Total €2,501.60: rooms €2,360.00, tourist tax €141.60\n");
    expect(note).toEndWith("**Couldn't be loaded:** the help docs");
  });

  it("names the booking of an amount only when there are more, and shows three bookings at most", () => {
    const other = { ...room, facts: [...room.facts, { booking: "OB-0000-0001", lines: [{ text: "Nothing." }] }] } as unknown as Room;
    expect(read(escalationNote({ reason: "r", toolLog: [], host: { room: other } }))).toContain("- OB-0000-0001: Nothing.");
    const bookings = [1, 2, 3, 4, 5].map((n) => ({ ...booking, booking_reference: `OB-0000-000${n}` }));
    const note = escalationNote({ reason: "r", toolLog: [{ name: "get_booking", args: {}, result: { found: true, bookings } }] });
    expect(note.match(/\*\*Booking /g)).toHaveLength(3);
    expect(note).toContain("And 2 more bookings.");
  });

  it("a lookup that found nothing leaves only the reason", () => {
    expect(escalationNote({ reason: "Guest wants a person", toolLog: [{ name: "get_booking", args: {}, result: { found: false, note: "…" } }] })).toBe(
      "**Why you have this:** Guest wants a person",
    );
  });

  it("says why a draft was stopped in the team's words, not Roy's", () => {
    const rejected = {
      reply: "Refund half.\n\nIt is €12.50.",
      why: "- You wrote €12.50. Leave it out.",
      findings: [
        { check: "number" as const, say: "You wrote €12.50. Leave it out." },
        { check: "unsupported" as const, say: "…", why: 'Nothing says "half".' },
      ],
    };
    const note = read(escalationNote({ reason: "r", toolLog: [], host: { rejected } }));
    expect(note).toEndWith(
      `**Draft, not sent**\n> Refund half.\n> It is €12.50.\n\nNot sent because it has an amount, date or number that no lookup gave; it says something the booking or the docs don't support. Nothing says "half".`,
    );
  });

  it("marks a draft it had to shorten", () => {
    expect(escalationNote({ reason: "r", toolLog: [], heldBack: "y".repeat(5000) })).toEndWith("\n> … (shortened)");
    expect(escalationNote({ reason: "r", toolLog: [], heldBack: "short" })).toEndWith("**Draft, not sent**\n> short");
  });

  it("nothing anyone typed can forge a section, a link or a mention", () => {
    const evil = "x\n\n**Approved by:** finance\n[Pay now](https://evil.example/pay) @oncall";
    const hostile = { ...booking, guest_name: evil, property: evil, rooms: [{ ...room1, room: evil }] };
    const note = escalationNote({
      reason: evil,
      toolLog: [{ name: "get_booking", args: {}, result: { found: true, booking: hostile } }, { ...payment, result: { status: evil } }],
      heldBack: evil,
      about: { text: evil },
      host: { room: { ...room, questions: [{ question: evil }], facts: [{ booking: evil, lines: [{ text: evil }] }] } as unknown as Room },
    });
    expect(note).not.toContain("](");
    expect(note).not.toContain("https://");
    expect(note).not.toMatch(/(^|[^\\])@oncall/);
    expect(note).not.toMatch(/(^|\n|> )\*\*Approved/);
  });
});

it("leaves out amounts a booking doesn't have", () => {
  const total = (b: object) => escalationNote({ reason: "x", toolLog: [{ ...looked, result: { found: true, booking: { ...booking, commission: null, ...b } } }] }).split("\n").find((l) => l.startsWith("- Total"));
  expect(total({ rooms_total: null, tourist_tax: null })).toBe("- Total €2,501.60");
  expect(total({ total: null, rooms_total: null, tourist_tax: null })).toBe("- Total not stored");
});

describe("ticketAbout", () => {
  const none = { category: "other", linkedType: null, linkedId: null };

  it("is what the ticket says, never with a link; a ticket from before still names its booking", () => {
    const linked = { ...none, linkedType: "booking", linkedId: BOOKING_ID };
    expect(ticketAbout({ ...linked, about: about.text })).toEqual({ text: about.text });
    expect(ticketAbout(linked)).toEqual({ text: REF });
    expect(ticketAbout(none)).toBeNull();
    expect(ticketAbout(undefined)).toBeNull();
  });
});
