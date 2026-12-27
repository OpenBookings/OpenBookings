import { afterEach, describe, expect, test } from "bun:test";
import { emailDomainAcceptsMail, type DomainLookup } from "./email-domain";

const DNS: Record<string, { mx?: string[]; addresses?: string[] }> = {
  "gmail.com": { mx: ["gmail-smtp-in.l.google.com"] },
  "hotel.example": { mx: ["mail.hotel.example"] },
  "address-only.example": { addresses: ["192.0.2.1"] },
  "null-mx.example": { mx: [""], addresses: ["192.0.2.1"] },
  "null-mx-dot.example": { mx: ["."] },
  "empty.example": {},
  "xn--bcher-kva.example": { mx: ["mail.example"] },
};

const lookup: DomainLookup = {
  mx: async (domain) => DNS[domain]?.mx ?? [],
  addresses: async (domain) => DNS[domain]?.addresses ?? [],
};
const accepts = (email: string, using: DomainLookup = lookup) => emailDomainAcceptsMail(email, { lookup: using });

describe("emailDomainAcceptsMail", () => {
  test("a domain with a mail server, or only an address record, passes", async () => {
    expect(await accepts("jan@hotel.example")).toBe(true);
    expect(await accepts("jan@HOTEL.example ")).toBe(true);
    expect(await accepts("jan@address-only.example")).toBe(true);
    expect(await accepts("jan@bücher.example")).toBe(true);
  });

  test("a domain that doesn't exist or takes no mail is refused", async () => {
    expect(await accepts("jan@gmail.con")).toBe(false);
    expect(await accepts("jan@empty.example")).toBe(false);
    expect(await accepts("jan@null-mx.example")).toBe(false);
    expect(await accepts("jan@null-mx-dot.example")).toBe(false);
    expect(await accepts("jan@")).toBe(false);
  });

  test("a resolver that finds nothing at all refuses nobody", async () => {
    const broken: DomainLookup = { mx: async () => [], addresses: async () => [] };
    expect(await accepts("jan@gmail.con", broken)).toBe(true);
  });

  test("an error or no answer passes", async () => {
    const failing = async () => {
      throw Object.assign(new Error("queryMx ESERVFAIL"), { code: "ESERVFAIL" });
    };
    expect(await accepts("jan@gmail.con", { mx: failing, addresses: failing })).toBe(true);
    expect(await accepts("jan@gmail.con", { ...lookup, addresses: failing })).toBe(true);
    const silent: DomainLookup = { mx: () => new Promise(() => {}), addresses: async () => [] };
    expect(await emailDomainAcceptsMail("jan@gmail.con", { lookup: silent, timeoutMs: 20 })).toBe(true);
  });

  describe("with EMAIL_TRANSPORT=console", () => {
    const before = process.env.EMAIL_TRANSPORT;
    afterEach(() => {
      if (before === undefined) delete process.env.EMAIL_TRANSPORT;
      else process.env.EMAIL_TRANSPORT = before;
    });
    test("nothing is sent, so the test accounts' domains pass", async () => {
      process.env.EMAIL_TRANSPORT = "console";
      expect(await emailDomainAcceptsMail("owner@openbookings.test")).toBe(true);
    });
  });
});
