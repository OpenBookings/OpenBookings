import type { ReactNode } from "react";
import { SELF_HOSTED } from "@openbookings/site-config";
import { HOST_AGREEMENT_TITLE, HOST_AGREEMENT_VERSION, hostAgreementUrl } from "@openbookings/authz/host-agreement";
import { Button } from "@/components/ui/button";
import { currentHostAgreement } from "@/lib/legal/host-agreement";
import { AgreementDocument } from "./agreement-document";
import { agreementMdxComponents } from "./agreement-mdx";

/** The agreement hosts accept now: its text on the page, or on a self-hosted site a link to the operator's. */
export async function currentAgreement(): Promise<{ version: string; inShort: readonly string[]; document: ReactNode }> {
  if (SELF_HOSTED) {
    const url = hostAgreementUrl();
    return {
      version: HOST_AGREEMENT_VERSION,
      inShort: [],
      document: (
        <section className="grid justify-items-start gap-4 rounded-xl border bg-card px-5 py-6 md:px-8">
          {url ? (
            <Button asChild variant="outline">
              <a href={url} target="_blank" rel="noopener noreferrer">
                Read the {HOST_AGREEMENT_TITLE}
              </a>
            </Button>
          ) : (
            <p className="text-sm">The {HOST_AGREEMENT_TITLE} is not published yet.</p>
          )}
        </section>
      ),
    };
  }

  const entry = currentHostAgreement();
  const { default: Body } = await entry.load();
  return {
    version: entry.version,
    inShort: entry.inShort ?? [],
    document: (
      <AgreementDocument>
        <Body components={agreementMdxComponents} />
      </AgreementDocument>
    ),
  };
}
