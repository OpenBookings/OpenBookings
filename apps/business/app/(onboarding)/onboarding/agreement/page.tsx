import type { Metadata } from "next";
import { STEP_HEADINGS } from "../steps";
import { redirect } from "next/navigation";
import { getServerSession } from "@/lib/auth";
import { currentHostAgreement } from "@/lib/legal/host-agreement";
import { openSignRequest } from "@/lib/onboarding/sign-requests";
import { signRequestDeps } from "@/lib/onboarding/sign-request-deps";
import { AgreementDocument } from "../_components/agreement-document";
import { agreementMdxComponents } from "../_components/agreement-mdx";
import { isCurrentHostAgreement } from "../_lib/host-agreement";
import { getOnboardingContext, rowProgress, stepRedirect } from "../_lib/status";
import { companyData } from "../_lib/step-data";
import { AgreementStep, type AgreementAccepted, type AgreementRequest } from "./client";

export const metadata: Metadata = { title: STEP_HEADINGS.agreement };

/**
 * Step 3 (screens D and G): the Host Agreement on the page, "In short" beside
 * it, and either accepting it yourself or asking someone else to (Q3).
 */
export default async function AgreementPage() {
  const session = await getServerSession();
  const userId = session!.user.id;
  const ctx = await getOnboardingContext(userId);
  const target = stepRedirect(ctx, "agreement");
  if (target) redirect(target === "no-access" ? "/onboarding" : target);
  const row = ctx.row!;

  const entry = currentHostAgreement();
  const { default: Body } = await entry.load();
  const company = companyData(row.step_data);
  const record = row.step_data["legal-n-boring"]?.hostAgreement;

  const accepted: AgreementAccepted | null =
    record && isCurrentHostAgreement(record)
      ? {
          version: record.version ?? entry.version,
          signedAt: record.signedAt,
          by: record.signerName ?? company.fullName ?? "",
        }
      : null;

  const open = accepted ? null : await openSignRequest(signRequestDeps(), userId);
  const request: AgreementRequest | null = open
    ? {
        signerName: open.signerName,
        signerRole: open.signerRole,
        signerEmail: open.signerEmail,
        expiresAt: open.expiresAt.toISOString(),
      }
    : null;

  return (
    <AgreementStep
      progress={rowProgress(row)}
      version={entry.version}
      inShort={entry.inShort ?? []}
      signer={{ name: company.fullName ?? "", role: company.roleTitle ?? "", company: company.legalName ?? "" }}
      accepted={accepted}
      request={request}
      document={
        <AgreementDocument>
          <Body components={agreementMdxComponents} />
        </AgreementDocument>
      }
    />
  );
}
