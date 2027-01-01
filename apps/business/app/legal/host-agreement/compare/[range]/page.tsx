import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getPool } from "@openbookings/db";
import { legalSource } from "@openbookings/legal";
import { LegalComparePage, loadLegalComparison } from "@openbookings/legal/ui";
import { hostAgreementSite } from "../../_lib/render";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "What changed", robots: { index: false, follow: false } };

type Props = { params: Promise<{ range: string }> };

/** /compare/<from>...<to>: any two versions, in either order. */
export default async function HostAgreementCompare({ params }: Props) {
  const { range } = await params;
  if (legalSource("host-agreement") !== "db") notFound();
  const comparison = await loadLegalComparison(getPool(), "host-agreement", "en", range);
  if (!comparison) notFound();
  return <LegalComparePage comparison={comparison} site={hostAgreementSite} />;
}
