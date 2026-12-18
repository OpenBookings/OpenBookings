import { describe, expect, test } from "bun:test";
import { PASSKEY_GATE_PATHS, passkeyGateDecision, type PasskeyGateFacts } from "./passkey-gate";

const clean: PasskeyGateFacts = {
  sessionExists: true,
  impersonating: false,
  userHasPasskey: false,
  sessionFactorVerified: false,
  skippedSetup: false,
  memberOfCompletedOrg: false,
  anyOrgRequiresPasskey: false,
  ownerOrGmOfOrgWithoutHolder: false,
  newAccount: false,
  hasPendingInvitation: false,
};
const facts = (over: Partial<PasskeyGateFacts>): PasskeyGateFacts => ({ ...clean, ...over });

describe("passkeyGateDecision", () => {
  test("a session whose row is gone (reset, sign out everywhere) → signed-out, whatever else holds", () => {
    expect(passkeyGateDecision(facts({ sessionExists: false }))).toBe("signed-out");
    expect(passkeyGateDecision(facts({ sessionExists: false, userHasPasskey: true, sessionFactorVerified: true }))).toBe(
      "signed-out",
    );
    expect(passkeyGateDecision(facts({ sessionExists: false, impersonating: true }))).toBe("signed-out");
    expect(passkeyGateDecision(facts({ sessionExists: false, newAccount: true }))).toBe("signed-out");
  });

  test("new account without a passkey and no invitation → setup-required", () => {
    expect(passkeyGateDecision(facts({ newAccount: true }))).toBe("setup-required");
  });

  test("new account with a pending invitation → allow (the invitation link must work)", () => {
    expect(passkeyGateDecision(facts({ newAccount: true, hasPendingInvitation: true }))).toBe("allow");
  });

  test("new account with a passkey and an unconfirmed session → confirm still wins", () => {
    expect(passkeyGateDecision(facts({ newAccount: true, userHasPasskey: true }))).toBe("confirm");
    expect(passkeyGateDecision(facts({ newAccount: true, userHasPasskey: true, sessionFactorVerified: true }))).toBe("allow");
  });

  test("an impersonated new account is never gated", () => {
    expect(passkeyGateDecision(facts({ newAccount: true, impersonating: true }))).toBe("allow");
  });

  test("impersonating with every other fact bad → allow", () => {
    expect(
      passkeyGateDecision(
        facts({
          impersonating: true,
          userHasPasskey: true,
          sessionFactorVerified: false,
          memberOfCompletedOrg: true,
          anyOrgRequiresPasskey: true,
          ownerOrGmOfOrgWithoutHolder: true,
        }),
      ),
    ).toBe("allow");
    expect(passkeyGateDecision(facts({ impersonating: true, anyOrgRequiresPasskey: true }))).toBe("allow");
  });

  test("passkey and unconfirmed session → confirm", () => {
    expect(passkeyGateDecision(facts({ userHasPasskey: true }))).toBe("confirm");
  });

  test("passkey and confirmed session, requirement on → allow", () => {
    expect(
      passkeyGateDecision(facts({ userHasPasskey: true, sessionFactorVerified: true, anyOrgRequiresPasskey: true })),
    ).toBe("allow");
  });

  test("no passkey, org requires → setup-required", () => {
    expect(passkeyGateDecision(facts({ anyOrgRequiresPasskey: true }))).toBe("setup-required");
  });

  test("no passkey, owner/GM of org without a holder → setup-required", () => {
    expect(passkeyGateDecision(facts({ ownerOrGmOfOrgWithoutHolder: true, memberOfCompletedOrg: true }))).toBe(
      "setup-required",
    );
  });

  test("no passkey, skipped, requirement on → setup-required (skipping doesn't beat it)", () => {
    expect(passkeyGateDecision(facts({ skippedSetup: true, memberOfCompletedOrg: true, anyOrgRequiresPasskey: true }))).toBe(
      "setup-required",
    );
  });

  test("no passkey, completed org, not skipped → setup-optional", () => {
    expect(passkeyGateDecision(facts({ memberOfCompletedOrg: true }))).toBe("setup-optional");
  });

  test("no passkey, completed org, skipped → allow", () => {
    expect(passkeyGateDecision(facts({ memberOfCompletedOrg: true, skippedSetup: true }))).toBe("allow");
  });

  test("no passkey, no completed org (still onboarding) → allow", () => {
    expect(passkeyGateDecision(clean)).toBe("allow");
  });

  test("no passkey, onboarding a second hotel, other org requires passkeys → setup-required", () => {
    expect(passkeyGateDecision(facts({ memberOfCompletedOrg: false, anyOrgRequiresPasskey: true }))).toBe(
      "setup-required",
    );
  });

  test("paths", () => {
    expect(PASSKEY_GATE_PATHS).toEqual({ setup: "/security/setup", confirm: "/security/confirm" });
  });
});
