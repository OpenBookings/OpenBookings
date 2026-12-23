"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { authClient } from "@/lib/auth-client";
import { isPasskeyPromptCancelled } from "@/lib/passkey-errors";

const noSubscription = () => () => {};

/**
 * idle: the form is there.
 * prompt: the browser's passkey window is open because the guest pressed the passkey button.
 * signing-in: a passkey was accepted; the page is about to load signed in.
 */
export type PasskeyPhase = "idle" | "prompt" | "signing-in";

export type PasskeyResult = "signed-in" | "cancelled" | "failed" | "unsupported";

/**
 * Passkey sign-in for the sign-in card, started by the passkey button only.
 *
 * The browser's passkey window never opens by itself: it covers the card, and
 * for someone without a passkey it is a QR-code dialog to dismiss before they
 * can type (Safari refuses it outright without a click).
 *
 * Passkeys are deliberately not offered in the email field's autofill
 * suggestions either (conditional mediation, `autocomplete="webauthn"`). That
 * list covers the buttons below the field, stacks on top of a password
 * manager's own list, and the browser doesn't tell the page when a passkey is
 * picked from it, so the card could not show that sign-in had started.
 */
export function usePasskeySignIn({ onSignedIn }: { onSignedIn: () => void }) {
  // false on the server and during hydration, then the browser's real answer.
  const supported = useSyncExternalStore(
    noSubscription,
    () => typeof window.PublicKeyCredential !== "undefined",
    () => false,
  );
  const [phase, setPhase] = useState<PasskeyPhase>("idle");

  // A request that ends after the card has closed is ignored.
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const onSignedInRef = useRef(onSignedIn);
  useEffect(() => {
    onSignedInRef.current = onSignedIn;
  });

  const signIn = useCallback(async (): Promise<PasskeyResult> => {
    if (typeof window.PublicKeyCredential === "undefined") return "unsupported";
    setPhase("prompt");
    let outcome: PasskeyResult;
    try {
      const result = await authClient.signIn.passkey();
      if (result && !result.error) outcome = "signed-in";
      else outcome = isPasskeyPromptCancelled(result?.error) ? "cancelled" : "failed";
    } catch {
      outcome = "failed";
    }
    if (!live.current) return outcome;
    if (outcome === "signed-in") {
      setPhase("signing-in");
      onSignedInRef.current();
    } else {
      setPhase("idle");
    }
    return outcome;
  }, []);

  return { supported, phase, signIn };
}
