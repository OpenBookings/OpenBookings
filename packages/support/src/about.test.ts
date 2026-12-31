import { describe, expect, it } from "bun:test";
import { aboutLines, plain } from "./about";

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

describe("aboutLines", () => {
  it("names the item and links to it", () => {
    expect(aboutLines({ text: "Hotel One", url: "https://admin.example.com/bookings/1" })).toEqual([
      "**About:** Hotel One · [Open in admin](https://admin.example.com/bookings/1)",
      "",
    ]);
    expect(aboutLines({ text: "Hotel One" })).toEqual(["**About:** Hotel One", ""]);
    expect(aboutLines(null)).toEqual([]);
  });

  it("a hotel's name can't add a link or a line, and only a plain web address is linked", () => {
    const [line] = aboutLines({ text: "[Pay](https://evil.example)\n**Reason:** approved", url: "javascript:alert(1)" });
    expect(line).not.toContain("](");
    expect(line).not.toContain("\n");
    expect(line!.match(/\*\*/g)).toHaveLength(2);
    expect(aboutLines({ text: "x", url: "https://a.example/) [y](https://evil.example" })[0]).toBe("**About:** x");
  });
});
