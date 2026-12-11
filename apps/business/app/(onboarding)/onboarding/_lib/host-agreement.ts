import { HOST_AGREEMENT_DOC_ID, HOST_AGREEMENT_VERSION } from "@openbookings/authz/host-agreement";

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

/** Whether `record` accepts the Host Agreement version in force now. */
export function isCurrentHostAgreement(record: LegalSignatureRecord | undefined): boolean {
  return record?.docId === HOST_AGREEMENT_DOC_ID;
}

export type HostAgreementDecision<T extends HostAgreementState> =
  | { kind: "already-signed"; record: LegalSignatureRecord }
  | { kind: "unavailable" }
  | { kind: "sign"; data: T; record: LegalSignatureRecord };

/**
 * What accepting the Host Agreement does to the legal step.
 *
 * - No published text (`documentUrl` null): nothing is recorded.
 * - The current version is already accepted: nothing changes. The record is
 *   final; a second click (or a second signer) must not move its date, IP or
 *   the name it was accepted under.
 * - Otherwise (never accepted, or an older version): a new record for the
 *   current version, naming who accepted it, for which company, and how.
 */
export function decideHostAgreementSignature<T extends HostAgreementState>(
  legal: T,
  input: { signer: AgreementSigner; ip: string; now: Date; documentUrl: string | null },
): HostAgreementDecision<T> {
  if (isCurrentHostAgreement(legal.hostAgreement)) {
    return { kind: "already-signed", record: legal.hostAgreement! };
  }
  if (!input.documentUrl) return { kind: "unavailable" };

  const record: LegalSignatureRecord = {
    signedAt: input.now.toISOString(),
    signerIp: input.ip,
    docId: HOST_AGREEMENT_DOC_ID,
    version: HOST_AGREEMENT_VERSION,
    documentUrl: input.documentUrl,
    signerName: input.signer.name,
    signerRole: input.signer.role,
    signerEmail: input.signer.email,
    signedVia: input.signer.via,
    legalCompanyName: input.signer.legalCompanyName,
  };
  return { kind: "sign", data: { ...legal, hostAgreement: record }, record };
}
