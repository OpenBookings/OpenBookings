import { redirectToLegal } from "../../../../redirect";

export const dynamic = "force-dynamic";

export default async function LegalDocumentVersionPage({ params }: { params: Promise<{ doc: string; version: string }> }) {
  const { doc, version } = await params;
  redirectToLegal(doc, version);
}
