"use client";

import { useActionState } from "react";
import { signInWithMagicLink } from "@openbookings/auth/client/magic-link";
import type { MagicLinkVerifyParams } from "@openbookings/auth/magic-link-confirm";
import { Button } from "@/components/ui/button";

/** Signs in with the link, then opens the page it leads to. A form, so a press before the page is ready still counts. */
export function ConfirmButton({ params, className }: { params: MagicLinkVerifyParams; className: string }) {
  const [result, submit, pending] = useActionState(async () => {
    const outcome = await signInWithMagicLink(params);
    // replace: Back shouldn't return to a link that is used up.
    if ("url" in outcome) window.location.replace(outcome.url);
    return outcome;
  }, null);
  const leaving = result !== null && "url" in result;

  return (
    <form action={submit} className="w-full">
      <Button type="submit" className={className} disabled={pending || leaving}>
        Yes, sign me in
      </Button>
      {result && "error" in result && !pending ? (
        <p role="alert" className="mt-2.5 w-full rounded-md bg-red-500/20 px-2 py-1.5 text-center text-sm text-red-100">
          {result.error}
        </p>
      ) : null}
    </form>
  );
}
