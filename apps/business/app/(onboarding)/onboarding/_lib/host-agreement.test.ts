import { describe, expect, test } from "bun:test";
import { HOST_AGREEMENT_DOC_ID, HOST_AGREEMENT_VERSION } from "@openbookings/authz/host-agreement";
import {
  decideHostAgreementSignature,
  acceptanceOf,
  type Agreements,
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
const URL_ = "https://example.test/host-agreement-v1.2";
const now = new Date("2026-11-16T10:00:00.000Z");
const agreements: Agreements = {
  current: { docId: HOST_AGREEMENT_DOC_ID, version: HOST_AGREEMENT_VERSION, documentUrl: URL_, contentHash: null },
  upcoming: null,
};
const input = { docId: HOST_AGREEMENT_DOC_ID, signer, ip: "203.0.113.7", now };

describe("decideHostAgreementSignature", () => {
  test("a first acceptance stores the version, doc id, URL, time, IP, and who accepted for whom and how", () => {
    const d = decideHostAgreementSignature({} as HostAgreementState, agreements, input);
    expect(d.kind).toBe("sign");
    if (d.kind !== "sign") return;
    expect(d.record).toEqual({
      signedAt: now.toISOString(),
      signerIp: "203.0.113.7",
      docId: HOST_AGREEMENT_DOC_ID,
      version: HOST_AGREEMENT_VERSION,
      documentUrl: URL_,
      signerName: "Jane Doe",
      signerRole: "Director",
      signerEmail: "jane@example.test",
      signedVia: "self",
      legalCompanyName: "Acme Hotels BV",
      kind: "signup",
    });
    expect(d.data).toEqual({ hostAgreement: d.record });
    expect(acceptanceOf(d.data, agreements.current)).toEqual(d.record);
  });

  test("someone the host asked is recorded as accepting through a link", () => {
    const d = decideHostAgreementSignature({} as HostAgreementState, agreements, {
      ...input,
      signer: { ...signer, name: "Piet", email: "piet@example.test", via: "link" },
    });
    expect(d.kind === "sign" && d.record).toMatchObject({ signerName: "Piet", signerEmail: "piet@example.test", signedVia: "link" });
  });

  test("the rest of the legal step is kept", () => {
    const legal: HostAgreementState & { ratesInclusive: { signedAt: string; signerIp: string } } = {
      ratesInclusive: { signedAt: "2026-01-01T00:00:00.000Z", signerIp: "x" },
    };
    const d = decideHostAgreementSignature(legal, agreements, input);
    expect(d.kind === "sign" && d.data.ratesInclusive).toEqual(legal.ratesInclusive);
  });

  test("accepting the same version again changes nothing", () => {
    const first = decideHostAgreementSignature({} as HostAgreementState, agreements, input);
    if (first.kind !== "sign") throw new Error("expected sign");

    const again = decideHostAgreementSignature(first.data, agreements, {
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
    expect(acceptanceOf(legal, agreements.current)).toBeUndefined();
    const d = decideHostAgreementSignature(legal, agreements, input);
    expect(d.kind).toBe("sign");
    if (d.kind === "sign") expect(d.record.docId).toBe(HOST_AGREEMENT_DOC_ID);
  });

  test("a legacy unversioned record does not count as accepting", () => {
    const legal = { hostAgreement: { signedAt: "2026-01-01T00:00:00.000Z", signerIp: "x" } };
    expect(acceptanceOf(legal, agreements.current)).toBeUndefined();
    expect(decideHostAgreementSignature(legal, agreements, input).kind).toBe("sign");
  });

  test("nothing is recorded while no text is published", () => {
    expect(decideHostAgreementSignature({} as HostAgreementState, { ...agreements, current: { ...agreements.current, documentUrl: null } }, input)).toEqual({
      kind: "unavailable",
    });
  });
});
