import type { Metadata } from "next";
import {
  generateLegalMetadata,
  renderLegalPage,
} from "@/components/legal/LegalPage";

type Props = { params: Promise<{ locale: string; doc: string }> };

// The setting and the database are read per request: an announcement can come at any moment.
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return generateLegalMetadata(await params);
}

export default async function LegalDocumentPage({ params }: Props) {
  return renderLegalPage(await params);
}
