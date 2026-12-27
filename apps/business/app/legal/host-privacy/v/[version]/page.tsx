import { legalUrl } from "@openbookings/site-config/legal";
import { notFound, redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default async function HostPrivacyVersionPage({ params }: { params: Promise<{ version: string }> }) {
  redirect(legalUrl("host-privacy", { version: (await params).version }) ?? notFound());
}
