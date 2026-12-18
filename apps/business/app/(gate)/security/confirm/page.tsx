import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { DoorShell } from "@/components/door/DoorShell";
import { getSessionForGate } from "@/lib/auth";
import { readGateDecision } from "@/lib/security/gate";
import { gateReturnPath } from "@/lib/security/gate-redirect";
import { gatePageRedirect, loginPathAfterSignOut } from "@/lib/security/setup-page";
import { ConfirmCard } from "./confirm-card";

export const metadata: Metadata = { title: "Confirm it's you", robots: { index: false, follow: false } };

/**
 * /security/confirm: the second half of signing in. A host who has a passkey
 * and signed in with an email link confirms with the passkey, or a backup
 * code, before the console opens. It keeps the sign-in door's look (the
 * login link's "Is this you?" page).
 *
 * The proxy never redirects it; it reads the gate itself and sends anyone
 * it doesn't apply to on. Reads the session with getSessionForGate(): the
 * gate is closed for the people this page is for.
 */
export default async function ConfirmItsYouPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const next = (await searchParams).next;
  const session = await getSessionForGate();
  if (!session) redirect("/login");

  const decision = await readGateDecision(session);
  const elsewhere = gatePageRedirect("confirm", decision, next);
  if (elsewhere) redirect(elsewhere);

  const doneHref = gateReturnPath(next);
  return (
    <DoorShell art={null}>
      <ConfirmCard email={session.user.email} doneHref={doneHref} signOutHref={loginPathAfterSignOut(doneHref)} />
    </DoorShell>
  );
}
