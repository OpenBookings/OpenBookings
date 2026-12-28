import type { InForce } from "@openbookings/site-config/legal";

/** Shown when there is no text to accept: none is in force, or the legal site can't be reached. */
export const AGREEMENT_UNAVAILABLE = "The Host Agreement can't be accepted right now. Try again in a little while.";

/**
 * One accepted legal document, as kept in `host_onboarding.step_data` until
 * the organisation is provisioned (then org_consent and audit_log hold it).
 */
export interface LegalSignatureRecord {
  signedAt: string;
  signerIp: string;
  /** e.g. `host-agreement@1.2`. Absent on records made before versioning. */
  docId?: string;
  version?: string;
  /** Where the accepted text was published at the time. */
  documentUrl?: string;
  downloadedAt?: string;
  downloadedFilename?: string;
  /**
   * Who accepted, for whom and how (from 2026-12; older records have none and
   * name the signer in the old legal step's fields). `self`: the host who
   * runs onboarding; `link`: someone the host asked, through a personal link.
   */
  signerName?: string;
  signerRole?: string;
  signerEmail?: string;
  signedVia?: "self" | "link";
  /** The company the acceptance was given for. */
  legalCompanyName?: string;
}

/** A record made now: it always says which version, and where its text is. */
export type NewAgreementRecord = LegalSignatureRecord & Required<Pick<LegalSignatureRecord, "docId" | "version" | "documentUrl">>;

/** The person accepting and the company they accept for. Never taken from the browser. */
export interface AgreementSigner {
  name: string;
  role: string;
  email: string;
  via: "self" | "link";
  legalCompanyName: string;
}

/** The parts of the legal step this module reads and writes. */
export interface HostAgreementState {
  hostAgreement?: LegalSignatureRecord;
}

/**
 * Whether `record` accepts the Host Agreement version in force now. When that
 * can't be told (`current` null), any earlier acceptance counts: a legal site
 * that is down must not hold up a host who already accepted.
 */
export function isCurrentHostAgreement(record: LegalSignatureRecord | undefined, current: InForce | null): boolean {
  return current ? record?.docId === current.docId : !!record?.docId;
}

export type HostAgreementDecision<T extends HostAgreementState> =
  | { kind: "already-signed"; record: LegalSignatureRecord }
  | { kind: "unavailable" }
  | { kind: "sign"; data: T; record: NewAgreementRecord };

/**
 * What accepting the Host Agreement does to the legal step.
 *
 * - No published text (`agreement` null): nothing is recorded.
 * - The current version is already accepted: nothing changes. The record is
 *   final; a second click (or a second signer) must not move its date, IP or
 *   the name it was accepted under.
 * - Otherwise (never accepted, or an older version): a new record for the
 *   current version, naming who accepted it, for which company, and how.
 */
export function decideHostAgreementSignature<T extends HostAgreementState>(
  legal: T,
  input: { signer: AgreementSigner; ip: string; now: Date; agreement: InForce | null },
): HostAgreementDecision<T> {
  if (isCurrentHostAgreement(legal.hostAgreement, input.agreement)) {
    return { kind: "already-signed", record: legal.hostAgreement! };
  }
  if (!input.agreement) return { kind: "unavailable" };

  const record: NewAgreementRecord = {
    signedAt: input.now.toISOString(),
    signerIp: input.ip,
    docId: input.agreement.docId,
    version: input.agreement.version,
    documentUrl: input.agreement.url,
    signerName: input.signer.name,
    signerRole: input.signer.role,
    signerEmail: input.signer.email,
    signedVia: input.signer.via,
    legalCompanyName: input.signer.legalCompanyName,
  };
  return { kind: "sign", data: { ...legal, hostAgreement: record }, record };
}
