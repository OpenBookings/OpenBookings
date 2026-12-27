import type { Metadata } from "next";
import Link from "next/link";
import { HOST_PRIVACY_PATH } from "@openbookings/authz/host-onboarding";
import { loadSignRequestByToken } from "@/lib/onboarding/sign-requests";
import { signRequestDeps } from "@/lib/onboarding/sign-request-deps";
import { OnboardingBrand } from "@/components/onboarding/brand";
import { AgreementText } from "@/app/(onboarding)/onboarding/_components/agreement-text";
import { AgreementColumns, InShort } from "@/app/(onboarding)/onboarding/_components/agreement-parts";
import { signerErrorMessage } from "@/app/(onboarding)/onboarding/_lib/agreement-view";
import { SignerAccept } from "./client";

// Reads the request on every visit; never prerendered, cached or indexed.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Accept the Host Agreement",
  robots: { index: false, follow: false, nocache: true },
  // The token in this URL accepts the agreement: no Referer carries it to the
  // links on the page, the /ingest proxy or anywhere else. next.config.ts
  // sends the same policy as a header.
  referrer: "no-referrer",
};

type Props = { params: Promise<{ token: string }> };

/**
 * The page a host's signer opens from their email (Q3): the Host Agreement,
 * "In short", and Accept for the company. No sign-in: /sign is outside the
 * proxy's matcher on purpose, and the token is the key. An unknown, used or
 * expired link gets one generic answer, so the page leaks nothing.
 */
export default async function SignPage({ params }: Props) {
  const { token } = await params;
  const deps = signRequestDeps();
  const request = await loadSignRequestByToken(deps, token);

  if (!request) {
    return (
      <Frame>
        <div className="mx-auto grid max-w-md gap-3 py-16 text-center">
          <h1 className="font-serif text-[30px] leading-[1.1]">This link has expired</h1>
          <p className="text-sm text-muted-foreground">Ask the person who sent it to send a new one.</p>
        </div>
      </Frame>
    );
  }

  const agreement = await deps.agreement();

  // Said before they read it: accepting would be refused.
  if (agreement && agreement.docId !== request.docId) {
    return (
      <Frame>
        <p className="mx-auto max-w-md py-16 text-center">
          {signerErrorMessage("outdated", { hostName: request.hostName, company: request.legalCompanyName })}
        </p>
      </Frame>
    );
  }

  return (
    <Frame>
      <div className="grid gap-2.5">
        <h1 className="font-serif text-[30px] leading-[1.1] md:text-[38px]">Host Agreement</h1>
        <p className="text-[15px] text-muted-foreground">
          You&apos;re accepting for {request.legalCompanyName}, asked by {request.hostName}.{agreement ? ` Version ${agreement.version}.` : null}
        </p>
      </div>
      <AgreementColumns
        document={<AgreementText agreement={agreement} />}
        side={
          agreement ? (
            <>
              {agreement.inShort.length > 0 ? <InShort lines={agreement.inShort} /> : null}
              <SignerAccept
                token={token}
                version={agreement.version}
                signer={{ name: request.signerName, role: request.signerRole }}
                company={request.legalCompanyName}
                hostName={request.hostName}
              />
            </>
          ) : null
        }
      />
    </Frame>
  );
}

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-dvh bg-background text-foreground">
      <div className="mx-auto grid w-full max-w-6xl gap-8 px-4 pt-8 pb-16 md:px-12">
        <OnboardingBrand />
        {children}
        <Link
          href={HOST_PRIVACY_PATH}
          className="justify-self-start text-sm text-muted-foreground underline decoration-line-strong underline-offset-4 hover:text-foreground"
        >
          Privacy
        </Link>
      </div>
    </main>
  );
}
