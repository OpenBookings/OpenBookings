import { hostPrivacyMetadata, renderHostPrivacy } from "./_lib/render";

// The setting and the database are read per request: an announcement can come at any moment.
export const dynamic = "force-dynamic";

export const metadata = hostPrivacyMetadata;

/** The current Privacy notice for hosts. Public: no sign-in. */
export default function HostPrivacyPage() {
  return renderHostPrivacy();
}
