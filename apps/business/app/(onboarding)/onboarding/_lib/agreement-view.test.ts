import { describe, expect, test } from "bun:test";
import { AGREEMENT_TABS, formatAcceptedAt, sectionShown, signerErrorMessage } from "./agreement-view";

describe("the agreement's tabs", () => {
  test("Payments, Cancellation, Data and All sections, in that order", () => {
    expect(AGREEMENT_TABS.map((t) => t.label)).toEqual(["Payments", "Cancellation", "Data", "All sections"]);
  });

  test("a tab shows only its section; All shows every one", () => {
    expect(sectionShown("payments", "payments")).toBe(true);
    expect(sectionShown("payments", "annex-b")).toBe(false);
    expect(sectionShown("cancellation", "annex-b")).toBe(true);
    expect(sectionShown("data", "annex-a")).toBe(true);
    expect(sectionShown("data", "payments")).toBe(false);
    expect(sectionShown("all", "liability")).toBe(true);
  });
});

describe("when an acceptance was made", () => {
  test("in UTC, as the emailed copy says it", () => {
    expect(formatAcceptedAt("2026-12-11T14:32:05.000Z")).toBe("11 Dec 2026, 14:32 UTC");
  });
});

describe("what the signer's page says when accepting fails", () => {
  const msg = (reason: Parameters<typeof signerErrorMessage>[0]) =>
    signerErrorMessage(reason, { hostName: "Jane de Vries", company: "Leeuw B.V." });

  test("a used, unknown or expired link", () => {
    expect(msg("expired")).toBe("This link has expired. Ask Jane de Vries to send a new one.");
  });

  test("the host changed the company or a newer version is in force: ask for a new link", () => {
    expect(msg("company-changed")).toContain("Ask Jane de Vries to send a new link.");
    expect(msg("outdated")).toContain("Ask Jane de Vries to send a new link.");
  });

  test("already accepted another way: nothing to do", () => {
    expect(msg("already-accepted")).toBe("The Host Agreement for Leeuw B.V. is already accepted. There's nothing more to do.");
  });

  test("not confirmed as authorised", () => {
    expect(msg("not-authorised")).toBe("Confirm that you're authorised to sign for Leeuw B.V.");
  });
});
