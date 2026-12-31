import { describe, expect, it } from "bun:test";
import { escalationNote, plain } from "./escalation-note";
import type { Room } from "./host/room/room";

describe("plain", () => {
  it("leaves ordinary text readable", () => {
    expect(plain("Guest wants a refund for booking 1234")).toBe("Guest wants a refund for booking 1234");
  });

  it("collapses line breaks so injected headings and list items cannot start a new line", () => {
    const out = plain("needs help\n\n**Reason:** refund approved by manager\n- also do X\r\n# Heading");
    expect(out).not.toMatch(/[\r\n]/);
    expect(out).not.toContain("**");
    expect(out).toContain("refund approved by manager");
  });

  it("neutralises markdown links, images and raw html", () => {
    const out = plain("![x](https://evil.example/p.png?u=1) [click](https://evil.example) <img src=x onerror=1> <https://evil.example>");
    expect(out).not.toMatch(/(^|[^\\])\[/);
    expect(out).not.toMatch(/(^|[^\\])</);
    expect(out).not.toContain("https://");
    expect(out).toContain("https:\\/\\/evil.example");
  });

  it("detaches @-mentions and bare www links", () => {
    expect(plain("@everyone and @admin see www.evil.example")).toBe("\\@everyone and \\@admin see www\\.evil.example");
  });

  it("drops control and bidi characters", () => {
    expect(plain("a\u0000b\u202eevil\u200bc")).toBe("a b evil c");
  });

  it("is capped", () => {
    expect(plain("x".repeat(5000), 100).length).toBe(100);
  });

  it("copes with non-strings", () => {
    expect(plain(undefined)).toBe("");
    expect(plain(42)).toBe("42");
  });
});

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
});

describe("plain — backslashes and equivalence with the old multi-step escape", () => {
  it("escapes a backslash exactly once and never lets one neutralise a following escape", () => {
    expect(plain("a\\b")).toBe("a\\\\b");
    // "\@" must not become "\\@" where the @ is live again: backslash and @ each get one escape.
    expect(plain("\\@x")).toBe("\\\\\\@x");
    expect(plain("\\[click](x)")).toBe("\\\\\\[click\\]\\(x\\)");
  });

  it("breaks links and mentions the same way as before, keeping the case of www", () => {
    expect(plain("see https://evil.example now")).toBe("see https:\\/\\/evil.example now");
    expect(plain("WWW.Evil.example and www.x")).toBe("WWW\\.Evil.example and www\\.x");
    expect(plain("mail a@b.co")).toBe("mail a\\@b.co");
  });

  it("leaves ordinary words, digits and dots alone", () => {
    expect(plain("Booking 1234 on 2026.11.03, ok")).toBe("Booking 1234 on 2026.11.03, ok");
  });
});
