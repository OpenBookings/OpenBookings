import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getPool } from "@openbookings/db";
import { legalSource } from "@openbookings/legal";
import { LegalHistoryPage } from "@openbookings/legal/ui";
import { hostAgreementSite } from "../_lib/render";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "All versions", robots: { index: false, follow: false } };

export default async function HostAgreementHistory() {
  if (legalSource("host-agreement") !== "db") notFound();
  return <LegalHistoryPage db={getPool()} document="host-agreement" locale="en" site={hostAgreementSite} />;
}
