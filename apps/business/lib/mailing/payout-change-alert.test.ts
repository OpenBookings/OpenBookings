import { describe, expect, test } from "bun:test";
import { renderPayoutChangeAlert } from "./payout-change-alert";

const at = new Date("2026-10-02T12:00:00Z");

describe("renderPayoutChangeAlert", () => {
  test("says what changed, for which organisation, and shows only the last four digits", async () => {
    const { subject, text } = await renderPayoutChangeAlert(
      { organisationName: "Acme Hotels", change: "updated", last4: "6789", country: "NL" },
      at,
    );
    expect(subject).toBe("The payout bank account for Acme Hotels was changed");
    expect(text).toContain("ending in 6789");
    expect(text).toContain("Netherlands");
    expect(text).toContain("2 Oct 2026");
  });

  test("words each kind of change", async () => {
    const subject = async (change: "created" | "updated" | "deleted") =>
      (await renderPayoutChangeAlert({ organisationName: "Acme", change, last4: "1", country: null }, at)).subject;
    expect(await subject("created")).toContain("was added");
    expect(await subject("deleted")).toContain("was removed");
  });

  test("copes with details Stripe did not send", async () => {
    const { text } = await renderPayoutChangeAlert({ organisationName: "Acme", change: "updated", last4: null, country: null }, at);
    expect(text).not.toContain("null");
    expect(text).not.toContain("undefined");
  });

  test("tells the reader what to do if it was not them, and never links to a sign-in page", async () => {
    const { text, html } = await renderPayoutChangeAlert({ organisationName: "Acme", change: "updated", last4: "6789", country: "NL" }, at);
    expect(html).not.toMatch(/<a [^>]*href="http/);
    for (const said of ["ending in 6789", "2 Oct 2026", "If this was not you", "dashboard.stripe.com"]) expect(html).toContain(said);
    expect(text).toContain("If this was not you");
    // Points at support, where help is tracked, rather than at the sending mailbox.
    expect(text).toContain("support@openbookings.co");
    expect(text).not.toMatch(/reply to this email/i);
    expect(text).toContain("dashboard.stripe.com");
    expect(text).not.toMatch(/https?:\/\/[^\s]*login/);
  });

  test("an organisation name cannot inject markup into the HTML", async () => {
    const { html } = await renderPayoutChangeAlert({ organisationName: "<script>x</script>", change: "updated", last4: "1", country: null }, at);
    expect(html).not.toContain("<script>");
  });
});
