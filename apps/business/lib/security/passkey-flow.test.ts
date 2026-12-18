import { describe, expect, test } from "bun:test";
import {
  addPasskeyOutcome,
  BACKUP_CODES_FILE_NAME,
  backupCodeOutcome,
  backupCodesFileText,
  codesSavedOutcome,
  firstCodesFailure,
  STALE_CODES_CODE,
} from "./passkey-flow";

const CODES = [
  "k7mp-x2qd-9fha-tn4w",
  "r3vc-hq8e-wm2t-5ybk",
  "p9nz-4das-e7gu-c3xf",
  "t6wb-kr2m-8hpv-qz5a",
  "m4xe-9tcy-b2nh-vf7r",
  "h8ud-z3qk-6wem-p2sb",
  "c5fv-n7ya-q4rx-3kdt",
  "w2gs-p8me-v9cz-h6ua",
  "e9tb-6kxw-r3fn-m8qy",
  "y4hr-d2vp-7cuk-z5ge",
];

describe("backupCodesFileText: the downloaded file", () => {
  test("named openbookings-backup-codes.txt", () => {
    expect(BACKUP_CODES_FILE_NAME).toBe("openbookings-backup-codes.txt");
  });

  test("the account email, the date, the ten codes numbered, and how to use them", () => {
    const text = backupCodesFileText({ email: "sanne@aandegracht.nl", codes: CODES, made: new Date(2026, 11, 18, 12) });
    expect(text).toBe(
      [
        "OpenBookings backup codes",
        "Account: sanne@aandegracht.nl",
        "Made: 18 December 2026",
        "",
        " 1. k7mp-x2qd-9fha-tn4w",
        " 2. r3vc-hq8e-wm2t-5ybk",
        " 3. p9nz-4das-e7gu-c3xf",
        " 4. t6wb-kr2m-8hpv-qz5a",
        " 5. m4xe-9tcy-b2nh-vf7r",
        " 6. h8ud-z3qk-6wem-p2sb",
        " 7. c5fv-n7ya-q4rx-3kdt",
        " 8. w2gs-p8me-v9cz-h6ua",
        " 9. e9tb-6kxw-r3fn-m8qy",
        "10. y4hr-d2vp-7cuk-z5ge",
        "",
        "Each code signs you in once, when your passkey isn't with you.",
        "Keep this file somewhere safe.",
        "",
      ].join("\n"),
    );
  });
});

describe("addPasskeyOutcome: what the setup page does with addPasskey's result", () => {
  test("data → added", () => {
    expect(addPasskeyOutcome({ data: { id: "p1" }, error: null })).toEqual({ kind: "added" });
  });

  test("a dismissed or timed-out prompt, or a dismissed step-up → cancelled, nothing to show", () => {
    expect(addPasskeyOutcome({ data: null, error: { code: "ERROR_CEREMONY_ABORTED" } })).toEqual({ kind: "cancelled" });
    expect(addPasskeyOutcome({ data: null, error: { code: "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY" } })).toEqual({
      kind: "cancelled",
    });
    expect(addPasskeyOutcome({ error: null })).toEqual({ kind: "cancelled" });
    expect(addPasskeyOutcome(undefined)).toEqual({ kind: "cancelled" });
  });

  test("STEP_UP_REQUIRED (the sign-in is too old to add a passkey) → sign in again, not a retry loop", () => {
    expect(
      addPasskeyOutcome({ data: null, error: { code: "STEP_UP_REQUIRED", message: "This action requires recent verification." } }),
    ).toEqual({ kind: "sign-in-again" });
  });

  test("any other error → its message, written for hosts", () => {
    expect(addPasskeyOutcome({ data: null, error: { code: "X", message: "Server says no." } })).toEqual({
      kind: "error",
      message: "Server says no.",
    });
    expect(addPasskeyOutcome({ data: null, error: {} })).toEqual({
      kind: "error",
      message: "Could not add the passkey. Try again.",
    });
  });
});

describe("backupCodeOutcome: what the confirm page does with confirmWithBackupCode's result", () => {
  test("ok → confirmed", () => {
    expect(backupCodeOutcome({ ok: true })).toEqual({ kind: "confirmed" });
  });
  test("LOCKED → locked", () => {
    expect(backupCodeOutcome({ code: "LOCKED", error: "Too many wrong tries. Try again in 15 minutes." })).toEqual({
      kind: "locked",
    });
  });
  test("a wrong code or anything else → the server's message", () => {
    expect(backupCodeOutcome({ code: "WRONG_CODE", error: "That code didn't work. Check it and try again." })).toEqual({
      kind: "error",
      message: "That code didn't work. Check it and try again.",
    });
    expect(backupCodeOutcome({ code: "UNAUTHORIZED", error: "Sign in again to continue." })).toEqual({
      kind: "error",
      message: "Sign in again to continue.",
    });
  });
});

describe("firstCodesFailure: when the first backup codes can't be made", () => {
  test("STEP_UP_REQUIRED: trying again can't help; they can make codes later", () => {
    expect(firstCodesFailure({ code: "STEP_UP_REQUIRED", error: "Verify with your passkey to continue." })).toEqual({
      message: "You can make backup codes later on the Security page.",
      retry: false,
    });
  });
  test("anything else: the server's message, and Try again", () => {
    expect(firstCodesFailure({ code: "X", error: "Something broke." })).toEqual({ message: "Something broke.", retry: true });
    expect(firstCodesFailure(null)).toEqual({ message: "We couldn't make your backup codes. Try again.", retry: true });
  });
});

describe("codesSavedOutcome: what the setup page does after \"I've saved these codes\"", () => {
  test("saved, or any failure but a replaced set: go on", () => {
    expect(codesSavedOutcome({ ok: true })).toEqual({ kind: "done" });
    expect(codesSavedOutcome({ code: "NO_CODES" })).toEqual({ kind: "done" });
    expect(codesSavedOutcome(null)).toEqual({ kind: "done" });
  });
  test("STALE_CODES: the codes on screen were replaced; say where to get new ones", () => {
    expect(codesSavedOutcome({ code: STALE_CODES_CODE })).toEqual({
      kind: "stale",
      message: "These codes were replaced. Get new codes on the Security page.",
    });
  });
});
