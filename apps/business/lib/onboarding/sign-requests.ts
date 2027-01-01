import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { SIGN_REQUEST_TTL_DAYS } from "@openbookings/authz/host-onboarding";
import { UNDELIVERABLE_EMAIL } from "@openbookings/mailing/email-domain";
import type { Queryable } from "@openbookings/db";
import { allAccepted, decideHostAgreementSignature, type LegalSignatureRecord } from "@/app/(onboarding)/onboarding/_lib/host-agreement";
import { deriveProgress } from "@/app/(onboarding)/onboarding/_lib/progress";
import {
  companyData,
  type LegalNBoringData,
  type OnboardingStepData,
} from "@/app/(onboarding)/onboarding/_lib/step-data";
import { writeAgreementRecord } from "./agreement-record";
import { agreementsToAccept } from "./agreements";

/**
 * "Someone else signs" (Q3): a host asks the person who may sign for the
 * company to accept the Host Agreement, through a personal link.
 *
 * - One open request per host (`host_agreement_sign_requests`); a new request
 *   replaces the old one, so the old link stops working.
 * - Only the sha256 of the token is stored; the raw token is in the email
 *   alone. Resending therefore issues a new token.
 * - Accepting writes the acceptance into the host's wizard row exactly like
 *   the host accepting themselves (same record, same WHERE guard), with the
 *   signer's own name, role and email and `signedVia: "link"`. The request is
 *   deleted on acceptance, and when it expires (SIGN_REQUEST_TTL_DAYS).
 *
 * Every function takes its database and mail as deps, so the rules can be
 * tested against Postgres without sending anything.
 */

export const SIGN_REQUEST_TTL_MS = SIGN_REQUEST_TTL_DAYS * 24 * 60 * 60 * 1000;
/** A resend waits this long after the last email. */
export const RESEND_INTERVAL_MS = 10 * 60 * 1000;
/** And no more than this many emails per request a day (the first one included). */
export const MAX_SENDS_PER_DAY = 5;

export function hashSignToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** 32 random bytes, base64url: the token in the link. */
export function newSignToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashSignToken(token) };
}

/** A token as it can appear in a link; anything else is not looked up. */
export function isWellFormedToken(token: unknown): token is string {
  return typeof token === "string" && /^[A-Za-z0-9_-]{43}$/.test(token);
}

const MULTILINE = /[\p{Cc}\u2028\u2029]/u;
const personLine = (label: string) =>
  z
    .string({ error: `${label} is required` })
    .trim()
    .min(1, `${label} is required`)
    .max(200, `Keep ${label.toLowerCase()} under 200 characters`)
    .refine((v) => !MULTILINE.test(v), `${label} must be a single line`);

/** Who the host asks: name, role and email. */
export const signerSchema = z.object({
  name: personLine("Name"),
  role: personLine("Role"),
  email: z.string().trim().max(320).pipe(z.email("Enter a valid email address")),
});
export type SignerInput = z.infer<typeof signerSchema>;

export type SignRequestMailer = {
  /** The request itself, to the signer. */
  request: (input: {
    to: string;
    token: string;
    hostName: string;
    hostEmail: string;
    legalCompanyName: string;
    signerName: string;
    expiresAt: Date;
  }) => Promise<void>;
  /** The copy of the record and text (sendAgreementCopy), to the signer and the host. Never throws. */
  copy: (input: { record: LegalSignatureRecord & { version: string }; legalCompanyName: string; to: string[] }) => Promise<unknown>;
  /** "X accepted", to the host. */
  accepted: (input: { to: string; signerName: string; legalCompanyName: string }) => Promise<void>;
};

export type SignRequestDeps = {
  db: Queryable;
  /** Runs `fn` in one transaction. */
  transaction: <T>(fn: (tx: Queryable) => Promise<T>) => Promise<T>;
  mail: SignRequestMailer;
  /** Whether the signer's domain can receive email (@openbookings/mailing/email-domain). */
  acceptsMail: (email: string) => Promise<boolean>;
  now?: () => Date;
  /** Logs a failed email. */
  log?: (message: string, detail: unknown) => void;
};

const rowsOf = async <T>(db: Queryable, text: string, values: unknown[]): Promise<T[]> =>
  (await db.query(text, values)).rows as T[];

/** A query runner over a Queryable, for writeAgreementRecord. */
const runner = (db: Queryable) => <T>(text: string, values?: unknown[]) => rowsOf<T>(db, text, values ?? []);

type Host = { name: string; email: string };

export type SignRequestResult =
  | { ok: true; expiresAt: Date }
  | { ok: false; error: string; fieldErrors?: Record<string, string> };

/** The host's wizard row, and whether its company step is done and the agreement accepted. */
async function hostState(db: Queryable, userId: string) {
  const [row] = await rowsOf<{ step_data: OnboardingStepData; completed_steps: string[] }>(
    db,
    `SELECT step_data, completed_steps FROM host_onboarding WHERE user_id = $1`,
    [userId],
  );
  const stepData = row?.step_data ?? {};
  const agreements = await agreementsToAccept(db);
  const progress = deriveProgress({ stepData, completedSteps: row?.completed_steps ?? [], agreements });
  return { stepData, progress, agreements };
}

/**
 * Ask someone to accept the agreement for the host's company, replacing (and
 * so revoking) any earlier request, and email them the link. Needs the
 * company step done (the request names the company) and the agreement not yet
 * accepted.
 */
export async function createSignRequest(
  deps: SignRequestDeps,
  input: { userId: string; host: Host; signer: unknown },
): Promise<SignRequestResult> {
  const parsed = signerSchema.safeParse(input.signer);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) fieldErrors[issue.path.join(".")] ??= issue.message;
    return { ok: false, error: "Some fields need another look.", fieldErrors };
  }
  const signer = parsed.data;
  const { stepData, progress, agreements } = await hostState(deps.db, input.userId);
  if (progress.company !== "complete") return { ok: false, error: "Finish your company details first." };
  if (progress.agreement === "accepted") return { ok: false, error: "The Host Agreement is already accepted." };
  if (!(await deps.acceptsMail(signer.email))) {
    return { ok: false, error: "Some fields need another look.", fieldErrors: { email: UNDELIVERABLE_EMAIL } };
  }
  const legalCompanyName = companyData(stepData).legalName!.trim();

  const now = deps.now?.() ?? new Date();
  const expiresAt = new Date(now.getTime() + SIGN_REQUEST_TTL_MS);
  const { token, hash } = newSignToken();
  // Written and sent in one transaction: when the email fails, the earlier
  // request (and its link) stays as it was, and nothing new is kept.
  return sendInTransaction(deps, async (tx) => {
    await tx.query(
      `INSERT INTO host_agreement_sign_requests
         (requested_by_user_id, signer_name, signer_role, signer_email, legal_company_name,
          doc_id, token_hash, created_at, last_sent_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, $9)
       ON CONFLICT (requested_by_user_id) DO UPDATE SET
         signer_name = EXCLUDED.signer_name,
         signer_role = EXCLUDED.signer_role,
         signer_email = EXCLUDED.signer_email,
         legal_company_name = EXCLUDED.legal_company_name,
         doc_id = EXCLUDED.doc_id,
         token_hash = EXCLUDED.token_hash,
         created_at = EXCLUDED.created_at,
         last_sent_at = EXCLUDED.last_sent_at,
         expires_at = EXCLUDED.expires_at`,
      [input.userId, signer.name, signer.role, signer.email, legalCompanyName, agreements.current.docId, hash, now, expiresAt],
    );
    return {
      to: signer.email,
      token,
      hostName: input.host.name,
      hostEmail: input.host.email,
      legalCompanyName,
      signerName: signer.name,
      expiresAt,
    };
  });
}

/** What the host reads when the email with the link could not be sent. */
export const SEND_FAILED_MESSAGE = "We couldn't send the email. Nothing changed; try again in a moment.";

class SendFailed extends Error {}

/**
 * Run `write` and then send the request email it returns, in one transaction:
 * the change is committed only once the email is sent. A failed send rolls the
 * change back (the earlier link keeps working, and the resend interval isn't
 * used up) and returns SEND_FAILED_MESSAGE. `write` may return an error
 * result instead of an email; then nothing is sent and that is returned.
 */
async function sendInTransaction(
  deps: SignRequestDeps,
  write: (tx: Queryable) => Promise<Parameters<SignRequestMailer["request"]>[0] | Extract<SignRequestResult, { ok: false }>>,
): Promise<SignRequestResult> {
  const log = deps.log ?? ((message: string, detail: unknown) => console.error(message, detail));
  try {
    return await deps.transaction(async (tx) => {
      const mail = await write(tx);
      if ("ok" in mail) return mail;
      try {
        await deps.mail.request(mail);
      } catch (error) {
        log("[sign-request] request email failed", error instanceof Error ? error.message : error);
        throw new SendFailed();
      }
      return { ok: true as const, expiresAt: mail.expiresAt };
    });
  } catch (error) {
    if (error instanceof SendFailed) return { ok: false, error: SEND_FAILED_MESSAGE };
    throw error;
  }
}

/**
 * Send the request again, with a new link (only the hash of the old one was
 * kept). At most once per RESEND_INTERVAL_MS; the daily cap is the caller's
 * (it counts sends across requests, see the server action). The row is locked
 * while it is replaced and sent, so two resends at once send one email.
 */
export async function resendSignRequest(
  deps: SignRequestDeps,
  input: { userId: string; host: Host },
): Promise<SignRequestResult> {
  const now = deps.now?.() ?? new Date();
  // Locked, replaced and sent in one transaction: a failed email leaves the
  // old link working and last_sent_at as it was, so the host can try again.
  return sendInTransaction(deps, async (tx) => {
    const [current] = await rowsOf<{
      signer_name: string;
      signer_email: string;
      legal_company_name: string;
      last_sent_at: Date;
      expires_at: Date;
    }>(
      tx,
      `SELECT signer_name, signer_email, legal_company_name, last_sent_at, expires_at
         FROM host_agreement_sign_requests WHERE requested_by_user_id = $1
         FOR UPDATE`,
      [input.userId],
    );
    if (!current || current.expires_at <= now) return { ok: false, error: "There is no open request to send again." };
    if (now.getTime() - current.last_sent_at.getTime() < RESEND_INTERVAL_MS) {
      return { ok: false, error: "We sent it a moment ago. Try again in a few minutes." };
    }

    const { token, hash } = newSignToken();
    const expiresAt = new Date(now.getTime() + SIGN_REQUEST_TTL_MS);
    await tx.query(
      `UPDATE host_agreement_sign_requests
          SET token_hash = $2, last_sent_at = $3, expires_at = $4
        WHERE requested_by_user_id = $1`,
      [input.userId, hash, now, expiresAt],
    );
    return {
      to: current.signer_email,
      token,
      hostName: input.host.name,
      hostEmail: input.host.email,
      legalCompanyName: current.legal_company_name,
      signerName: current.signer_name,
      expiresAt,
    };
  });
}

/** Withdraw the host's request (also "I'll sign myself"). The link stops working. */
export async function cancelSignRequest(deps: Pick<SignRequestDeps, "db">, userId: string): Promise<void> {
  await deps.db.query(`DELETE FROM host_agreement_sign_requests WHERE requested_by_user_id = $1`, [userId]);
}

/** What the host's agreement step shows while waiting: who was asked, and until when. */
export type OpenSignRequest = { signerName: string; signerRole: string; signerEmail: string; lastSentAt: Date; expiresAt: Date };

export async function openSignRequest(
  deps: Pick<SignRequestDeps, "db" | "now">,
  userId: string,
): Promise<OpenSignRequest | null> {
  const now = deps.now?.() ?? new Date();
  const [row] = await rowsOf<{
    signer_name: string;
    signer_role: string;
    signer_email: string;
    last_sent_at: Date;
    expires_at: Date;
  }>(
    deps.db,
    `SELECT signer_name, signer_role, signer_email, last_sent_at, expires_at
       FROM host_agreement_sign_requests WHERE requested_by_user_id = $1 AND expires_at > $2`,
    [userId, now],
  );
  return row
    ? {
        signerName: row.signer_name,
        signerRole: row.signer_role,
        signerEmail: row.signer_email,
        lastSentAt: row.last_sent_at,
        expiresAt: row.expires_at,
      }
    : null;
}

/** What the signer's page shows. Never the hash. */
export type SignRequestView = {
  signerName: string;
  signerRole: string;
  legalCompanyName: string;
  docId: string;
  hostName: string;
  expiresAt: Date;
  /** The host's legal step: what is accepted already. */
  legal: LegalNBoringData | undefined;
};

/** The open request behind a link, or null when the token is unknown, malformed or expired. */
export async function loadSignRequestByToken(
  deps: Pick<SignRequestDeps, "db" | "now">,
  token: unknown,
): Promise<SignRequestView | null> {
  if (!isWellFormedToken(token)) return null;
  const now = deps.now?.() ?? new Date();
  const [row] = await rowsOf<{
    signer_name: string;
    signer_role: string;
    legal_company_name: string;
    doc_id: string;
    host_name: string | null;
    host_email: string;
    expires_at: Date;
    legal: LegalNBoringData | null;
  }>(
    deps.db,
    `SELECT r.signer_name, r.signer_role, r.legal_company_name, r.doc_id, r.expires_at,
            u.name AS host_name, u.email AS host_email, ho.step_data -> 'legal-n-boring' AS legal
       FROM host_agreement_sign_requests r
       JOIN "user" u ON u.id = r.requested_by_user_id
       LEFT JOIN host_onboarding ho ON ho.user_id = r.requested_by_user_id
      WHERE r.token_hash = $1 AND r.expires_at > $2`,
    [hashSignToken(token), now],
  );
  if (!row) return null;
  return {
    signerName: row.signer_name,
    signerRole: row.signer_role,
    legalCompanyName: row.legal_company_name,
    docId: row.doc_id,
    hostName: row.host_name?.trim() || row.host_email,
    expiresAt: row.expires_at,
    legal: row.legal ?? undefined,
  };
}

export type AcceptSignRequestResult =
  /** `done`: no other version is left to accept, and the link stops working. */
  | { ok: true; signedAt: string; legalCompanyName: string; done: boolean }
  | {
      ok: false;
      /**
       * - expired: unknown, expired or already used link (the page says the same for all three);
       * - outdated: a newer agreement version is in force and the host must send a new request, or the page shows another version than there is to accept;
       * - company-changed: the host changed the company's legal name since asking;
       * - already-accepted: the agreement was accepted some other way meanwhile;
       * - unavailable: no published text to accept;
       * - not-authorised: the signer didn't confirm they may sign.
       */
      reason: "expired" | "outdated" | "company-changed" | "already-accepted" | "unavailable" | "not-authorised";
    };

/**
 * The signer accepts. In one transaction: lock the request by its hash, check
 * it, write the acceptance into the host's wizard row (the same guarded write
 * as the host's own), delete the request once every version is accepted. Then
 * the emails: the copy to the signer and the host, and at the end a short
 * notice to the host.
 */
export async function acceptSignRequest(
  deps: SignRequestDeps,
  input: { token: unknown; authorised: unknown; docId: string; ip: string },
): Promise<AcceptSignRequestResult> {
  if (input.authorised !== true) return { ok: false, reason: "not-authorised" };
  if (!isWellFormedToken(input.token)) return { ok: false, reason: "expired" };
  const hash = hashSignToken(input.token);
  const now = deps.now?.() ?? new Date();

  const outcome = await deps.transaction(async (tx) => {
    const [request] = await rowsOf<{
      id: string;
      requested_by_user_id: string;
      signer_name: string;
      signer_role: string;
      signer_email: string;
      legal_company_name: string;
      doc_id: string;
      expires_at: Date;
      host_email: string;
    }>(
      tx,
      `SELECT r.id, r.requested_by_user_id, r.signer_name, r.signer_role, r.signer_email,
              r.legal_company_name, r.doc_id, r.expires_at, u.email AS host_email
         FROM host_agreement_sign_requests r
         JOIN "user" u ON u.id = r.requested_by_user_id
        WHERE r.token_hash = $1
        FOR UPDATE OF r`,
      [hash],
    );
    if (!request || request.expires_at <= now) return { ok: false as const, reason: "expired" as const };
    const agreements = await agreementsToAccept(tx);
    if (request.doc_id !== agreements.current.docId) return { ok: false as const, reason: "outdated" as const };

    const [host] = await rowsOf<{ step_data: OnboardingStepData }>(
      tx,
      `SELECT step_data FROM host_onboarding WHERE user_id = $1 FOR UPDATE`,
      [request.requested_by_user_id],
    );
    if (!host) return { ok: false as const, reason: "expired" as const };

    // The signer accepts for the company named in the request. If the host
    // renamed it since, this acceptance would name a company the host no
    // longer gives: the host has to ask again.
    if (companyData(host.step_data).legalName?.trim() !== request.legal_company_name) {
      return { ok: false as const, reason: "company-changed" as const };
    }

    const legal = host.step_data["legal-n-boring"] ?? ({} as LegalNBoringData);
    const decision = decideHostAgreementSignature(legal, agreements, {
      docId: input.docId,
      signer: {
        name: request.signer_name,
        role: request.signer_role,
        email: request.signer_email,
        via: "link",
        legalCompanyName: request.legal_company_name,
      },
      ip: input.ip,
      now,
    });
    if (decision.kind === "unavailable" || decision.kind === "outdated") return { ok: false as const, reason: decision.kind };
    const signed = decision.kind === "sign" && (await writeAgreementRecord(runner(tx), request.requested_by_user_id, decision.record));
    const done = allAccepted(decision.kind === "sign" ? decision.data : legal, agreements);
    if (done) await tx.query(`DELETE FROM host_agreement_sign_requests WHERE id = $1`, [request.id]);
    if (!signed) return { ok: false as const, reason: "already-accepted" as const };
    return { ok: true as const, record: decision.record, request, done };
  });

  if (!outcome.ok) return outcome;
  const { record, request, done } = outcome;
  const log = deps.log ?? ((message: string, detail: unknown) => console.error(message, detail));
  await deps.mail.copy({
    record: { ...record, version: record.version! },
    legalCompanyName: request.legal_company_name,
    to: [request.signer_email, request.host_email],
  });
  if (done) {
    await deps.mail
      .accepted({ to: request.host_email, signerName: request.signer_name, legalCompanyName: request.legal_company_name })
      .catch((error: unknown) => log("[sign-request] accepted notice failed", error instanceof Error ? error.message : error));
  }
  return { ok: true, signedAt: record.signedAt, legalCompanyName: request.legal_company_name, done };
}

/** The retention sweep: requests past their expiry are deleted. Returns how many. */
export async function deleteExpiredSignRequests(db: Queryable, now: Date = new Date()): Promise<number> {
  const rows = await rowsOf<{ id: string }>(
    db,
    `DELETE FROM host_agreement_sign_requests WHERE expires_at <= $1 RETURNING id`,
    [now],
  );
  return rows.length;
}
