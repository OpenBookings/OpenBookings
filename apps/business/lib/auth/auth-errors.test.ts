import { describe, expect, test } from "bun:test";
import { authErrorMessage, isAuthErrorCode, PRIVATE_ACCOUNT_CODE } from "./auth-errors";

describe("business sign-in error wording", () => {
  test("the rate limit says how many minutes to wait", () => {
    const now = Date.UTC(2026, 11, 23, 12, 0, 0);
    expect(authErrorMessage("rate_limited", { resetTime: now + 90_000, now }).title).toBe(
      "Wait 2 minutes, then send a new link",
    );
    expect(authErrorMessage("rate_limited").title).toBe("Wait a few minutes, then send a new link");
  });

  test("an expired link tells the host to ask for a new one", () => {
    expect(authErrorMessage("EXPIRED_TOKEN")).toEqual({
      title: "Enter your email to get a new link",
      description: "That sign-in link has expired.",
    });
  });

  test("every message says what to do, then why", () => {
    for (const code of ["invalid_email", "undeliverable_email", "blocked_email", "send_failed", "bot_check", "passkey_failed", "USER_BANNED", "failed_to_create_session", "who_knows"]) {
      const message = authErrorMessage(code);
      expect(message.title.length).toBeGreaterThan(0);
      expect(message.description.endsWith(".")).toBe(true);
      expect(message.title.endsWith(".")).toBe(false);
    }
  });

  test("only sign-in codes count as sign-in errors", () => {
    expect(isAuthErrorCode("EXPIRED_TOKEN")).toBe(true);
    expect(isAuthErrorCode(PRIVATE_ACCOUNT_CODE)).toBe(true);
    expect(isAuthErrorCode("something_else")).toBe(false);
    expect(isAuthErrorCode(undefined)).toBe(false);
  });
});
