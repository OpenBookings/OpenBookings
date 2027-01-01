import type { Queryable } from "@openbookings/db";
import { allAccepted, decideHostAgreementSignature, type LegalSignatureRecord } from "@/app/(onboarding)/onboarding/_lib/host-agreement";
import { deriveProgress } from "@/app/(onboarding)/onboarding/_lib/progress";
import { companyData, type LegalNBoringData, type OnboardingStepData } from "@/app/(onboarding)/onboarding/_lib/step-data";
import { writeAgreementRecord } from "./agreement-record";
import { agreementsToAccept } from "./agreements";

export type SelfAcceptOutcome =
  /** `done`: no other version is left to accept. */
  | { kind: "signed"; record: LegalSignatureRecord; done: boolean }
  | { kind: "already-signed"; signedAt: string; done: boolean }
  | { kind: "outdated" }
  | { kind: "unavailable" }
  | { kind: "company-incomplete" };

/**
 * Record the host's own acceptance of the Host Agreement version on their
 * page (`docId`): the one in force, or after it the one announced.
 *
 * Read, decide and write share one transaction and the wizard row's lock
 * (FOR UPDATE). A company draft saved meanwhile takes the same lock
 * (writeCompanyStep), so the company can't be renamed between the read and
 * the acceptance that names it. Emailing the copy and withdrawing an open
 * request to someone else happen after the commit, in the caller.
 */
export async function recordSelfAcceptance(
  transaction: <T>(fn: (tx: Queryable) => Promise<T>) => Promise<T>,
  input: { userId: string; email: string; ip: string; now: Date; docId: string },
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

    const agreements = await agreementsToAccept(tx);
    const decision = decideHostAgreementSignature(legal, agreements, {
      docId: input.docId,
      signer: {
        name: company.fullName?.trim() ?? "",
        role: company.roleTitle?.trim() ?? "",
        email: input.email,
        via: "self",
        legalCompanyName: company.legalName?.trim() ?? "",
      },
      ip: input.ip,
      now: input.now,
    });
    if (decision.kind === "already-signed") return { kind: "already-signed", signedAt: decision.record.signedAt, done: allAccepted(legal, agreements) };
    if (decision.kind !== "sign") return decision;

    // The acceptance names the company and the signer, so that step must be done.
    if (deriveProgress({ stepData, completedSteps: row?.completed_steps ?? [], agreements }).company !== "complete") {
      return { kind: "company-incomplete" };
    }

    const run = async <T = unknown>(text: string, values?: unknown[]) => (await tx.query(text, values)).rows as T[];
    const done = allAccepted(decision.data, agreements);
    if (!(await writeAgreementRecord(run, input.userId, decision.record))) {
      // Unreachable under the lock, kept for safety: someone recorded this version first.
      return { kind: "already-signed", signedAt: decision.record.signedAt, done };
    }
    return { kind: "signed", record: decision.record, done };
  });
}
