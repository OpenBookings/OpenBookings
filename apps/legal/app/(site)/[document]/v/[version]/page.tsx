import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LegalPage } from "@/components/legal-page";
import { DOCUMENT_TITLES, documentVersions, isLegalSlug } from "@/lib/published";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ document: string; version: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { document, version } = await params;
  // Search engines get the version in force, at the document's own address.
  return isLegalSlug(document) ? { title: `${DOCUMENT_TITLES[document]} ${version}`, robots: { index: false } } : {};
}

export default async function OneVersion({ params }: Props) {
  const { document, version } = await params;
  if (!isLegalSlug(document)) notFound();
  const versions = await documentVersions(document);
  const shown = versions.all.find((v) => v.version === version);
  if (!shown) notFound();
  return <LegalPage shown={shown} versions={versions} />;
}
