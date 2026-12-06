import { describe, expect, it } from "bun:test";
import { FREE_CANCELLATION_HOURS, formatCancellationWindow, NO_SHOW_LINE, TIER_SUMMARIES } from "@openbookings/pricing";
import { SYSTEM_PROMPT } from "./prompt";

describe("guest system prompt", () => {
  it("states the cancellation tiers from the pricing constants", () => {
    for (const summary of Object.values(TIER_SUMMARIES)) expect(SYSTEM_PROMPT).toContain(summary);
    expect(SYSTEM_PROMPT).toContain(NO_SHOW_LINE);
  });

  it("types no free-cancellation window of its own", () => {
    // Every window the prompt mentions must be one the constants produce.
    const windows = new Set(Object.values(FREE_CANCELLATION_HOURS).map(formatCancellationWindow));
    for (const [match] of SYSTEM_PROMPT.matchAll(/\d+ (hours?|days?)/g)) expect(windows).toContain(match);
  });
});
