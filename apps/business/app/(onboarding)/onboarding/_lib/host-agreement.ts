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
  /** The hash of the accepted text, when it came from the database. */
  contentHash?: string;
  /** `upcoming`: accepted before it took effect, next to the version in force. */
  kind?: "signup" | "upcoming";
  /** When an upcoming version takes effect. */
  effectiveAt?: string;
}

/** A version of the Host Agreement a new host accepts. */
export interface AgreementVersion {
  /** `host-agreement@1.12`, as the acceptance stores it. */
  docId: string;
  version: string;
  /** Where its text is read. Null: nowhere, so nobody can accept it. */
  documentUrl: string | null;
  contentHash: string | null;
}

/** What a new host accepts now: the version in force, and the one announced to replace it. */
export interface Agreements {
  current: AgreementVersion;
  upcoming: (AgreementVersion & { effectiveAt: Date; summary: string }) | null;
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
  /** Accepted before they took effect, by docId: none of them replaces another. */
  upcomingAgreements?: Record<string, LegalSignatureRecord>;
}

/** Every acceptance of a version of the Host Agreement in the legal step. */
export function acceptances(legal: HostAgreementState | undefined): LegalSignatureRecord[] {
  return [legal?.hostAgreement, ...Object.values(legal?.upcomingAgreements ?? {})].filter((r) => r?.docId !== undefined) as LegalSignatureRecord[];
}

/** The acceptance of `version`, also one given before it took effect. */
export function acceptanceOf(legal: HostAgreementState | undefined, version: AgreementVersion | null): LegalSignatureRecord | undefined {
  return version ? acceptances(legal).find((r) => r.docId === version.docId) : undefined;
}

/** Nothing is left to accept. */
export function allAccepted(legal: HostAgreementState | undefined, { current, upcoming }: Agreements): boolean {
  return Boolean(acceptanceOf(legal, current) && (!upcoming || acceptanceOf(legal, upcoming)));
}

export type HostAgreementDecision<T extends HostAgreementState> =
  | { kind: "already-signed"; record: LegalSignatureRecord }
  | { kind: "unavailable" }
  | { kind: "outdated" }
  | { kind: "sign"; data: T; record: LegalSignatureRecord };

/**
 * What accepting `docId`, the version on the page, does to the legal step.
 *
 * - Not a version to accept now: nothing. The page was opened before another
 *   one was announced or took effect. Nor the upcoming one before the current.
 * - Already accepted: nothing changes. The record is final; a second click (or
 *   a second signer) must not move its date, IP or the name it was accepted
 *   under.
 * - No published text (`documentUrl` null): nothing is recorded.
 * - Otherwise a new record, naming who accepted it, for which company, and how.
 */
export function decideHostAgreementSignature<T extends HostAgreementState>(
  legal: T,
  agreements: Agreements,
  input: { docId: string; signer: AgreementSigner; ip: string; now: Date },
): HostAgreementDecision<T> {
  const upcoming = agreements.upcoming?.docId === input.docId ? agreements.upcoming : null;
  const target = upcoming ?? (agreements.current.docId === input.docId ? agreements.current : null);
  if (!target) return { kind: "outdated" };
  const already = acceptanceOf(legal, target);
  if (already) return { kind: "already-signed", record: already };
  if (upcoming && !acceptanceOf(legal, agreements.current)) return { kind: "outdated" };
  if (!target.documentUrl) return { kind: "unavailable" };

  const record: LegalSignatureRecord = {
    signedAt: input.now.toISOString(),
    signerIp: input.ip,
    docId: target.docId,
    version: target.version,
    documentUrl: target.documentUrl,
    signerName: input.signer.name,
    signerRole: input.signer.role,
    signerEmail: input.signer.email,
    signedVia: input.signer.via,
    legalCompanyName: input.signer.legalCompanyName,
    kind: upcoming ? "upcoming" : "signup",
    ...(target.contentHash && { contentHash: target.contentHash }),
    ...(upcoming && { effectiveAt: upcoming.effectiveAt.toISOString() }),
  };
  const data = upcoming
    ? { ...legal, upcomingAgreements: { ...legal.upcomingAgreements, [target.docId]: record } }
    : { ...legal, hostAgreement: record };
  return { kind: "sign", data, record };
}
