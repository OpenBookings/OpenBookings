import { describe, expect, test } from "bun:test";
import { draftSaveMessage, INVALID_DRAFT } from "./draft-save";

describe("draftSaveMessage", () => {
  test("a refused draft gets a message a host can act on", () => {
    expect(draftSaveMessage(INVALID_DRAFT)).toBe("Your last change isn't saved. Check for a field that's too long.");
  });

  test("a message written for hosts passes through", () => {
    expect(draftSaveMessage("Your onboarding is already complete.")).toBe("Your onboarding is already complete.");
  });
});
