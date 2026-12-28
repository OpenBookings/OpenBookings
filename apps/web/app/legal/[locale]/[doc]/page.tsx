import { redirectToLegal } from "../../redirect";

// The address is a setting of the running site, not of the build.
export const dynamic = "force-dynamic";

export default async function LegalDocumentPage({ params }: { params: Promise<{ doc: string }> }) {
  redirectToLegal((await params).doc);
}
