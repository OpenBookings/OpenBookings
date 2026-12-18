"use client";

import { useState } from "react";
import { authClient } from "@/lib/auth-client";
import { cn } from "@/lib/utils";

/**
 * Sign out, then the login page, with a full navigation. "/sign-out" is on
 * the passkey gate's allowlist and the gate pages are never redirected, so
 * this works from either gate page without passing the gate again.
 *
 * `loginHref` is the login page with the member's destination as
 * `?redirect=` (loginPathAfterSignOut in lib/security/setup-page.ts).
 */
export async function signOutToLogin(loginHref = "/login") {
  try {
    await authClient.signOut();
  } finally {
    // A full navigation, so nothing of the signed-in page stays in memory, and
    // in place of the gate page, which Back can't return to signed out.
    window.location.replace(loginHref);
  }
}

/** The gate pages' quiet "Sign out". */
export function GateSignOut({ loginHref, className }: { loginHref?: string; className?: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => {
        setBusy(true);
        void signOutToLogin(loginHref);
      }}
      className={cn("underline-offset-4 hover:underline disabled:opacity-60", className)}
    >
      Sign out
    </button>
  );
}
