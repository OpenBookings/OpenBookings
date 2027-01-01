import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getPool } from "@openbookings/db";
import { LegalComparePage, loadLegalComparison } from "@openbookings/legal/ui";
import { databaseDocument, legalSite } from "@/components/legal/LegalPage";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "What changed | OpenBookings", robots: { index: false, follow: false } };

type Props = { params: Promise<{ locale: string; doc: string; range: string }> };

/** /compare/<from>...<to>: any two versions, in either order. */
export default async function LegalCompare({ params }: Props) {
  const { range, ...address } = await params;
  const target = databaseDocument(address);
  const comparison = target && (await loadLegalComparison(getPool(), target.document, target.locale, range));
  if (!target || !comparison) notFound();
  return <LegalComparePage comparison={comparison} site={legalSite(target.document)} />;
}
