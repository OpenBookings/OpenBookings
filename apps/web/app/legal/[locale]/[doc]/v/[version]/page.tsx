import type { Metadata } from "next";
import {
  generateLegalMetadata,
  renderLegalPage,
} from "@/components/legal/LegalPage";

type Props = { params: Promise<{ locale: string; doc: string; version: string }> };

// The setting and the database are read per request: an announcement can come at any moment.
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return generateLegalMetadata(await params);
}

/**
 * Pinned-version route. A superseded policy stays readable here because it is
 * the text that governs anything agreed while it was in force.
 */
export default async function LegalDocumentVersionPage({ params }: Props) {
  return renderLegalPage(await params);
}
