"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { authClient } from "@/lib/auth-client";
import { isPasskeyPromptCancelled } from "@/lib/passkey-errors";

const noSubscription = () => () => {};

/**
 * idle: the form is there, passkeys are offered in the email field's suggestions.
 * prompt: the browser's passkey window is open because the guest pressed the passkey button.
 * signing-in: a passkey was accepted; the page is about to load signed in.
 */
export type PasskeyPhase = "idle" | "prompt" | "signing-in";

export type PasskeyResult = "signed-in" | "cancelled" | "failed" | "unsupported";

/**
 * Passkey sign-in for the sign-in card, asked for at the right moments only.
 *
 * The browser's passkey window never opens by itself: it covers the card, and
 * for someone without a passkey it is a QR-code dialog to dismiss before they
 * can type (Safari refuses it outright without a click). It opens when the
 * passkey button is pressed. Until then, and again once that window closes,
 * passkeys sit in the email field's autofill suggestions, which ask nothing
 * of anyone who doesn't use them.
 *
 * Only one passkey request runs at a time in a page: starting the window ends
 * the suggestions' request, so they are offered again when it closes.
 */
export function usePasskeySignIn({
  enabled,
  onSignedIn,
}: {
  enabled: boolean;
  onSignedIn: (method: "autofill" | "button") => void;
}) {
  // false on the server and during hydration, then the browser's real answer.
  const supported = useSyncExternalStore(
    noSubscription,
    () => typeof window.PublicKeyCredential !== "undefined",
    () => false,
  );
  const [phase, setPhase] = useState<PasskeyPhase>("idle");

  // Each request gets a number; a request that is no longer the latest (the
  // button started a new one, or the card closed) is ignored when it ends.
  const latest = useRef(0);
  const live = useRef(true);
  const onSignedInRef = useRef(onSignedIn);
  useEffect(() => {
    onSignedInRef.current = onSignedIn;
  });

  /**
   * Offers passkeys in the email field's suggestions. Resolves true only when
   * the guest picks one and it signs them in; false when it ends any other
   * way, including being replaced by a newer request.
   */
  const requestFromSuggestions = useCallback(async (): Promise<boolean> => {
    const request = ++latest.current;
    const available = await window.PublicKeyCredential?.isConditionalMediationAvailable?.().catch(() => false);
    if (!available || request !== latest.current) return false;
    const result = await authClient.signIn.passkey({ autoFill: true }).catch(() => null);
    return request === latest.current && live.current && !!result && !result.error;
  }, []);

  const offerInSuggestions = useCallback(() => {
    void requestFromSuggestions().then((signedIn) => {
      if (!signedIn) return;
      setPhase("signing-in");
      onSignedInRef.current("autofill");
    });
  }, [requestFromSuggestions]);

  useEffect(() => {
    const requests = latest;
    const mounted = live;
    mounted.current = true;
    if (enabled && supported) offerInSuggestions();
    return () => {
      mounted.current = false;
      requests.current++;
    };
  }, [enabled, supported, offerInSuggestions]);

  const signIn = useCallback(async (): Promise<PasskeyResult> => {
    if (typeof window.PublicKeyCredential === "undefined") return "unsupported";
    const request = ++latest.current;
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
      onSignedInRef.current("button");
      return outcome;
    }
    setPhase("idle");
    if (request === latest.current && enabled) offerInSuggestions();
    return outcome;
  }, [enabled, offerInSuggestions]);

  return { supported, phase, signIn };
}
