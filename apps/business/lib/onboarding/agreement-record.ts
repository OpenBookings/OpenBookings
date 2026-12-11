import { HOST_AGREEMENT_DOC_ID } from "@openbookings/authz/host-agreement";
import type { LegalNBoringData } from "@/app/(onboarding)/onboarding/_lib/step-data";

/** A query runner: the pool's `query`, or a transaction client's. */
export type RunQuery = <T = unknown>(text: string, values?: unknown[]) => Promise<T[]>;

/**
 * Write the legal step holding a new Host Agreement acceptance into a host's
 * wizard row. Shared by the host accepting themselves and by someone they
 * asked accepting through a link.
 *
 * Callers decide first (decideHostAgreementSignature) on a read of the row;
 * the read and this write are not one statement. The WHERE makes the write
 * itself refuse to replace an acceptance of the current version that landed in
 * between (a double click from two tabs, or the host and their signer at the
 * same moment). Returns whether this write recorded the acceptance.
 */
export async function writeAgreementRecord(
  run: RunQuery,
  userId: string,
  legal: LegalNBoringData,
): Promise<boolean> {
  const written = await run<{ user_id: string }>(
    `INSERT INTO host_onboarding (user_id, completed_steps, step_data)
     VALUES ($1, ARRAY['agreement'::text], $2::jsonb)
     ON CONFLICT (user_id) DO UPDATE SET
       completed_steps = (
         SELECT array_agg(DISTINCT elem ORDER BY elem)
         FROM unnest(array_append(host_onboarding.completed_steps, 'agreement'::text)) AS elem
       ),
       step_data = host_onboarding.step_data || $2::jsonb
     WHERE host_onboarding.step_data #>> '{legal-n-boring,hostAgreement,docId}' IS DISTINCT FROM $3
     RETURNING user_id`,
    [userId, JSON.stringify({ "legal-n-boring": legal }), HOST_AGREEMENT_DOC_ID],
  );
  return written.length > 0;
}

/** The caller's IP as the proxy in front of the app reports it. */
export function requestIp(headers: { get(name: string): string | null }): string {
  return headers.get("x-forwarded-for")?.split(",")[0]?.trim() || headers.get("x-real-ip") || "unknown";
}
