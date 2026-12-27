"use client";

import { SUPPORT_EMAIL } from "@openbookings/site-config";
import { useEffect, useId, useRef, useState } from "react";
import { KeyRoundIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DOOR_BUTTON } from "@/components/door/DoorMessage";
import { DoorArt } from "@/components/door/PeepholeDoor";
import { GateSignOut } from "@/components/security/gate-sign-out";
import { authClient } from "@/lib/auth-client";
import { rememberPasskey } from "@/lib/passkey-hint";
import { isPasskeyPromptCancelled, passkeyErrorMessage } from "@/lib/passkey-errors";
import { confirmWithBackupCode } from "@/lib/security/actions";
import { backupCodeOutcome } from "@/lib/security/passkey-flow";

const SUPPORT = `mailto:${SUPPORT_EMAIL}?subject=I%20lost%20my%20passkey`;
const QUIET_LINK = "underline decoration-white/35 underline-offset-[3px] hover:text-white";

type View = "passkey" | "code";

/**
 * The confirm page's card: one white "Use your passkey" button, a quiet
 * "Use a backup code" link that swaps in one field and Confirm, the lockout
 * ("Too many tries", the door's "back in a minute" hanger), and always the
 * help line and Sign out.
 *
 * The passkey prompt opens by itself on load, as on the login page: the host
 * just came from an email link and has a passkey. Dismissing it leaves the
 * buttons. After a passkey or a code, a full navigation to `doneHref`: the
 * server reads the gate afresh for the confirmed session.
 */
export function ConfirmCard({ email, doneHref, signOutHref }: { email: string; doneHref: string; signOutHref: string }) {
  const [view, setView] = useState<View>("passkey");
  const [locked, setLocked] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const codeField = useId();

  const done = () => window.location.replace(doneHref);

  const confirmWithPasskey = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await authClient.signIn.passkey();
      if (result && !result.error) {
        rememberPasskey();
        return done();
      }
      if (result?.error && !isPasskeyPromptCancelled(result.error)) {
        setError(passkeyErrorMessage(result.error, "That passkey didn't work. Try again, or use a backup code."));
      }
    } catch {
      setError("Passkeys are not supported on this device or browser. Use a backup code.");
    }
    setBusy(false);
  };

  // Once per mount: a second ceremony would cancel the prompt on screen.
  const prompted = useRef(false);
  useEffect(() => {
    if (prompted.current || typeof window.PublicKeyCredential === "undefined") return;
    prompted.current = true;
    authClient.signIn
      .passkey()
      .then((result) => {
        if (result && !result.error) {
          rememberPasskey();
          window.location.replace(doneHref);
        }
      })
      .catch(() => {
        // Dismissed or not available: the buttons are there.
      });
  }, [doneHref]);

  const submitCode = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!code.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const outcome = backupCodeOutcome(await confirmWithBackupCode(code.trim()));
      if (outcome.kind === "confirmed") return done();
      if (outcome.kind === "locked") {
        setLocked(true);
        setView("passkey");
      } else {
        // The typed code stays, so a typo can be fixed.
        setError(outcome.message);
      }
    } catch {
      setError("Something went wrong. Check your connection and try again.");
    }
    setBusy(false);
  };

  const passkeyButton = (
    <Button type="button" className={`${DOOR_BUTTON} gap-2`} onClick={confirmWithPasskey} disabled={busy}>
      <KeyRoundIcon aria-hidden className="size-[17px]" />
      Use your passkey
    </Button>
  );
  const alert = error ? (
    <p role="alert" className="mt-2.5 w-full rounded-md bg-red-500/20 px-2 py-1.5 text-center text-sm text-red-100">
      {error}
    </p>
  ) : null;

  return (
    <>
      <DoorArt state={locked ? "away" : "home"} />
      {locked ? (
        <>
          <h1 className="font-serif text-4xl leading-[1.05] sm:text-[40px]">Too many tries</h1>
          <p className="mt-3 text-[15px] text-white/70">Wait a few minutes, then try a code again.</p>
          {passkeyButton}
          {alert}
          <p className="mt-3.5 text-sm text-white/75">
            {/* Back to the field in place: a reload would open the passkey prompt again. */}
            <button
              type="button"
              className={QUIET_LINK}
              onClick={() => {
                setError(null);
                setCode("");
                setLocked(false);
                setView("code");
              }}
            >
              Try a code again
            </button>
          </p>
        </>
      ) : (
        <>
          <h1 className="font-serif text-4xl leading-[1.05] sm:text-[40px]">Confirm it&apos;s you</h1>
          <p className="mt-4 inline-flex max-w-full items-center gap-2.5 rounded-full border border-white/15 bg-white/[0.07] py-1.5 pr-4 pl-1.5 text-[15px] font-medium">
            <span
              aria-hidden
              className="peephole-initial grid size-7 shrink-0 place-items-center rounded-full bg-[#1c1c20] text-[13px] font-semibold"
            >
              {email.charAt(0).toUpperCase()}
            </span>
            <span className="text-left break-all">{email}</span>
          </p>
          {view === "passkey" ? (
            <>
              {passkeyButton}
              {alert}
              <p className="mt-3.5 text-sm text-white/75">
                <button
                  type="button"
                  className={QUIET_LINK}
                  onClick={() => {
                    setError(null);
                    setView("code");
                  }}
                >
                  Use a backup code
                </button>
              </p>
            </>
          ) : (
            <form className="contents" onSubmit={submitCode}>
              <label htmlFor={codeField} className="sr-only">
                Backup code
              </label>
              <input
                id={codeField}
                value={code}
                onChange={(event) => setCode(event.target.value)}
                placeholder="xxxx-xxxx-xxxx-xxxx"
                autoComplete="one-time-code"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                autoFocus
                aria-invalid={error ? true : undefined}
                className="mt-6 h-12 w-full rounded-xl border border-white/20 bg-white/[0.07] text-center font-mono text-[17px] tracking-[0.04em] text-white outline-none placeholder:text-white/35 focus-visible:border-white/50 aria-invalid:border-red-300/60"
              />
              {alert}
              <Button type="submit" className={`${DOOR_BUTTON} mt-3`} disabled={busy || !code.trim()}>
                Confirm
              </Button>
              <p className="mt-3.5 text-sm text-white/75">
                <button
                  type="button"
                  className={QUIET_LINK}
                  onClick={() => {
                    setError(null);
                    setView("passkey");
                  }}
                >
                  Use your passkey instead
                </button>
              </p>
            </form>
          )}
        </>
      )}
      <p className="mt-6 text-[13px] leading-normal text-white/55">
        Lost your passkey? Ask an owner or general manager to reset it, or{" "}
        <a href={SUPPORT} className={QUIET_LINK}>
          contact support
        </a>
        .
      </p>
      <p className="mt-2.5 text-[13.5px] text-white/55">
        <GateSignOut loginHref={signOutHref} className={QUIET_LINK} />
      </p>
    </>
  );
}
