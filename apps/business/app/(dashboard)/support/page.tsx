import { DOCS_URL, SUPPORT_EMAIL } from "@openbookings/site-config";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ComingSoon } from "@/components/dashboard/coming-soon";
import { SiteHeader } from "@/components/dashboard/site-header";
import { isUuid } from "@/lib/support/references";
import { currentSupportScope } from "@/lib/support/server/bootstrap";

export const metadata: Metadata = { title: "Support" };

type PageProps = {
  searchParams: Promise<{ ticket?: string | string[] }>;
};

/**
 * Support lives in the panel, from any page. This address stays for links
 * that point here, such as the reply emails (`/support?ticket=<id>`): they
 * land on the dashboard with the panel open, on that ticket when given.
 */
export default async function SupportPage({ searchParams }: PageProps) {
  // Null while SUPPORT_CHAT_ENABLED is off (or without a verified org).
  const scope = await currentSupportScope();
  if (!scope) {
    return (
      <>
        <SiteHeader title="Support" />
        <ComingSoon title="Support" action={DOCS_URL ? { label: "Read the docs", href: DOCS_URL } : { label: "Email us", href: `mailto:${SUPPORT_EMAIL}` }} />
      </>
    );
  }
  const { ticket } = await searchParams;
  const id = typeof ticket === "string" && isUuid(ticket) ? ticket : "open";
  redirect(`/dashboard?support=${encodeURIComponent(id)}`);
}
