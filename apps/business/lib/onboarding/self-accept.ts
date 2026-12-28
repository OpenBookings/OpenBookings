import type { Queryable } from "@openbookings/db";
import type { InForce } from "@openbookings/site-config/legal";
import { decideHostAgreementSignature, type NewAgreementRecord } from "@/app/(onboarding)/onboarding/_lib/host-agreement";
import { deriveProgress } from "@/app/(onboarding)/onboarding/_lib/progress";
import { companyData, type LegalNBoringData, type OnboardingStepData } from "@/app/(onboarding)/onboarding/_lib/step-data";
import { writeAgreementRecord } from "./agreement-record";

export type SelfAcceptOutcome =
  | { kind: "signed"; record: NewAgreementRecord }
  | { kind: "already-signed"; signedAt: string }
  | { kind: "unavailable" }
  /** The host read a version that is no longer in force. */
  | { kind: "outdated" }
  | { kind: "company-incomplete" };

/**
 * Record the host's own acceptance of the current Host Agreement.
 *
 * Read, decide and write share one transaction and the wizard row's lock
 * (FOR UPDATE). A company draft saved meanwhile takes the same lock
 * (writeCompanyStep), so the company can't be renamed between the read and
 * the acceptance that names it. Emailing the copy and withdrawing an open
 * request to someone else happen after the commit, in the caller.
 */
export async function recordSelfAcceptance(
  transaction: <T>(fn: (tx: Queryable) => Promise<T>) => Promise<T>,
  input: { userId: string; email: string; ip: string; now: Date; agreement: InForce | null; version: string },
): Promise<SelfAcceptOutcome> {
  return transaction(async (tx) => {
    const { rows } = await tx.query(
      `SELECT step_data, completed_steps FROM host_onboarding WHERE user_id = $1 FOR UPDATE`,
      [input.userId],
    );
    const row = rows[0] as { step_data: OnboardingStepData; completed_steps: string[] } | undefined;
    const stepData = row?.step_data ?? {};
    const legal = stepData["legal-n-boring"] ?? ({} as LegalNBoringData);
    const company = companyData(stepData);

    const decision = decideHostAgreementSignature(legal, {
      signer: {
        name: company.fullName?.trim() ?? "",
        role: company.roleTitle?.trim() ?? "",
        email: input.email,
        via: "self",
        legalCompanyName: company.legalName?.trim() ?? "",
      },
      ip: input.ip,
      now: input.now,
      agreement: input.agreement,
    });
    if (decision.kind === "already-signed") return { kind: "already-signed", signedAt: decision.record.signedAt };
    if (decision.kind === "unavailable") return { kind: "unavailable" };
    if (decision.record.version !== input.version) return { kind: "outdated" };

    // The acceptance names the company and the signer, so that step must be done.
    if (deriveProgress({ stepData, agreement: input.agreement, completedSteps: row?.completed_steps ?? [] }).company !== "complete") {
      return { kind: "company-incomplete" };
    }

    const run = async <T = unknown>(text: string, values?: unknown[]) => (await tx.query(text, values)).rows as T[];
    if (!(await writeAgreementRecord(run, input.userId, decision.data))) {
      // Unreachable under the lock, kept for safety: someone recorded this version first.
      const { rows: now } = await tx.query(
        `SELECT step_data #>> '{legal-n-boring,hostAgreement,signedAt}' AS signed_at FROM host_onboarding WHERE user_id = $1`,
        [input.userId],
      );
      return {
        kind: "already-signed",
        signedAt: (now[0] as { signed_at: string | null } | undefined)?.signed_at ?? decision.record.signedAt,
      };
    }
    return { kind: "signed", record: decision.record };
  });
}
