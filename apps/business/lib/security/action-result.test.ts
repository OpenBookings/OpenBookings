import { describe, expect, test } from "bun:test";
import { isStepUpRequired } from "@/lib/step-up";
import { toStepUpResult } from "./action-result";
import { OTHER_HOTEL_CODE, OTHER_HOTEL_MESSAGE } from "./actions-core";

describe("toStepUpResult", () => {
  test("a refusal becomes { ok: false, error: { code, message } }, which the step-up guard recognises", () => {
    const shaped = toStepUpResult({ code: "STEP_UP_REQUIRED", error: "Verify with your passkey to continue." });
    expect(shaped).toEqual({
      ok: false,
      error: { code: "STEP_UP_REQUIRED", message: "Verify with your passkey to continue." },
    });
    expect(isStepUpRequired(shaped)).toBe(true);
  });

  test("the raw security-action refusal is not recognised by the guard on its own", () => {
    expect(isStepUpRequired({ code: "STEP_UP_REQUIRED", error: "Verify with your passkey to continue." })).toBe(false);
  });

  test("success keeps its fields and gains error: null", () => {
    expect(toStepUpResult({ ok: true as const, codes: ["a"] })).toEqual({ ok: true, codes: ["a"], error: null });
  });

  test("other refusals keep their code and message", () => {
    expect(toStepUpResult({ code: "LAST_PASSKEY_HOLDER", error: "Someone else needs a passkey first." })).toEqual({
      ok: false,
      error: { code: "LAST_PASSKEY_HOLDER", message: "Someone else needs a passkey first." },
    });
  });

  test("the other-hotel refusal reaches the Team page with its message", () => {
    expect(toStepUpResult({ code: OTHER_HOTEL_CODE, error: OTHER_HOTEL_MESSAGE })).toEqual({
      ok: false,
      error: { code: "OTHER_HOTEL", message: "They also work at another hotel. Ask them to use a backup code, or contact support." },
    });
  });
});
