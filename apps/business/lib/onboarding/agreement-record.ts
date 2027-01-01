import type { LegalSignatureRecord } from "@/app/(onboarding)/onboarding/_lib/host-agreement";

/** A query runner: the pool's `query`, or a transaction client's. */
export type RunQuery = <T = unknown>(text: string, values?: unknown[]) => Promise<T[]>;

/**
 * Write a new acceptance into the legal step of a host's wizard row, next to
 * what is there. Shared by the host accepting themselves and by someone they
 * asked accepting through a link.
 *
 * Callers decide first (decideHostAgreementSignature) on a read of the row;
 * the read and this write are not one statement. The WHERE makes the write
 * itself refuse to replace an acceptance of the same version that landed in
 * between (a double click from two tabs, or the host and their signer at the
 * same moment). Returns whether this write recorded the acceptance.
 */
export async function writeAgreementRecord(run: RunQuery, userId: string, record: LegalSignatureRecord): Promise<boolean> {
  const upcoming = record.kind === "upcoming";
  const path = upcoming ? ["upcomingAgreements", record.docId] : ["hostAgreement"];
  const written = await run<{ user_id: string }>(
    `INSERT INTO host_onboarding (user_id, completed_steps, step_data)
     VALUES ($1, ARRAY['agreement'::text], jsonb_build_object('legal-n-boring', jsonb_set($2::jsonb, $3::text[], $4::jsonb)))
     ON CONFLICT (user_id) DO UPDATE SET
       completed_steps = (
         SELECT array_agg(DISTINCT elem ORDER BY elem)
         FROM unnest(array_append(host_onboarding.completed_steps, 'agreement'::text)) AS elem
       ),
       step_data = host_onboarding.step_data || jsonb_build_object('legal-n-boring',
         jsonb_set($2::jsonb || COALESCE(host_onboarding.step_data -> 'legal-n-boring', '{}'), $3::text[], $4::jsonb))
     WHERE host_onboarding.step_data #>> (ARRAY['legal-n-boring'] || $3::text[] || ARRAY['docId']) IS DISTINCT FROM $5
     RETURNING user_id`,
    [userId, upcoming ? '{"upcomingAgreements":{}}' : "{}", path, JSON.stringify(record), record.docId],
  );
  return written.length > 0;
}
