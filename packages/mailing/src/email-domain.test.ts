import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { createSocket, type Socket } from "node:dgram";
import { dnsLookup, emailDomainAcceptsMail, type DomainLookup } from "./email-domain";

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

/**
 * The real resolver against a small DNS server, because Bun and Node name the
 * same answers differently (see noneFound). The first label says what the
 * server answers; anything else, gmail.com included, has a mail server.
 */
describe("dnsLookup", () => {
  const MX = 15;
  const RCODES: Record<string, number> = { servfail: 2, nxdomain: 3, refused: 5 };
  const record = (type: number, data: number[]) => [0xc0, 12, 0, type, 0, 1, 0, 0, 0, 60, 0, data.length, ...data];
  const answers: Record<string, (type: number) => number[] | null> = {
    empty: () => null,
    nullmx: (type) => (type === MX ? record(MX, [0, 0, 0]) : null),
    ipv4: (type) => (type === 1 ? record(1, [192, 0, 2, 1]) : null),
    ipv6: (type) => (type === 28 ? record(28, Array(16).fill(1)) : null),
  };
  // Preference 10, then "mx" followed by the name asked for.
  const mailServer = (type: number) => (type === MX ? record(MX, [0, 10, 2, 109, 120, 0xc0, 12]) : null);

  let server: Socket;
  let lookup: DomainLookup;
  beforeAll(async () => {
    server = createSocket("udp4");
    server.on("message", (query, from) => {
      let end = 12;
      while (query[end] !== 0) end += query[end]! + 1;
      const label = query.toString("latin1", 13, 13 + query[12]!);
      const answer = label in RCODES ? null : (answers[label] ?? mailServer)(query.readUInt16BE(end + 1));
      const header = [query[0]!, query[1]!, 0x81, 0x80 | (RCODES[label] ?? 0), 0, 1, 0, answer ? 1 : 0, 0, 0, 0, 0];
      server.send(Buffer.from([...header, ...query.subarray(12, end + 5), ...(answer ?? [])]), from.port, from.address);
    });
    await new Promise<void>((ready) => server.bind(0, "127.0.0.1", ready));
    lookup = dnsLookup([`127.0.0.1:${server.address().port}`]);
  });
  afterAll(() => server.close());

  for (const [label, passes] of [
    ["hotel", true],
    ["ipv4", true],
    ["ipv6", true],
    ["servfail", true],
    ["refused", true],
    ["nxdomain", false],
    ["empty", false],
    ["nullmx", false],
  ] as const) {
    test(`${label}: ${passes ? "passes" : "is refused"}`, async () => {
      expect(await emailDomainAcceptsMail(`jan@${label}.example`, { lookup })).toBe(passes);
    });
  }
});
