import type { Queryable } from "@openbookings/db";
import type { InForce } from "@openbookings/site-config/legal";
import { isCurrentHostAgreement } from "@/app/(onboarding)/onboarding/_lib/host-agreement";
import {
  changedAgreementFields,
  companyData,
  type ClientStep,
  type OnboardingStepData,
} from "@/app/(onboarding)/onboarding/_lib/step-data";

/** The nested object of each step, merged field by field rather than replaced. */
const NESTED_KEY: Record<ClientStep, string> = { company: "registeredAddress", hotel: "address" };

/**
 * Merge `values` into the user's `step` and, with `complete`, mark the step
 * finished. Atomic in SQL, so a draft saved on blur and the server's own write
 * to the same step (the VIES answer) never overwrite each other.
 */
export async function mergeStep(
  db: Queryable,
  userId: string,
  step: ClientStep,
  values: Record<string, unknown>,
  complete: boolean,
): Promise<void> {
  await db.query(
    `INSERT INTO host_onboarding (user_id, completed_steps, step_data)
     VALUES ($1, CASE WHEN $5 THEN ARRAY[$2::text] ELSE ARRAY[]::text[] END, jsonb_build_object($2::text, $3::jsonb))
     ON CONFLICT (user_id) DO UPDATE SET
       completed_steps = CASE WHEN $5 THEN (
         SELECT array_agg(DISTINCT elem ORDER BY elem)
         FROM unnest(array_append(host_onboarding.completed_steps, $2::text)) AS elem
       ) ELSE host_onboarding.completed_steps END,
       step_data = host_onboarding.step_data || jsonb_build_object(
         $2::text,
         COALESCE(host_onboarding.step_data -> $2::text, '{}'::jsonb) || $3::jsonb
         || CASE WHEN $3::jsonb ? $4::text
              THEN jsonb_build_object(
                $4::text,
                COALESCE(host_onboarding.step_data -> $2::text -> $4::text, '{}'::jsonb) || ($3::jsonb -> $4::text)
              )
              ELSE '{}'::jsonb
            END
       )`,
    [userId, step, JSON.stringify(values), NESTED_KEY[step], complete],
  );
}

export const LOCKED_MESSAGE = "This is in the Host Agreement you accepted, so it can't be changed here.";

/** The agreement-named fields a company draft or step would change after acceptance. */
export function lockedChanges(
  stepData: OnboardingStepData,
  next: Record<string, unknown>,
  agreement: InForce | null,
): Record<string, string> {
  if (!isCurrentHostAgreement(stepData["legal-n-boring"]?.hostAgreement, agreement)) return {};
  const current = companyData(stepData);
  const merged = {
    legalName: String(next.legalName ?? current.legalName ?? ""),
    fullName: String(next.fullName ?? current.fullName ?? ""),
    roleTitle: String(next.roleTitle ?? current.roleTitle ?? ""),
  };
  return Object.fromEntries(changedAgreementFields(current, merged).map((key) => [key, LOCKED_MESSAGE]));
}

export type CompanyWriteResult = { ok: true } | { ok: false; locked: Record<string, string> };

/**
 * Write the company step, unless it changes a field the accepted Host
 * Agreement names (the legal name, the signer's name and role).
 *
 * The check and the write share one transaction and the wizard row's lock.
 * The host's own acceptance and a signer's (acceptSignRequest) write that row
 * too, so an acceptance landing between a separate read and this write could
 * otherwise leave the company renamed after it was accepted.
 */
export async function writeCompanyStep(
  transaction: <T>(fn: (tx: Queryable) => Promise<T>) => Promise<T>,
  userId: string,
  values: Record<string, unknown>,
  complete: boolean,
  agreement: InForce | null,
): Promise<CompanyWriteResult> {
  return transaction(async (tx) => {
    const { rows } = await tx.query(`SELECT step_data FROM host_onboarding WHERE user_id = $1 FOR UPDATE`, [userId]);
    const stepData = ((rows[0] as { step_data: OnboardingStepData } | undefined)?.step_data ?? {}) as OnboardingStepData;
    const locked = lockedChanges(stepData, values, agreement);
    if (Object.keys(locked).length > 0) return { ok: false, locked };
    await mergeStep(tx, userId, "company", values, complete);
    return { ok: true };
  });
}
