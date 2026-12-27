import { legalUrl } from "@openbookings/site-config/legal";
import { notFound, redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default async function HostAgreementVersionPage({ params }: { params: Promise<{ version: string }> }) {
  redirect(legalUrl("host-agreement", { version: (await params).version }) ?? notFound());
}
