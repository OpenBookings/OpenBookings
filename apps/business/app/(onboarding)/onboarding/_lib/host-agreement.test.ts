import { describe, expect, test } from "bun:test";
import { AGREEMENT, NEWER_AGREEMENT } from "@/lib/onboarding/example-agreement";
import {
  decideHostAgreementSignature,
  isCurrentHostAgreement,
  type AgreementSigner,
  type HostAgreementState,
} from "./host-agreement";

const signer: AgreementSigner = {
  name: "Jane Doe",
  role: "Director",
  email: "jane@example.test",
  via: "self",
  legalCompanyName: "Acme Hotels BV",
};
const now = new Date("2026-11-16T10:00:00.000Z");
const input = { signer, ip: "203.0.113.7", now, agreement: AGREEMENT };

describe("decideHostAgreementSignature", () => {
  test("a first acceptance stores the version, doc id, URL, time, IP, and who accepted for whom and how", () => {
    const d = decideHostAgreementSignature({} as HostAgreementState, input);
    expect(d.kind).toBe("sign");
    if (d.kind !== "sign") return;
    expect(d.record).toEqual({
      signedAt: now.toISOString(),
      signerIp: "203.0.113.7",
      docId: AGREEMENT.docId,
      version: AGREEMENT.version,
      documentUrl: AGREEMENT.url,
      signerName: "Jane Doe",
      signerRole: "Director",
      signerEmail: "jane@example.test",
      signedVia: "self",
      legalCompanyName: "Acme Hotels BV",
    });
    expect(d.data).toEqual({ hostAgreement: d.record });
    expect(isCurrentHostAgreement(d.data.hostAgreement, AGREEMENT)).toBe(true);
  });

  test("someone the host asked is recorded as accepting through a link", () => {
    const d = decideHostAgreementSignature({} as HostAgreementState, {
      ...input,
      signer: { ...signer, name: "Piet", email: "piet@example.test", via: "link" },
    });
    expect(d.kind === "sign" && d.record).toMatchObject({ signerName: "Piet", signerEmail: "piet@example.test", signedVia: "link" });
  });

  test("the rest of the legal step is kept", () => {
    const legal: HostAgreementState & { ratesInclusive: { signedAt: string; signerIp: string } } = {
      ratesInclusive: { signedAt: "2026-01-01T00:00:00.000Z", signerIp: "x" },
    };
    const d = decideHostAgreementSignature(legal, input);
    expect(d.kind === "sign" && d.data.ratesInclusive).toEqual(legal.ratesInclusive);
  });

  test("accepting the same version again changes nothing", () => {
    const first = decideHostAgreementSignature({} as HostAgreementState, input);
    if (first.kind !== "sign") throw new Error("expected sign");

    const again = decideHostAgreementSignature(first.data, {
      ...input,
      signer: { ...signer, name: "Someone Else", via: "link" },
      ip: "198.51.100.1",
      now: new Date("2026-12-01T00:00:00.000Z"),
    });
    expect(again).toEqual({ kind: "already-signed", record: first.record });
  });

  test("an older version can be replaced by the current one", () => {
    const legal: HostAgreementState = {
      hostAgreement: {
        signedAt: "2026-01-01T00:00:00.000Z",
        signerIp: "198.51.100.1",
        docId: "host-agreement@1.1",
        version: "1.1",
        documentUrl: "https://example.test/v1.1",
      },
    };
    expect(isCurrentHostAgreement(legal.hostAgreement, AGREEMENT)).toBe(false);
    const d = decideHostAgreementSignature(legal, input);
    expect(d.kind).toBe("sign");
    if (d.kind === "sign") expect(d.record.docId).toBe(AGREEMENT.docId);
  });

  test("a legacy unversioned record does not count as accepting", () => {
    const legal = { hostAgreement: { signedAt: "2026-01-01T00:00:00.000Z", signerIp: "x" } };
    expect(isCurrentHostAgreement(legal.hostAgreement, AGREEMENT)).toBe(false);
    expect(decideHostAgreementSignature(legal, input).kind).toBe("sign");
  });

  test("nothing is recorded while no text is published", () => {
    expect(decideHostAgreementSignature({} as HostAgreementState, { ...input, agreement: null })).toEqual({
      kind: "unavailable",
    });
  });
});

describe("isCurrentHostAgreement", () => {
  test("an earlier acceptance still counts when the legal site can't be reached", () => {
    expect(isCurrentHostAgreement({ signedAt: "", signerIp: "", docId: AGREEMENT.docId }, null)).toBe(true);
    expect(isCurrentHostAgreement(undefined, null)).toBe(false);
  });

  test("a newer version has to be accepted again", () => {
    expect(isCurrentHostAgreement({ signedAt: "", signerIp: "", docId: AGREEMENT.docId }, NEWER_AGREEMENT)).toBe(false);
  });
});
