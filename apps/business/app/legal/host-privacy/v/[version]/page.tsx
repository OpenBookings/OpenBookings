import { hostPrivacyMetadata, hostPrivacyVersionParams, renderHostPrivacy } from "../../_lib/render";

export const metadata = hostPrivacyMetadata;

export const dynamicParams = false;
export const generateStaticParams = hostPrivacyVersionParams;

type Props = { params: Promise<{ version: string }> };

/** One exact version, current or superseded. Public. */
export default async function HostPrivacyVersionPage({ params }: Props) {
  const { version } = await params;
  return renderHostPrivacy(version);
}
