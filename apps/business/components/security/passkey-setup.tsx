"use client";

import { useState } from "react";
import { CheckIcon, KeyRoundIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InlineLoader } from "@/components/dashboard/inline-loader";
import { useStepUp } from "@/components/security/step-up-dialog";
import { BackupCodesReveal } from "@/components/security/backup-codes-reveal";
import { signOutToLogin } from "@/components/security/gate-sign-out";
import { StepHeading } from "@/components/onboarding/step-heading";
import { authClient } from "@/lib/auth-client";
import { describeDevice } from "@/lib/device";
import { rememberPasskey } from "@/lib/passkey-hint";
import { addPasskeyOutcome, codesSavedOutcome, firstCodesFailure } from "@/lib/security/passkey-flow";
import { confirmBackupCodesSaved, issueFirstBackupCodes, skipPasskeySetup } from "@/lib/security/actions";
import type { PasskeySetupMode } from "@/lib/security/setup-page";

type Step =
  | { kind: "add"; busy: "add" | "skip" | null; error: string | null }
  | { kind: "sign-in-again" }
  | { kind: "codes-loading"; passkeyName: string }
  | { kind: "codes-failed"; passkeyName: string; error: string; retry: boolean }
  | { kind: "codes"; passkeyName: string; codes: string[]; saved: boolean; finishing: boolean };

const ALERT = "text-sm text-destructive";

/**
 * Add a passkey, then save the first backup codes: the setup page
 * (app/(gate)/security/setup). `optional` also offers "Not now"; a new
 * account and a required setup don't. `onDone` runs after Continue (or Not
 * now); the page then leaves with a full navigation, so the next page reads
 * the gate afresh.
 *
 * No name field: the passkey is named after the device, and can be renamed on
 * the Security page.
 */
export function PasskeySetup({
  mode,
  subtitle = "A passkey keeps your hotel safe.",
  email,
  hasAuthenticator = false,
  signOutHref = "/login",
  onDone,
}: {
  mode: PasskeySetupMode;
  subtitle?: string;
  /** Goes in the downloaded codes file. */
  email: string;
  /** An authenticator app set up earlier: a too-old sign-in can be refreshed with it instead of signing in again. */
  hasAuthenticator?: boolean;
  /** "Sign in again": the login page, keeping where the member was going. */
  signOutHref?: string;
  onDone: () => void;
}) {
  const [step, setStep] = useState<Step>({ kind: "add", busy: null, error: null });
  const { guard, dialog: stepUpDialog } = useStepUp({ hasPasskey: false, hasAuthenticator });

  const getCodes = async (passkeyName: string) => {
    setStep({ kind: "codes-loading", passkeyName });
    try {
      const result = await issueFirstBackupCodes();
      if (result.ok) {
        setStep({ kind: "codes", passkeyName, codes: result.codes, saved: false, finishing: false });
      } else if (result.code === "CODES_EXIST") {
        // They already have a set (from before a reset of their passkeys only): nothing to show.
        onDone();
      } else {
        const failure = firstCodesFailure(result);
        setStep({ kind: "codes-failed", passkeyName, error: failure.message, retry: failure.retry });
      }
    } catch {
      const failure = firstCodesFailure(null);
      setStep({ kind: "codes-failed", passkeyName, error: failure.message, retry: failure.retry });
    }
  };

  const addPasskey = async () => {
    setStep({ kind: "add", busy: "add", error: null });
    const name = describeDevice(navigator.userAgent);
    try {
      const run = () => authClient.passkey.addPasskey({ name });
      // Without an authenticator app, the only way past a too-old sign-in is
      // signing in again: say so here rather than open a prompt.
      const outcome = addPasskeyOutcome(hasAuthenticator ? await guard(run) : await run());
      switch (outcome.kind) {
        case "added":
          // The login page may now open the passkey prompt on this browser.
          rememberPasskey();
          return getCodes(name);
        case "cancelled":
          return setStep({ kind: "add", busy: null, error: null });
        case "sign-in-again":
          return setStep({ kind: "sign-in-again" });
        case "error":
          return setStep({ kind: "add", busy: null, error: outcome.message });
      }
    } catch {
      setStep({ kind: "add", busy: null, error: "Passkeys are not supported on this device or browser." });
    }
  };

  const notNow = async () => {
    setStep({ kind: "add", busy: "skip", error: null });
    try {
      const result = await skipPasskeySetup();
      if (result.ok) return onDone();
      setStep({ kind: "add", busy: null, error: result.error });
    } catch {
      setStep({ kind: "add", busy: null, error: "Something went wrong. Try again." });
    }
  };

  const finish = async (codes: Extract<Step, { kind: "codes" }>) => {
    setStep({ ...codes, finishing: true });
    try {
      // Records the tick, for the set on screen. If it fails, the Security
      // page offers new codes later; that is no reason to hold the host here.
      // But if another tab replaced this set, these codes no longer work: say so.
      const outcome = codesSavedOutcome(await confirmBackupCodesSaved(codes.codes[0] ?? ""));
      if (outcome.kind === "stale") {
        return setStep({ kind: "codes-failed", passkeyName: codes.passkeyName, error: outcome.message, retry: false });
      }
    } catch {
      // As above.
    }
    onDone();
  };

  return (
    <div className="grid gap-8">
      <StepHeading title="Secure your account" subtitle={subtitle} />

      {step.kind === "add" ? (
        <div className="grid justify-items-start gap-3">
          <div className="flex flex-wrap gap-3">
            <Button size="lg" onClick={addPasskey} disabled={step.busy !== null} aria-busy={step.busy === "add"}>
              <KeyRoundIcon aria-hidden />
              Add a passkey
            </Button>
            {mode === "optional" ? (
              <Button
                size="lg"
                variant="outline"
                onClick={notNow}
                disabled={step.busy !== null}
                aria-busy={step.busy === "skip"}
              >
                Not now
              </Button>
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground">Passkeys sync via iCloud Keychain or Google Password Manager.</p>
          {step.error ? (
            <p role="alert" className={ALERT}>
              {step.error}
            </p>
          ) : null}
        </div>
      ) : null}

      {step.kind === "sign-in-again" ? (
        <div className="grid justify-items-start gap-3">
          <p role="alert" className={ALERT}>
            Your sign-in is too old to add a passkey. Sign in again to continue.
          </p>
          <Button size="lg" onClick={() => signOutToLogin(signOutHref)}>
            Sign in again
          </Button>
        </div>
      ) : null}

      {step.kind === "codes-loading" || step.kind === "codes-failed" || step.kind === "codes" ? (
        <>
          <ul className="grid gap-3.5 text-[15px]">
            <li className="grid grid-cols-[24px_1fr] items-center gap-3">
              <span className="flex size-6 items-center justify-center rounded-full bg-surface-overlay text-state-positive">
                <CheckIcon aria-hidden className="size-3.5" strokeWidth={2.5} />
              </span>
              <span>
                Passkey added <span className="text-muted-foreground">· {step.passkeyName}</span>
              </span>
            </li>
          </ul>
          <section className="grid justify-items-start gap-4" aria-labelledby="save-codes-heading">
            <div>
              <h2 id="save-codes-heading" className="text-[15px] font-semibold">
                Save your backup codes
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                If you lose your passkey, each code signs you in once. We only show them now.
              </p>
            </div>
            {step.kind === "codes-loading" ? (
              <InlineLoader label="Making your backup codes" className="justify-start" />
            ) : null}
            {step.kind === "codes-failed" ? (
              <>
                {/* Nothing to fix when trying again can't help: a plain line, not an error. */}
                <p
                  role={step.retry ? "alert" : "status"}
                  className={step.retry ? ALERT : "text-sm text-muted-foreground"}
                >
                  {step.error}
                </p>
                <div className="flex flex-wrap gap-3">
                  {step.retry ? (
                    <Button size="lg" variant="outline" onClick={() => getCodes(step.passkeyName)}>
                      Try again
                    </Button>
                  ) : null}
                  {/* The passkey is in; codes can also be made later on the Security page. */}
                  <Button size="lg" onClick={onDone}>
                    Continue
                  </Button>
                </div>
              </>
            ) : null}
            {step.kind === "codes" ? (
              <>
                <BackupCodesReveal
                  codes={step.codes}
                  email={email}
                  saved={step.saved}
                  onSavedChange={(saved) => setStep({ ...step, saved })}
                />
                <Button
                  size="lg"
                  onClick={() => finish(step)}
                  disabled={!step.saved || step.finishing}
                  aria-busy={step.finishing}
                >
                  Continue
                </Button>
              </>
            ) : null}
          </section>
        </>
      ) : null}

      {stepUpDialog}
    </div>
  );
}
