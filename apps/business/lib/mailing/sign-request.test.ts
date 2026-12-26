import { describe, expect, test } from "bun:test";
import { renderSignAccepted, renderSignRequest, signRequestUrl } from "./sign-request";

const mail = {
  token: "x".repeat(43),
  hostName: `Gina "G" <Manager>`,
  hostEmail: "gina@example.test",
  legalCompanyName: "De <Gouden> Leeuw & Co B.V.",
  signerName: "Dirk <i>Director</i>",
  expiresAt: new Date("2026-12-25T10:00:00Z"),
};

const { subject, html } = await renderSignRequest(mail, "https://b.example.test");

describe("renderSignRequest", () => {
  test("names the agreement and the company", () => {
    expect(subject).toBe("Accept the Host Agreement for De <Gouden> Leeuw & Co B.V.");
    expect(html).toContain("The OpenBookings Host Agreement for <strong>De &lt;Gouden&gt; Leeuw &amp; Co B.V.</strong>");
  });

  test("says who asked, that it binds the company, and until when the link works", () => {
    expect(html).toContain("Gina &quot;G&quot; &lt;Manager&gt; (gina@example.test)");
    expect(html).toContain("binding on the company");
    expect(html).toContain("25 December 2026");
  });

  test("every person-supplied value is escaped", () => {
    expect(html).not.toContain("<Gouden>");
    expect(html).not.toContain("<Manager>");
    expect(html).not.toContain("<i>Director</i>");
  });

  test("the button opens the signer's page for this token", () => {
    expect(html).toContain(`href="https://b.example.test/sign/${mail.token}"`);
    expect(signRequestUrl("a b", "https://x.test")).toBe("https://x.test/sign/a%20b");
  });

  test("links the Privacy notice for hosts, since the signer has no account", () => {
    expect(html).toContain("https://b.example.test/legal/host-privacy");
  });
});

describe("renderSignAccepted", () => {
  test("tells the host who accepted, escaped", async () => {
    const { subject, html } = await renderSignAccepted(
      { signerName: mail.signerName, legalCompanyName: mail.legalCompanyName },
      "https://b.example.test",
    );
    expect(subject).toBe("Dirk <i>Director</i> accepted the Host Agreement");
    expect(html).toContain("<strong>Dirk &lt;i&gt;Director&lt;/i&gt;</strong> accepted the Host Agreement for");
    expect(html).not.toContain("<i>Director");
  });
});
