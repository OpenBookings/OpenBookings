import { HOST_AGREEMENT_PATH } from "@openbookings/authz/host-agreement";
import { hostAgreementMetadata, renderHostAgreement } from "./_lib/render";

// Reads the session on every request; never prerendered or shared.
export const dynamic = "force-dynamic";

export const metadata = hostAgreementMetadata;

/** The current Host Agreement. Sign-in required (see `_lib/render.tsx`). */
export default function HostAgreementPage() {
  return renderHostAgreement(undefined, HOST_AGREEMENT_PATH);
}
