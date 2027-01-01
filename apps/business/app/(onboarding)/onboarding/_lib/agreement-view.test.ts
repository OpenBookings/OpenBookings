import { describe, expect, test } from "bun:test";
import {
  AGREEMENT_TABS,
  formatAcceptedAt,
  localAgreementState,
  sectionShown,
  shownAgreementState,
  OUTDATED_MESSAGE,
  signerErrorMessage,
} from "./agreement-view";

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

  test("the host changed the company: ask for a new link; another version: read it here", () => {
    expect(msg("company-changed")).toContain("Ask Jane de Vries to send a new link.");
    expect(msg("outdated")).toBe(OUTDATED_MESSAGE);
  });

  test("already accepted another way: nothing to do", () => {
    expect(msg("already-accepted")).toBe("The Host Agreement for Leeuw B.V. is already accepted. There's nothing more to do.");
  });

  test("not confirmed as authorised", () => {
    expect(msg("not-authorised")).toBe("Confirm that you're authorised to sign for Leeuw B.V.");
  });
});

describe("what the agreement step shows: the server's answer, or the host's own change to it", () => {
  const request = { signerName: "Dirk", signerRole: "Director", signerEmail: "dirk@example.test", expiresAt: "2026-12-25T10:00:00.000Z" };
  const accepted = { version: "1.8", signedAt: "2026-12-11T10:00:00.000Z", by: "Dirk" };
  const docId = "host-agreement@1.8";
  const waiting = { docId, accepted: null, request };

  test("without a change of its own, the server's", () => {
    expect(shownAgreementState(waiting, null)).toMatchObject({ accepted: null, request });
  });

  test("the signer accepted: a refresh shows it, though the page was waiting", () => {
    // The page mounted while waiting; polling noticed the acceptance and
    // refreshed, so the server now says accepted.
    expect(shownAgreementState({ docId, accepted, request: null }, null)).toMatchObject({ accepted, request: null });
    const resent = localAgreementState(waiting, { accepted: null, request: { ...request, expiresAt: "2026-12-26T10:00:00.000Z" } });
    expect(shownAgreementState({ docId, accepted, request: null }, resent)).toMatchObject({ accepted, request: null });
  });

  test("the host's change shows until the server's answer changes", () => {
    const cancelled = localAgreementState(waiting, { accepted: null, request: null });
    expect(shownAgreementState(waiting, cancelled)).toEqual({ accepted: null, request: null });
    // The same answer again (a refresh of the same state) keeps the change.
    expect(shownAgreementState({ docId, accepted: null, request: { ...request } }, cancelled)).toEqual({ accepted: null, request: null });
  });

  test("a next version announced right after accepting: the receipt makes way for it", () => {
    const nothing = { docId, accepted: null, request: null };
    const change = localAgreementState(nothing, { accepted, request: null });
    expect(shownAgreementState(nothing, change)).toEqual({ accepted, request: null });
    expect(shownAgreementState({ ...nothing, docId: "host-agreement@1.9" }, change)).toMatchObject({ accepted: null, request: null });
  });
});
