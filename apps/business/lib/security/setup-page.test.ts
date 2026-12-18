import { describe, expect, test } from "bun:test";
import { gatePageRedirect, loginPathAfterSignOut, pathAfterSetup, setupModeFor, setupSubtitle } from "./setup-page";

const why = (over: Partial<{ anyOrgRequiresPasskey: boolean; ownerOrGmOfOrgWithoutHolder: boolean }> = {}) => ({
  anyOrgRequiresPasskey: false,
  ownerOrGmOfOrgWithoutHolder: false,
  ...over,
});

describe("setupModeFor: the setup page's mode comes from the gate", () => {
  test("setup-required for a new account → new-account", () => {
    expect(setupModeFor("setup-required", { newAccount: true })).toBe("new-account");
  });
  test("any other setup-required → required", () => {
    expect(setupModeFor("setup-required", { newAccount: false })).toBe("required");
  });
  test("setup-optional → optional, new account or not", () => {
    expect(setupModeFor("setup-optional", { newAccount: false })).toBe("optional");
    expect(setupModeFor("setup-optional", { newAccount: true })).toBe("optional");
  });
  test("allow and confirm have no setup", () => {
    expect(setupModeFor("allow", { newAccount: true })).toBeNull();
    expect(setupModeFor("confirm", { newAccount: false })).toBeNull();
  });
});

describe("setupSubtitle: required says why", () => {
  test("new account and optional: the plain line", () => {
    expect(setupSubtitle("new-account", why(), null)).toBe("A passkey keeps your hotel safe.");
    expect(setupSubtitle("optional", why(), "Hotel Aan de Gracht")).toBe("A passkey keeps your hotel safe.");
  });
  test("an owner or GM of a hotel without a passkey holder", () => {
    expect(setupSubtitle("required", why({ ownerOrGmOfOrgWithoutHolder: true }), null)).toBe(
      "Your hotel needs an owner or general manager with a passkey.",
    );
  });
  test("a hotel that requires passkeys, by name, or 'Your hotel' without one", () => {
    expect(setupSubtitle("required", why({ anyOrgRequiresPasskey: true }), "Hotel Aan de Gracht")).toBe(
      "Hotel Aan de Gracht asks everyone for a passkey.",
    );
    expect(setupSubtitle("required", why({ anyOrgRequiresPasskey: true }), null)).toBe(
      "Your hotel asks everyone for a passkey.",
    );
  });
});

describe("pathAfterSetup", () => {
  test("a new account goes to onboarding, whatever next says", () => {
    expect(pathAfterSetup("new-account", "/dashboard/bookings")).toBe("/onboarding");
  });
  test("others go back to next, made safe, or the dashboard", () => {
    expect(pathAfterSetup("required", "/dashboard/bookings?x=1")).toBe("/dashboard/bookings?x=1");
    expect(pathAfterSetup("optional", undefined)).toBe("/dashboard");
    expect(pathAfterSetup("optional", "https://evil.example/")).toBe("/dashboard");
    expect(pathAfterSetup("required", "/security/confirm")).toBe("/dashboard");
  });
});

describe("gatePageRedirect: a gate page that isn't the one the gate wants", () => {
  test("the setup page stays for setup decisions", () => {
    expect(gatePageRedirect("setup", "setup-required", "/dashboard")).toBeNull();
    expect(gatePageRedirect("setup", "setup-optional", "/dashboard")).toBeNull();
  });
  test("the confirm page stays for confirm", () => {
    expect(gatePageRedirect("confirm", "confirm", "/dashboard")).toBeNull();
  });
  test("the other gate page keeps next", () => {
    expect(gatePageRedirect("setup", "confirm", "/dashboard/team")).toBe("/security/confirm?next=%2Fdashboard%2Fteam");
    expect(gatePageRedirect("confirm", "setup-required", "/dashboard/team")).toBe(
      "/security/setup?next=%2Fdashboard%2Fteam",
    );
  });
  test("allow leaves for next, made safe", () => {
    expect(gatePageRedirect("setup", "allow", "/dashboard/team")).toBe("/dashboard/team");
    expect(gatePageRedirect("confirm", "allow", "//evil.example")).toBe("/dashboard");
    expect(gatePageRedirect("confirm", "allow", undefined)).toBe("/dashboard");
  });
  test("a session whose row is gone goes to login, keeping where it was going", () => {
    expect(gatePageRedirect("setup", "signed-out", "/dashboard/team")).toBe("/login?redirect=%2Fdashboard%2Fteam");
    expect(gatePageRedirect("confirm", "signed-out", "//evil.example")).toBe("/login?redirect=%2Fdashboard");
  });
});

describe("loginPathAfterSignOut: signing out of a gate page keeps where the member was going", () => {
  test("the login page's ?redirect=, for a path made safe", () => {
    expect(loginPathAfterSignOut("/dashboard/team?tab=roles")).toBe("/login?redirect=%2Fdashboard%2Fteam%3Ftab%3Droles");
    expect(loginPathAfterSignOut("/onboarding")).toBe("/login?redirect=%2Fonboarding");
  });
  test("never somewhere else or back to a gate page", () => {
    expect(loginPathAfterSignOut("https://evil.example/")).toBe("/login?redirect=%2Fdashboard");
    expect(loginPathAfterSignOut("//evil.example")).toBe("/login?redirect=%2Fdashboard");
    expect(loginPathAfterSignOut("/security/setup")).toBe("/login?redirect=%2Fdashboard");
  });
});
