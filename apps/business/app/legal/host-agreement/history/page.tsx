import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { HOST_AGREEMENT_PATH } from "@openbookings/authz/host-agreement";
import { getPool } from "@openbookings/db";
import { legalSource } from "@openbookings/legal";
import { LegalHistoryPage } from "@openbookings/legal/ui";
import { hostAgreementSite, requireBusinessSession } from "../_lib/render";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "All versions", robots: { index: false, follow: false, nocache: true } };

export default async function HostAgreementHistory() {
  await requireBusinessSession(`${HOST_AGREEMENT_PATH}/history`);
  if (legalSource("host-agreement") !== "db") notFound();
  return <LegalHistoryPage db={getPool()} document="host-agreement" locale="en" site={hostAgreementSite} />;
}
