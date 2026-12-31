import { describe, expect, it } from "bun:test";
import { escalationNote, ticketAbout } from "./escalation-note";
import type { Room } from "./host/room/room";

describe("escalationNote", () => {
  it("keeps the readable structure", () => {
    const note = escalationNote("Guest wants a person", []);
    expect(note).toBe("**Support bot escalation**\n\n**Reason:** Guest wants a person\n\nNo lookups were performed before escalating.");
  });

  it("a hostile reason cannot forge a second field, a link or a mention", () => {
    const note = escalationNote("x\n\n**Approved by:** finance\n[Pay now](https://evil.example/pay) @oncall", []);
    expect(note.split("\n").filter((l) => l.startsWith("**")).length).toBe(2); // title + Reason only
    expect(note).not.toContain("](");
    expect(note).not.toContain("https://");
    expect(note).not.toMatch(/(^|[^\\])@oncall/);
  });

  it("tool results stay inside one inline code span, whatever they contain", () => {
    const note = escalationNote("r", [
      { name: "get_reservation", args: { booking_reference: "x`\n# Fake" }, result: { note: "`**bold**`\n[a](https://evil.example)" } },
    ]);
    const entry = note.split("\n").find((l) => l.startsWith("- "))!;
    expect(note.split("\n").some((l) => l.startsWith("# "))).toBe(false);
    // name span, args span, result span: 6 backticks, none from the payloads.
    expect(entry.match(/`/g)?.length).toBe(6);
    expect(entry).toContain("get_reservation");
  });

  it("shows the answer the amount check held back, as inert text on one line", () => {
    const note = escalationNote("Stated €250.16", [], "Total €250.16.\n**Approved by:** finance [pay](https://evil.example)");
    expect(note).toContain("**The answer it held back:** Total €250.16. \\*\\*Approved by:\\*\\* finance");
    expect(note.split("\n").filter((l) => l.startsWith("**")).length).toBe(3); // title, Reason, held back
    expect(note).not.toContain("](");
  });

  it("leaves the held-back line out when nothing was held back", () => {
    expect(escalationNote("r", [])).not.toContain("held back");
  });

  it("a host's ticket shows the question, the calculation and why the answer was held back", () => {
    const room = {
      questions: [{ question: "What do I refund? [x](https://evil.example)", booking: "OB-9BF6-209D" }],
      facts: [{ booking: "OB-9BF6-209D", lines: [{ text: "Tourist tax: refund €70.80." }] }],
      texts: [{ source: "Help docs", title: "When a guest leaves early" }],
    } as unknown as Room;
    const rejected = { reply: "Refund half.", why: "The room doesn't say half." };
    const note = escalationNote("r", [], undefined, { room, rejected, roomConfirmed: true });
    expect(note).toContain("**Calculated:**\n- OB\\-9BF6\\-209D: Tourist tax: refund €70.80.");
    expect(note).toContain("- Help docs: When a guest leaves early");
    expect(note).toContain("**The answer it held back:** Refund half.\n**Why:** The room doesn't say half.");
    expect(note).not.toContain("](");
    expect(escalationNote("r", [], undefined, { room, roomConfirmed: false })).toContain("nobody checked that it fits the question");
  });

  it("truncates a large tool result", () => {
    const note = escalationNote("r", [{ name: "t", args: {}, result: "y".repeat(5000) }]);
    expect(note.length).toBeLessThan(1200);
  });

  it("starts with what the host linked to the ticket", () => {
    const about = ticketAbout({
      category: "bookings",
      linkedType: "booking",
      linkedId: "9bf6209d-b881-49e3-98c8-4518d5313f3c",
      about: "OB-9BF6-209D · Terme Di Saturnia",
      aboutUrl: "https://admin.example.com/bookings/9bf6209d-b881-49e3-98c8-4518d5313f3c",
    });
    expect(escalationNote("r", [], undefined, null, about)).toStartWith(
      "**Support bot escalation**\n\n**About:** OB\\-9BF6\\-209D · Terme Di Saturnia · [Open in admin](https://admin.example.com/bookings/9bf6209d-b881-49e3-98c8-4518d5313f3c)\n\n**Reason:** r",
    );
  });

  it("a ticket from before still names its booking; one without a linked item says nothing", () => {
    const none = { category: "other", linkedType: null, linkedId: null };
    expect(ticketAbout({ ...none, linkedType: "booking", linkedId: "9bf6209d-b881-49e3-98c8-4518d5313f3c" })).toEqual({ text: "OB-9BF6-209D" });
    expect(ticketAbout(none)).toBeNull();
    expect(ticketAbout(undefined)).toBeNull();
  });
});
