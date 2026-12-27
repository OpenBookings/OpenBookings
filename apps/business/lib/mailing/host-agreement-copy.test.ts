import { describe, expect, test } from "bun:test";
import { AGREEMENT } from "@/lib/onboarding/example-agreement";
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
  version: "2.0",
  documentUrl: AGREEMENT.url,
  signerName: "Jane <b>de Vries</b>",
  signerRole: "General manager",
  signerEmail: "jane@example.test",
  signedVia: "self",
};
const input = { record, legalCompanyName: `De "Gouden" Leeuw <Hotels> B.V.`, copyHtml: "<!doctype html><p>Full text</p>" };

describe("renderAgreementCopy", () => {
  test("the subject names the version and the company", async () => {
    expect((await renderAgreementCopy(input, "https://b.example.test")).subject).toBe(
      `Your copy of the Host Agreement 2.0 for De "Gouden" Leeuw <Hotels> B.V.`,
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
    expect(html).toContain(AGREEMENT.url);
  });

  test("the full text is attached as an HTML file named after the version", async () => {
    const { attachment } = await renderAgreementCopy(input);
    expect(attachment!.filename).toBe("host-agreement-v2.0.html");
    expect(attachment!.contentType).toBe("text/html");
    expect(Buffer.from(attachment!.content, "base64").toString("utf8")).toBe(input.copyHtml);
  });

  test("someone who accepted through a link is told so", async () => {
    const { html } = await renderAgreementCopy({ ...input, record: { ...record, signedVia: "link" } }, "https://b.example.test");
    expect(html).toContain("Through a personal link the host sent");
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
  const send = { record, legalCompanyName: "Acme", to: ["host@example.test"], copyUrl: AGREEMENT.copyUrl };
  const answers = (...statuses: number[]) => {
    const asked: string[] = [];
    const fetch = (async (url: string) => {
      asked.push(url);
      return new Response("<p>text</p>", { status: statuses[asked.length - 1] });
    }) as unknown as typeof globalThis.fetch;
    return { fetch, asked };
  };

  test("sends one email per address, from legal@, with the text attached", async () => {
    const sent: Sent[] = [];
    const { fetch, asked } = answers(200);
    const to = ["host@example.test", "HOST@example.test", "signer@example.test"];
    expect(await sendAgreementCopy({ ...send, to }, { getClient: fakeClient(sent), fetch })).toBe(true);
    expect(asked).toEqual([AGREEMENT.copyUrl!]);
    expect(sent.map((m) => m.to?.[0])).toEqual(["host@example.test", "signer@example.test"]);
    expect(String(sent[0]!.from?.[0])).toMatch(/^OpenBookings Legal <legal@/);
    expect(sent[0]!.attach?.[0]).toMatchObject({
      filename: "host-agreement-v2.0.html",
      contentType: "text/html",
      content: Buffer.from("<p>text</p>").toString("base64"),
    });
  });

  test("a failed fetch is tried once more", async () => {
    const sent: Sent[] = [];
    const { fetch, asked } = answers(503, 200);
    await sendAgreementCopy(send, { getClient: fakeClient(sent), fetch });
    expect(asked).toHaveLength(2);
    expect(sent[0]!.attach).toBeDefined();
  });

  test("when the copy can't be fetched twice, the email still goes out with a link", async () => {
    const sent: Sent[] = [];
    const errors: unknown[] = [];
    const { fetch, asked } = answers(503, 503);
    expect(await sendAgreementCopy(send, { getClient: fakeClient(sent), fetch, log: (_m, d) => errors.push(d) })).toBe(true);
    expect(asked).toHaveLength(2);
    expect(sent[0]!.attach).toBeUndefined();
    expect(String(sent[0]!.html?.[0])).toContain(AGREEMENT.url);
    expect(String(sent[0]!.html?.[0])).not.toContain("attached");
    expect(errors).toHaveLength(1);
  });

  test("an operator's own agreement is linked, and nothing is fetched", async () => {
    const sent: Sent[] = [];
    const { fetch, asked } = answers();
    expect(await sendAgreementCopy({ ...send, copyUrl: null }, { getClient: fakeClient(sent), fetch })).toBe(true);
    expect(asked).toEqual([]);
    expect(sent[0]!.attach).toBeUndefined();
  });

  test("never throws: a failed send is logged and reported", async () => {
    const errors: unknown[] = [];
    const getClient = () => {
      throw new Error("no transport");
    };
    expect(await sendAgreementCopy(send, { getClient, fetch: answers(200).fetch, log: (_m, d) => errors.push(d) })).toBe(false);
    expect(errors).toHaveLength(1);
  });
});
