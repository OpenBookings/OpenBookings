"use client";

import { PasskeySetup } from "@/components/security/passkey-setup";
import type { PasskeySetupMode } from "@/lib/security/setup-page";

/**
 * The setup page's client half. Leaves with a full navigation: the gate's
 * decision is cached per request on the server, and the next page must read
 * it afresh now that the session has a passkey (or chose "Not now").
 */
export function SetupScreen({
  doneHref,
  ...props
}: {
  mode: PasskeySetupMode;
  subtitle: string;
  email: string;
  hasAuthenticator: boolean;
  signOutHref: string;
  doneHref: string;
}) {
  return <PasskeySetup {...props} onDone={() => window.location.replace(doneHref)} />;
}
