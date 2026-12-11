import { HOST_PRIVACY_VERSION } from "@openbookings/authz/host-privacy";
import { hostPrivacyMetadata, renderHostPrivacy } from "./_lib/render";

export const metadata = hostPrivacyMetadata;

/** The current Privacy notice for hosts. Public: no sign-in. */
export default function HostPrivacyPage() {
  return renderHostPrivacy(HOST_PRIVACY_VERSION);
}
