import { legalUrl } from "@openbookings/site-config/legal";
import { notFound, redirect } from "next/navigation";

// The address is a setting of the running site, not of the build.
export const dynamic = "force-dynamic";

export default function HostAgreementPage() {
  redirect(legalUrl("host-agreement") ?? notFound());
}
