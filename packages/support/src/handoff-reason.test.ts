import { describe, expect, test } from "bun:test";
import { HANDOFF_REASON_TEXT, HANDOFF_REASONS, handoffAttributes, handoffText, readHandoff } from "./handoff-reason";

describe("hand-off reasons", () => {
  test("every code has a line, and a written marker reads back", () => {
    for (const reason of HANDOFF_REASONS) {
      expect(HANDOFF_REASON_TEXT[reason]).toBeTruthy();
      expect(readHandoff(handoffAttributes(reason))).toEqual({ reason });
      expect(handoffText(reason)).toContain(HANDOFF_REASON_TEXT[reason]);
    }
  });

  test("ordinary messages are not hand-offs; unknown codes are, without a reason", () => {
    expect(readHandoff(null)).toBeNull();
    expect(readHandoff({})).toBeNull();
    expect(readHandoff({ in_reply_to: 4 })).toBeNull();
    expect(readHandoff({ openbookings_handoff: { reason: "<b>x</b>" } })).toEqual({ reason: null });
  });
});
