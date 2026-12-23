import { describe, expect, test } from "bun:test";
import {
  BUSINESS_ACCOUNT_ERROR,
  NEW_USER_WINDOW_MS,
  buildGuestLinkValidator,
  buildSocialLinkedNotifier,
  guestAccountLinkingOptions,
} from "./social-linking";

const source = (action: "create-user" | "link-account" | "sign-in") => ({
  method: "oauth" as const,
  action,
  oauth: { providerId: "google" },
});

describe("guest account linking", () => {
  test("Google and Apple may join an existing guest account, only with a provider-verified email", () => {
    const linking = guestAccountLinkingOptions.accountLinking;
    expect(linking.enabled).toBe(true);
    expect(linking.disableImplicitLinking).toBe(false);
    // No trusted providers: Better Auth then links only when the provider
    // says the email is verified.
    expect(linking.trustedProviders).toEqual([]);
    expect(linking.requireLocalEmailVerified).toBe(true);
  });

  test("a link onto a guest account goes through", async () => {
    const validate = buildGuestLinkValidator(async () => ({ account_type: "private", deleted: false }));
    expect(await validate({ user: { id: "u1" }, source: source("link-account") })).toBeUndefined();
  });

  test("a link onto a hotel account is refused with business_account", async () => {
    const validate = buildGuestLinkValidator(async () => ({ account_type: "business", deleted: false }));
    expect(await validate({ user: { id: "u1" }, source: source("link-account") })).toEqual({
      error: BUSINESS_ACCOUNT_ERROR,
    });
  });

  test("a link onto a deleted or missing account is refused", async () => {
    const deleted = buildGuestLinkValidator(async () => ({ account_type: "private", deleted: true }));
    const missing = buildGuestLinkValidator(async () => null);
    expect(await deleted({ user: { id: "u1" }, source: source("link-account") })).toEqual({ error: "unable_to_link_account" });
    expect(await missing({ user: { id: "u1" }, source: source("link-account") })).toEqual({ error: "unable_to_link_account" });
  });

  test("sign-ups and sign-ins are left alone", async () => {
    let looked = false;
    const validate = buildGuestLinkValidator(async () => {
      looked = true;
      return { account_type: "business", deleted: false };
    });
    expect(await validate({ user: { id: "u1" }, source: source("create-user") })).toBeUndefined();
    expect(await validate({ user: { id: "u1" }, source: source("sign-in") })).toBeUndefined();
    expect(looked).toBe(false);
  });
});

describe("email when Google or Apple is added", () => {
  const createdAt = new Date("2026-12-01T10:00:00Z");
  const later = new Date(createdAt.getTime() + NEW_USER_WINDOW_MS + 1);

  test("an account that existed before gets an email naming the provider", async () => {
    const sent: unknown[] = [];
    const notify = buildSocialLinkedNotifier(
      async () => ({ email: "anna@example.com", createdAt }),
      async (input) => void sent.push(input),
    );
    await notify({ userId: "u1", providerId: "apple", createdAt: later });
    expect(sent).toEqual([{ email: "anna@example.com", provider: "apple" }]);
  });

  test("a brand-new account made with Google gets no email", async () => {
    const sent: unknown[] = [];
    const notify = buildSocialLinkedNotifier(
      async () => ({ email: "anna@example.com", createdAt }),
      async (input) => void sent.push(input),
    );
    await notify({ userId: "u1", providerId: "google", createdAt: new Date(createdAt.getTime() + 500) });
    expect(sent).toEqual([]);
  });

  test("other account rows (credentials) get no email", async () => {
    const sent: unknown[] = [];
    const notify = buildSocialLinkedNotifier(
      async () => ({ email: "anna@example.com", createdAt }),
      async (input) => void sent.push(input),
    );
    await notify({ userId: "u1", providerId: "credential", createdAt: later });
    expect(sent).toEqual([]);
  });

  test("a failing mail never breaks the sign-in", async () => {
    const notify = buildSocialLinkedNotifier(
      async () => ({ email: "anna@example.com", createdAt }),
      async () => {
        throw new Error("smtp down");
      },
    );
    await expect(notify({ userId: "u1", providerId: "google", createdAt: later })).resolves.toBeUndefined();
  });
});
