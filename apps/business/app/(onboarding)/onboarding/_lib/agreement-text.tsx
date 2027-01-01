import type { ReactNode } from "react";
import { getPool } from "@openbookings/db";
import { legalSource, legalTexts } from "@openbookings/legal";
import { LegalBody } from "@openbookings/legal/ui";
import { currentHostAgreement } from "@/lib/legal/host-agreement";
import { agreementMdxComponents } from "../_components/agreement-mdx";
import { acceptanceOf, type Agreements, type HostAgreementState } from "./host-agreement";

const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Amsterdam" });

/** What the agreement step and the signer's page show. */
export type ShownAgreement = {
  docId: string;
  version: string;
  /** Only for a version that isn't in force yet: the version accepted just before it, from when ("1 February 2027"), and what changes. */
  upcoming: { accepted: string; from: string; summary: string } | null;
  inShort: readonly string[];
  document: ReactNode;
};

/** The first version still to accept; with nothing left, the one accepted last. */
export async function shownAgreement({ current, upcoming }: Agreements, legal: HostAgreementState | undefined): Promise<ShownAgreement> {
  const next = acceptanceOf(legal, current) ? upcoming : null;
  const { docId, version } = next ?? current;
  return {
    docId,
    version,
    upcoming: next && { accepted: current.version, from: DAY.format(next.effectiveAt), summary: next.summary },
    ...(await agreementText(version)),
  };
}

async function agreementText(version: string): Promise<Pick<ShownAgreement, "inShort" | "document">> {
  if (legalSource("host-agreement") === "db") {
    const text = (await legalTexts(getPool(), "host-agreement", version))[0]!;
    return { inShort: text.inShort, document: <LegalBody markdown={text.markdown} locale={text.locale} components={agreementMdxComponents} /> };
  }
  const entry = currentHostAgreement();
  const { default: Body } = await entry.load();
  return { inShort: entry.inShort ?? [], document: <Body components={agreementMdxComponents} /> };
}
