import { describe, expect, it } from "bun:test";
import { AdminReadOnlyError } from "./db";
import { DECISION_ERRORS, isReopened, keepReasonOf, readOnlyAsRefusal, removalOf, removalRefusal } from "./moderation";

describe("removalOf", () => {
  it("keeps the known rules once each, and a trimmed note of at most 1,000 characters", () => {
    expect(removalOf(["abuse", "not_a_rule", "abuse", 7, "threat"], `  ${"x".repeat(1200)}  `)).toEqual({
      rules: ["abuse", "threat"],
      illegal: false,
      note: "x".repeat(1000),
    });
  });

  it("illegal content counts only when ticked, and needs a note", () => {
    expect(removalOf([], "Defamation.", true)).toEqual({ rules: [], illegal: true, note: "Defamation." });
    expect(removalOf([], "x", "yes")).toMatchObject({ illegal: false });
    expect(removalRefusal(removalOf([], "Defamation.", true))).toBeNull();
    expect(removalRefusal(removalOf([], "  ", true))).toBe(DECISION_ERRORS.note_required);
    expect(removalRefusal(removalOf([], "x"))).toBe(DECISION_ERRORS.rules_required);
    expect(removalRefusal(removalOf(["abuse"], null))).toBeNull();
  });

  it("an empty note is no note, and anything else isn't a list of rules", () => {
    expect(removalOf("abuse", "   ")).toEqual({ rules: [], illegal: false, note: null });
    expect(removalOf(undefined, 42)).toEqual({ rules: [], illegal: false, note: null });
  });
});

describe("isReopened", () => {
  const open = [{ status: "open" as const }];
  const closed = [{ status: "dismissed" as const }];

  it("a kept, published item with an open report can be decided once more", () => {
    expect(isReopened({ decision: "kept", status: "published" }, open)).toBe(true);
  });

  it("not without an open report, and never a removed item, or one nobody decided", () => {
    expect(isReopened({ decision: "kept", status: "published" }, closed)).toBe(false);
    expect(isReopened({ decision: "removed", status: "removed" }, open)).toBe(false);
    expect(isReopened({ decision: null, status: "published" }, open)).toBe(false);
    expect(isReopened({ decision: null, status: "pending" }, open)).toBe(false);
  });
});

describe("keepReasonOf", () => {
  it("a trimmed reason of at most 500 characters, or none", () => {
    expect(keepReasonOf("  First name only.  ")).toBe("First name only.");
    expect(keepReasonOf("x".repeat(600))).toBe("x".repeat(500));
    expect(keepReasonOf("   ")).toBeNull();
    expect(keepReasonOf(undefined)).toBeNull();
    expect(keepReasonOf(42)).toBeNull();
  });
});

describe("readOnlyAsRefusal", () => {
  it("a read-only console answers Keep with its message, as the dangerous path does", async () => {
    expect(
      await readOnlyAsRefusal(async () => {
        throw new AdminReadOnlyError();
      }),
    ).toEqual({ ok: false, error: "The console is read-only here: ADMIN_DATABASE_URL_WRITE is not set." });
  });

  it("the decision's own answer, and other errors still throw", async () => {
    expect(await readOnlyAsRefusal(async () => ({ ok: true }))).toEqual({ ok: true });
    await expect(
      readOnlyAsRefusal(async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
  });
});
