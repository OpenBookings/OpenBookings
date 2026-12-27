"use client";

import { useState, useTransition } from "react";
import { AcceptedReceipt } from "@/app/(onboarding)/onboarding/_components/agreement-parts";
import { SignPanel } from "@/app/(onboarding)/onboarding/_components/sign-panel";
import { formatAcceptedAt, signerErrorMessage } from "@/app/(onboarding)/onboarding/_lib/agreement-view";
import { runAction } from "@/lib/run-action";
import { acceptAsSigner } from "./actions";

/** The signer's Accept, then the receipt. */
export function SignerAccept({
  token,
  version,
  signer,
  company,
  hostName,
}: {
  token: string;
  version: string;
  signer: { name: string; role: string };
  company: string;
  hostName: string;
}) {
  const [signedAt, setSignedAt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (signedAt) {
    return <AcceptedReceipt version={version} when={formatAcceptedAt(signedAt)} by={signer.name} />;
  }

  function accept() {
    setError(null);
    startTransition(async () => {
      const outcome = await runAction(() => acceptAsSigner(token, { authorised: true, version }));
      if (!outcome.ok) {
        setError(outcome.message);
        return;
      }
      const result = outcome.value;
      if (result.ok) setSignedAt(result.signedAt);
      else setError(signerErrorMessage(result.reason, { hostName, company }));
    });
  }

  return (
    <SignPanel name={signer.name} role={signer.role} company={company} pending={pending} error={error} onAccept={accept} />
  );
}
