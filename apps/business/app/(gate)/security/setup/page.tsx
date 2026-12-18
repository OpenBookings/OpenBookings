import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSessionForGate } from "@/lib/auth";
import { orgNameRequiringPasskey, readGateState } from "@/lib/security/gate";
import {
  gatePageRedirect,
  loginPathAfterSignOut,
  pathAfterSetup,
  setupModeFor,
  setupSubtitle,
} from "@/lib/security/setup-page";
import { OnboardingBrand } from "@/components/onboarding/brand";
import { GateSignOut } from "@/components/security/gate-sign-out";
import { SetupScreen } from "./setup-screen";

export const metadata: Metadata = { title: "Secure your account", robots: { index: false, follow: false } };

/**
 * /security/setup: add a passkey and save backup codes. Where the passkey
 * gate (lib/security/gate.ts) sends a new account before onboarding, a member
 * of a hotel that requires passkeys, an owner or GM of a hotel without a
 * passkey holder (all required), and an invited member once (optional).
 *
 * A bare console page: logo, Sign out, no rail or sidebar. The proxy never
 * redirects it; it reads the gate itself and sends anyone it doesn't apply
 * to on (lib/security/setup-page.ts). Reads the session with
 * getSessionForGate(): the gate is closed for the people this page is for.
 */
export default async function PasskeySetupPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const next = (await searchParams).next;
  const session = await getSessionForGate();
  if (!session) redirect("/login");

  const { decision, facts } = await readGateState(session);
  const mode = setupModeFor(decision, facts);
  if (!mode) redirect(gatePageRedirect("setup", decision, next) ?? "/dashboard");

  const orgName =
    mode === "required" && facts.anyOrgRequiresPasskey && !facts.ownerOrGmOfOrgWithoutHolder
      ? await orgNameRequiringPasskey(session.user.id)
      : null;
  const user = session.user as { email: string; twoFactorEnabled?: boolean | null };
  const doneHref = pathAfterSetup(mode, next);
  const signOutHref = loginPathAfterSignOut(doneHref);

  return (
    <main className="flex min-h-dvh flex-col bg-background text-foreground">
      <header className="flex items-center justify-between p-4 md:px-8 md:py-7">
        <OnboardingBrand />
        <GateSignOut loginHref={signOutHref} className="text-sm text-muted-foreground hover:text-foreground" />
      </header>
      <div className="mx-auto grid w-full max-w-[640px] content-start px-4 pt-7 pb-12 md:px-6 md:pt-18">
        <SetupScreen
          mode={mode}
          subtitle={setupSubtitle(mode, facts, orgName)}
          email={user.email}
          hasAuthenticator={!!user.twoFactorEnabled}
          signOutHref={signOutHref}
          doneHref={doneHref}
        />
      </div>
    </main>
  );
}
