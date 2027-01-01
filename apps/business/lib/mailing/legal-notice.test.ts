import { describe, expect, test } from "bun:test";
import { NoticeRefusedError, type Notice, type NoticeVersion } from "@openbookings/legal/admin";
import { ConflictError, ValidationError } from "@openbookings/mailing";
import { legalNoticeMailer, renderLegalNotice } from "./legal-notice";

const urls = { web: "https://web.example.test", business: "https://business.example.test" };
const host: NoticeVersion = { document: "host-agreement", version: "1.13", summary: "Commission goes to <5%>.\nPayouts stay weekly.", title: "Host Agreement", markdown: "Full text" };
const privacy: NoticeVersion = { document: "host-privacy", version: "2027-03-01", summary: "A new vendor.", title: "Privacy notice for hosts", markdown: "Full text" };
const terms: NoticeVersion = { document: "terms", version: "2027-03-01", summary: "Reviews stay open longer.", title: "Terms of Service", markdown: "Full text" };
const notice = (change: Partial<Notice> = {}): Notice => ({
  id: "7d0b3a52-0000-4000-8000-000000000001",
  email: "owner@example.test",
  event: "announced",
  changeType: "material",
  explanation: null,
  effectiveAt: new Date("2027-02-28T23:00:00Z"),
  versions: [host],
  ...change,
});
/** What someone reads: no tags, entities as they show. */
const read = (html: string) => html.replace(/<style[\s\S]*?<\/style>|<[^>]+>/g, " ").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&#x27;", "'").replaceAll("&amp;", "&").replace(/\s+/g, " ");

describe("the notice email", () => {
  test("says what changed, when exactly, and that a host can end the agreement before then", async () => {
    const mail = await renderLegalNotice(notice(), urls);
    expect(mail.subject).toBe("Changes to our Host Agreement from 1 March 2027");
    const text = read(mail.html);
    expect(text).toContain("Commission goes to <5%>.");
    expect(text).toContain("Payouts stay weekly.");
    expect(text).toContain("1 March 2027, 00:00 (Amsterdam)");
    expect(text).toContain("You can end the agreement before that date");
    expect(text).toContain("legal@openbookings.co");
    expect(mail.html).toContain('href="https://business.example.test/legal/host-agreement/v/1.13"');
    expect(mail.attachments).toEqual(["host-agreement-1.13.pdf"]);
  });

  test("opens with a picture, also when the change is off", async () => {
    process.env.EMAIL_PICTURES_URL = "https://cdn.example.test/art";
    try {
      expect((await renderLegalNotice(notice(), urls)).html).toContain("https://cdn.example.test/art/terms-changing.jpg");
      expect((await renderLegalNotice(notice({ event: "withdrawn" }), urls)).html).toContain("https://cdn.example.test/art/terms-unchanged.jpg");
    } finally {
      delete process.env.EMAIL_PICTURES_URL;
    }
  });

  test("one email for two documents, each with its own changes, page and file", async () => {
    const mail = await renderLegalNotice(notice({ versions: [host, privacy] }), urls);
    expect(mail.subject).toBe("Changes to our Host Agreement and Privacy notice for hosts from 1 March 2027");
    expect(read(mail.html)).toContain("A new vendor.");
    expect(mail.html).toContain('href="https://business.example.test/legal/host-privacy/v/2027-03-01"');
    expect(mail.attachments).toEqual(["host-agreement-1.13.pdf", "host-privacy-2027-03-01.pdf"]);
  });

  test("a guest reads what their Terms promise, and goes to the guest site", async () => {
    const mail = await renderLegalNotice(notice({ versions: [terms] }), urls);
    expect(mail.html).toContain('href="https://web.example.test/legal/en/terms/v/2027-03-01"');
    const text = read(mail.html);
    expect(text).toContain("Bookings you already made keep the Terms they were made under.");
    expect(text).toContain("you can delete your account before that date");
    expect(text).not.toContain("end the agreement");
  });

  test("an urgent change says why", async () => {
    expect(read((await renderLegalNotice(notice({ changeType: "urgent", explanation: "A data breach at a vendor." }), urls)).html)).toContain("A data breach at a vendor.");
  });

  test("a new date, and a change that doesn't happen", async () => {
    const later = await renderLegalNotice(notice({ event: "postponed" }), urls);
    expect(later.subject).toBe("New date for the changes to our Host Agreement: 1 March 2027");
    expect(read(later.html)).toContain("You can end the agreement before that date");
    const off = await renderLegalNotice(notice({ event: "withdrawn" }), urls);
    expect(off.subject).toBe("The changes to our Host Agreement are off");
    expect(read(off.html)).toContain("The version you have now stays in force.");
    expect(read(off.html)).not.toContain("end the agreement");
    expect(off.attachments).toEqual([]);
  });
});

describe("sending it", () => {
  type Sent = Record<string, unknown[]>;
  function client(send: (fields: Sent, options: unknown) => Promise<{ message_id: string }>) {
    const builder = (fields: Sent): unknown =>
      new Proxy(
        {},
        {
          get: (_t, prop) =>
            prop === "then" ? undefined : prop === "send" ? (options: unknown) => send(fields, options) : (...args: unknown[]) => builder({ ...fields, [`${String(prop)}${String(prop) in fields ? "+" : ""}`]: args }),
        },
      );
    return () => builder({}) as never;
  }

  test("from legal, under the notice's own key, with its id for the webhook and the text as a PDF", async () => {
    const calls: [Sent, unknown][] = [];
    const send = legalNoticeMailer(urls, client(async (fields, options) => (calls.push([fields, options]), { message_id: "m-1" })));
    expect(await send(notice())).toBe("m-1");
    const [fields, options] = calls[0]!;
    expect(fields).toMatchObject({ to: ["owner@example.test"], metadata: [{ legal_notice: notice().id }] });
    expect(String(fields.from)).toContain("legal@");
    expect(options).toEqual({ idempotencyKey: notice().id });
    const [file] = fields.attach as [{ filename: string; content: string; contentType: string }];
    expect(file).toMatchObject({ filename: "host-agreement-1.13.pdf", contentType: "application/pdf" });
    expect(Buffer.from(file.content, "base64").subarray(0, 5).toString()).toBe("%PDF-");
  });

  test("the same notice is the same email, byte for byte", async () => {
    const calls: Sent[] = [];
    const make = () => legalNoticeMailer(urls, client(async (fields) => (calls.push(fields), { message_id: "m" })));
    await make()(notice());
    await make()(notice());
    expect(calls[0]).toEqual(calls[1]!);
  });

  const conflict = (reason: string) => new ConflictError({ status: 409, message: "x", code: "IDEMPOTENCY_CONFLICT", details: { reason }, body: {} } as never);

  test("a key that was used for another version of this email means it went out already", async () => {
    expect(await legalNoticeMailer(urls, client(async () => Promise.reject(conflict("invalid_idempotent_request"))))(notice())).toBeNull();
  });

  test("an email Lettermint won't take is not tried again", async () => {
    const refused = new ValidationError({ status: 422, message: "Invalid address", body: {} } as never);
    await expect(legalNoticeMailer(urls, client(async () => Promise.reject(refused)))(notice())).rejects.toBeInstanceOf(NoticeRefusedError);
  });

  test("any other refusal is tried again later", async () => {
    await expect(legalNoticeMailer(urls, client(async () => Promise.reject(conflict("concurrent_idempotent_requests"))))(notice())).rejects.toThrow();
  });
});
