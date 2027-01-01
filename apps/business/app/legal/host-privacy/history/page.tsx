import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getPool } from "@openbookings/db";
import { legalSource } from "@openbookings/legal";
import { LegalHistoryPage } from "@openbookings/legal/ui";
import { hostPrivacySite } from "../_lib/render";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "All versions", robots: { index: false, follow: true } };

export default async function HostPrivacyHistory() {
  if (legalSource("host-privacy") !== "db") notFound();
  return <LegalHistoryPage db={getPool()} document="host-privacy" locale="en" site={hostPrivacySite} />;
}
