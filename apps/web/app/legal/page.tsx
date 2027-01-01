import type { Metadata } from "next";
import { HOST_AGREEMENT_PATH, HOST_AGREEMENT_TITLE, HOST_AGREEMENT_VERSION } from "@openbookings/authz/host-agreement";
import { HOST_PRIVACY_PATH, HOST_PRIVACY_TITLE, HOST_PRIVACY_VERSION } from "@openbookings/authz/host-privacy";
import { getPool } from "@openbookings/db";
import { type LegalDocument, legalSource, listVersions } from "@openbookings/legal";
import { effectiveMoment, LEGAL_STRINGS, LegalFrame } from "@openbookings/legal/ui";
import { getCurrentVersion, getDocument } from "@/lib/legal/documents";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Legal | OpenBookings", alternates: { canonical: "/legal" } };

const BUSINESS_URL = process.env.NEXT_PUBLIC_BUSINESS_URL || "https://business.openbookings.co";
const t = LEGAL_STRINGS.en;

const DOCUMENTS: { document: LegalDocument; title: string; href: string; repoVersion: string }[] = [
  { document: "terms", title: "Terms of Service", href: "/legal/en/terms", repoVersion: getCurrentVersion(getDocument("terms")!).version },
  { document: "privacy", title: "Privacy Policy", href: "/legal/en/privacy", repoVersion: getCurrentVersion(getDocument("privacy")!).version },
  { document: "host-agreement", title: HOST_AGREEMENT_TITLE, href: `${BUSINESS_URL}${HOST_AGREEMENT_PATH}`, repoVersion: HOST_AGREEMENT_VERSION },
  { document: "host-privacy", title: HOST_PRIVACY_TITLE, href: `${BUSINESS_URL}${HOST_PRIVACY_PATH}`, repoVersion: HOST_PRIVACY_VERSION },
];

/** "Version 1.12 · 31 December 2026, 00:00 (Amsterdam)", and what is coming. */
async function versionLines(document: LegalDocument, repoVersion: string): Promise<string[]> {
  if (legalSource(document) === "repo") return [`${t.version} ${repoVersion}`];
  const versions = await listVersions(getPool(), document);
  const current = versions.find((v) => v.status === "in_force");
  const upcoming = versions.find((v) => v.status === "upcoming");
  return [
    current ? `${t.version} ${current.version} · ${effectiveMoment(current.effectiveAt, "en")}` : t.noText,
    ...(upcoming ? [t.next.title.replace("{date}", effectiveMoment(upcoming.effectiveAt, "en"))] : []),
  ];
}

/** Every legal text, for guests and hosts. */
export default async function LegalOverview() {
  const rows = await Promise.all(DOCUMENTS.map(async (row) => ({ ...row, lines: await versionLines(row.document, row.repoVersion) })));

  return (
    <LegalFrame locale="en" backHref="/">
      <h1 className="font-serif mb-10 text-5xl font-bold tracking-tight text-white">{t.eyebrow}</h1>
      <ul className="divide-y divide-white/8">
        {rows.map(({ document, title, href, lines }) => (
          <li key={document} className="py-5">
            <a href={href} className="font-medium text-white underline underline-offset-2 decoration-white/30">
              {title}
            </a>
            {lines.map((line) => (
              <p key={line} className="mt-1 text-sm text-white/50">
                {line}
              </p>
            ))}
          </li>
        ))}
      </ul>
    </LegalFrame>
  );
}
