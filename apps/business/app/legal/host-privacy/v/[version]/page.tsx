import { hostPrivacyMetadata, renderHostPrivacy } from "../../_lib/render";

export const metadata = hostPrivacyMetadata;

// The setting and the database are read per request: an announcement can come at any moment.
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ version: string }> };

/** One exact version, current or superseded. Public. */
export default async function HostPrivacyVersionPage({ params }: Props) {
  const { version } = await params;
  return renderHostPrivacy(version);
}
