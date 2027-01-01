import { hostAgreementMetadata, renderHostAgreement } from "./_lib/render";

export const dynamic = "force-dynamic";

export const metadata = hostAgreementMetadata;

/** The current Host Agreement. Public: no sign-in. */
export default function HostAgreementPage() {
  return renderHostAgreement();
}
