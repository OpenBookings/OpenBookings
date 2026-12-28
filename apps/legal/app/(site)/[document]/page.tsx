import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LegalPage } from "@/components/legal-page";
import { DOCUMENT_TITLES, documentVersions, isLegalSlug } from "@/lib/published";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ document: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { document } = await params;
  return isLegalSlug(document) ? { title: DOCUMENT_TITLES[document], alternates: { canonical: `/${document}` } } : {};
}

export default async function CurrentVersion({ params }: Props) {
  const { document } = await params;
  if (!isLegalSlug(document)) notFound();
  const versions = await documentVersions(document);
  if (!versions.current) notFound();
  return <LegalPage shown={versions.current} versions={versions} />;
}
