import { describe, expect, test } from "bun:test";
import { authErrorMessage, isAuthErrorCode, socialFailedMessage, BUSINESS_ACCOUNT_CODE } from "./auth-errors";

describe("sign-in error wording", () => {
  test("the rate limit says how many minutes to wait", () => {
    const now = Date.UTC(2026, 11, 23, 12, 0, 0);
    expect(authErrorMessage("rate_limited", { resetTime: now + 90_000, now }).title).toBe(
      "Wait 2 minutes, then send a new link",
    );
    expect(authErrorMessage("rate_limited", { resetTime: now + 10_000, now }).title).toBe(
      "Wait 1 minute, then send a new link",
    );
    expect(authErrorMessage("rate_limited").title).toBe("Wait a few minutes, then send a new link");
  });

  test("an expired link tells the guest to ask for a new one", () => {
    expect(authErrorMessage("EXPIRED_TOKEN")).toEqual({
      title: "Enter your email to get a new link",
      description: "That sign-in link has expired.",
    });
  });

  test("every message tells the guest what to do, then why", () => {
    for (const code of ["invalid_email", "undeliverable_email", "blocked_email", "send_failed", "bot_check", "passkey_failed", "USER_BANNED", "account_not_linked", "who_knows"]) {
      const message = authErrorMessage(code);
      expect(message.title.length).toBeGreaterThan(0);
      expect(message.description.endsWith(".")).toBe(true);
      expect(message.title.endsWith(".")).toBe(false);
    }
  });

  test("Google and Apple failures name the provider", () => {
    expect(socialFailedMessage("apple").title).toBe("Try Apple again, or use an email link");
  });

  test("only sign-in codes open the card; other pages' ?error= values do not", () => {
    expect(isAuthErrorCode("EXPIRED_TOKEN")).toBe(true);
    expect(isAuthErrorCode("access_denied")).toBe(true);
    expect(isAuthErrorCode(BUSINESS_ACCOUNT_CODE)).toBe(true);
    expect(isAuthErrorCode("payment_failed")).toBe(false);
    expect(isAuthErrorCode(null)).toBe(false);
  });
});
