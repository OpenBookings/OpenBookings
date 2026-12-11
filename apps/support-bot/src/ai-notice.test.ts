import { describe, expect, it } from "bun:test";
import { GUEST_AI_NOTICE, withGuestAiNotice } from "./ai-notice";

describe("withGuestAiNotice", () => {
  it("ends the reply with the fixed AI notice, after a blank line", () => {
    expect(withGuestAiNotice("Your booking is confirmed.")).toBe(`Your booking is confirmed.\n\n${GUEST_AI_NOTICE}`);
  });

  it("says it's an AI and that a person is available (EU AI Act art. 50)", () => {
    expect(GUEST_AI_NOTICE).toMatch(/AI assistant/);
    expect(GUEST_AI_NOTICE).toMatch(/person/);
  });

  it("doesn't add it twice", () => {
    const once = withGuestAiNotice("Hello.");
    expect(withGuestAiNotice(once)).toBe(once);
  });

  it("trims trailing whitespace before the notice", () => {
    expect(withGuestAiNotice("Hello.\n\n  ")).toBe(`Hello.\n\n${GUEST_AI_NOTICE}`);
  });
});
