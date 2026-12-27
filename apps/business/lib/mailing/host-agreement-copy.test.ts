import { describe, expect, test } from "bun:test";
import { formatAcceptedAt, renderAgreementCopy, sendAgreementCopy, type AgreementCopyRecord } from "./host-agreement-copy";

type Sent = Record<string, unknown[]>;

/** A stand-in for the email builder: each setter records its argument; send() stores the message. */
function fakeClient(sent: Sent[]) {
  const builder = (fields: Sent): unknown =>
    new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === "then") return undefined;
          if (prop === "send") return async () => sent.push(fields);
          return (...args: unknown[]) => builder({ ...fields, [String(prop)]: args });
        },
      },
    );
  return () => builder({}) as never;
}

const record: AgreementCopyRecord = {
  signedAt: "2026-12-11T14:32:05.000Z",
  signerIp: "203.0.113.7",
  version: "1.6",
  signerName: "Jane <b>de Vries</b>",
  signerRole: "General manager",
  signerEmail: "jane@example.test",
  signedVia: "self",
};
const input = { record, legalCompanyName: `De "Gouden" Leeuw <Hotels> B.V.`, copyHtml: "<!doctype html><p>Full text</p>" };

describe("renderAgreementCopy", () => {
  test("the subject names the version and the company", async () => {
    expect((await renderAgreementCopy(input, "https://b.example.test")).subject).toBe(
      `Your copy of the Host Agreement 1.6 for De "Gouden" Leeuw <Hotels> B.V.`,
    );
  });

  test("the record is in the body, with the company and the signer escaped", async () => {
    const { html } = await renderAgreementCopy(input, "https://b.example.test");
    expect(html).toContain("De &quot;Gouden&quot; Leeuw &lt;Hotels&gt; B.V.");
    expect(html).not.toContain("<Hotels>");
    expect(html).toContain("Jane &lt;b&gt;de Vries&lt;/b&gt;, General manager (jane@example.test)");
    expect(html).not.toContain("<b>de Vries");
    expect(html).toContain("11 Dec 2026, 14:32 UTC");
    expect(html).toContain("203.0.113.7");
    expect(html).toContain("In the OpenBookings business portal");
    expect(html).toContain("https://b.example.test/legal/host-agreement/v/1.6");
  });

  test("the full text is attached as an HTML file named after the version", async () => {
    const { attachment } = await renderAgreementCopy(input);
    expect(attachment!.filename).toBe("host-agreement-v1.6.html");
    expect(attachment!.contentType).toBe("text/html");
    expect(Buffer.from(attachment!.content, "base64").toString("utf8")).toBe(input.copyHtml);
  });

  test("someone who accepted through a link is told so, and not sent to a portal they can't open", async () => {
    const { html } = await renderAgreementCopy({ ...input, record: { ...record, signedVia: "link" } }, "https://b.example.test");
    expect(html).toContain("Through a personal link the host sent");
    expect(html).not.toContain("/legal/host-agreement/v/1.6");
  });

  test("no tracking pixel", async () => {
    expect((await renderAgreementCopy(input)).html).not.toMatch(/track|pixel/i);
  });
});

describe("formatAcceptedAt", () => {
  test("is in UTC", () => {
    expect(formatAcceptedAt("2026-12-31T23:30:00.000Z")).toBe("31 Dec 2026, 23:30 UTC");
  });
});

describe("sendAgreementCopy", () => {
  test("sends one email per address, from legal@, with the attachment", async () => {
    const sent: Sent[] = [];
    const ok = await sendAgreementCopy(
      { record, legalCompanyName: "Acme", to: ["host@example.test", "HOST@example.test", "signer@example.test"] },
      { getClient: fakeClient(sent), loadCopy: async () => "<p>text</p>" },
    );
    expect(ok).toBe(true);
    expect(sent.map((m) => m.to?.[0])).toEqual(["host@example.test", "signer@example.test"]);
    expect(String(sent[0]!.from?.[0])).toMatch(/^OpenBookings Legal <legal@/);
    expect(sent[0]!.attach?.[0]).toMatchObject({ filename: "host-agreement-v1.6.html", contentType: "text/html" });
  });

  test("never throws: a failed send or a missing copy is logged and reported", async () => {
    const errors: unknown[] = [];
    const log = (_m: string, d: unknown) => errors.push(d);
    expect(
      await sendAgreementCopy({ record, legalCompanyName: "Acme", to: ["a@example.test"] }, { loadCopy: async () => null, log }),
    ).toBe(false);
    expect(
      await sendAgreementCopy(
        { record, legalCompanyName: "Acme", to: ["a@example.test"] },
        {
          loadCopy: async () => "<p>text</p>",
          getClient: () => {
            throw new Error("no transport");
          },
          log,
        },
      ),
    ).toBe(false);
    expect(errors).toHaveLength(2);
  });
});
