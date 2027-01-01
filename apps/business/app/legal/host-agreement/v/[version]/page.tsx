import { hostAgreementMetadata, renderHostAgreement } from "../../_lib/render";

export const dynamic = "force-dynamic";

export const metadata = hostAgreementMetadata;

type Props = { params: Promise<{ version: string }> };

/**
 * One exact version, current or superseded. Acceptance records link here, so
 * a host can always read the text it accepted. Public: no sign-in.
 */
export default async function HostAgreementVersionPage({ params }: Props) {
  const { version } = await params;
  return renderHostAgreement(version);
}
