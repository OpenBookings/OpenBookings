import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getPool } from "@openbookings/db";
import { LegalHistoryPage } from "@openbookings/legal/ui";
import { databaseDocument, legalSite } from "@/components/legal/LegalPage";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "All versions | OpenBookings", robots: { index: false, follow: true } };

type Props = { params: Promise<{ locale: string; doc: string }> };

export default async function LegalHistory({ params }: Props) {
  const target = databaseDocument(await params);
  if (!target) notFound();
  return <LegalHistoryPage db={getPool()} {...target} site={legalSite(target.document)} />;
}
