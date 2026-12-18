"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bell } from "lucide-react";
import { toast } from "sonner";
import { authClient } from "@/lib/auth-client";
import { describeDevice } from "@/lib/device";
import { Card } from "@/components/ui/card";
import { InlineLoader } from "@/components/dashboard/inline-loader";
import { PageHeader } from "@/components/dashboard/page-header";
import { useStepUp } from "@/components/security/step-up-dialog";
import { rememberPasskey } from "@/lib/passkey-hint";
import { isPasskeyPromptCancelled, passkeyErrorMessage } from "@/lib/passkey-errors";
import { deriveProtection, type ProtectionTaskId } from "@/lib/security-tasks";
import { toStepUpResult } from "@/lib/security/action-result";
import { STALE_CODES_CODE } from "@/lib/security/passkey-flow";
import {
  confirmBackupCodesSaved,
  issueFirstBackupCodes,
  regenerateBackupCodes,
  securityStatus,
  setTeamPasskeyRequirement,
  type SecurityStatus,
} from "@/lib/security/actions";
import {
  BackupCodesDialog,
  LastPasskeyDialog,
  NewCodesDialog,
  PasskeyNameDialog,
  RemovePasskeyDialog,
  type ActionResult,
} from "./_components/passkey-dialogs";
import { ProtectionCard } from "./_components/protection-card";
import {
  BackupCodesSection,
  PasskeysSection,
  SessionsSection,
  TeamSection,
  passkeyLabel,
  type Passkey,
  type Session,
  type TeamPending,
} from "./_components/security-sections";

/** Which dialog is open, and for which passkey. One at a time. */
type OpenDialog =
  | { kind: "add" }
  | { kind: "rename"; passkey: Passkey }
  | { kind: "remove"; passkey: Passkey }
  | { kind: "last"; passkey: Passkey }
  | { kind: "new-codes" }
  /** `first`: the set that comes with the first passkey. */
  | { kind: "codes"; codes: string[]; first?: boolean }
  | null;

/** What a guarded security action comes back as: its own result, or a refusal, or a dismissed prompt. */
type Guarded<T> = (T & { ok: true }) | { ok?: false; error?: { code?: string; message?: string } | null } | null | undefined;

function activity(session: Session): number {
  return new Date(session.updatedAt ?? session.createdAt ?? 0).getTime();
}

export function SecurityPanel() {
  const [loading, setLoading] = useState(true);
  const [retrying, setRetrying] = useState(false);
  const [passkeysFailed, setPasskeysFailed] = useState(false);
  const [sessionsFailed, setSessionsFailed] = useState(false);

  const [passkeys, setPasskeys] = useState<Passkey[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [currentToken, setCurrentToken] = useState<string | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  // Setup for the authenticator app is no longer offered here; a host who
  // enabled one earlier can still use it to pass the step-up check.
  const [twoFactorEnabled, setTwoFactorEnabled] = useState(false);
  // Backup codes and the team choice: ours, not Better Auth's.
  const [status, setStatus] = useState<SecurityStatus | null>(null);
  const [statusFailed, setStatusFailed] = useState(false);
  const [makingCodes, setMakingCodes] = useState(false);
  const [teamPending, setTeamPending] = useState<TeamPending>(null);
  const teamHeading = useRef<HTMLHeadingElement>(null);

  const [dialog, setDialog] = useState<OpenDialog>(null);
  const [signingOutOthers, setSigningOutOthers] = useState(false);
  const sessionsHeading = useRef<HTMLHeadingElement>(null);

  // Adding or removing a factor is gated: the server asks for a fresh check
  // first, and this turns that refusal into a prompt instead of an error.
  const { guard, dialog: stepUpDialog } = useStepUp({
    hasPasskey: passkeys.length > 0,
    hasAuthenticator: twoFactorEnabled,
  });

  // Reloads the lists. A list that fails to load keeps what it last showed
  // out of sight behind its own retry card; the other one is unaffected.
  const refresh = useCallback(async () => {
    try {
      const [passkeyResult, sessionsResult, current, statusResult] = await Promise.all([
        authClient.passkey.listUserPasskeys(),
        authClient.listSessions(),
        authClient.getSession(),
        securityStatus().catch(() => null),
      ]);
      if (statusResult?.ok) setStatus(statusResult);
      setStatusFailed(!statusResult?.ok);
      if (passkeyResult.data) setPasskeys(passkeyResult.data as Passkey[]);
      if (sessionsResult.data) setSessions(sessionsResult.data as Session[]);
      if (current.data) {
        setCurrentToken(current.data.session.token);
        setEmail(current.data.user.email);
        const user = current.data.user as { twoFactorEnabled?: boolean | null };
        setTwoFactorEnabled(!!user.twoFactorEnabled);
      }
      setPasskeysFailed(!passkeyResult.data);
      // Without the current session there is no telling which row is this device.
      setSessionsFailed(!sessionsResult.data || !current.data);
    } catch {
      // The request never answered: both lists show their retry cards.
      setPasskeysFailed(true);
      setSessionsFailed(true);
      setStatusFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Load-on-mount: refresh() fetches passkeys, sessions and the 2FA flag and
    // sets them. Left as an effect deliberately; reworking it means
    // restructuring the panel's data flow, which does not belong in a lint pass.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, [refresh]);

  const retry = async () => {
    setRetrying(true);
    try {
      await refresh();
    } catch {
      // Still failing; the retry card stays.
    } finally {
      setRetrying(false);
    }
  };

  const orderedSessions = useMemo(
    () =>
      [...sessions].sort((a, b) => {
        if (a.token === currentToken) return -1;
        if (b.token === currentToken) return 1;
        return activity(b) - activity(a);
      }),
    [sessions, currentToken],
  );
  const otherSessions = orderedSessions.filter((session) => session.token !== currentToken);
  const codes = status?.backupCodes ?? null;
  const protection = deriveProtection({
    passkeys,
    backupCodes: {
      unused: codes?.unused ?? 0,
      total: codes?.total ?? 0,
      saved: !!codes?.savedAt,
    },
    otherSessionCount: otherSessions.length,
  });

  // The Overview checklist's "Team passkeys" row links to #team, which only
  // exists once the status has loaded: scroll there then, once.
  const teamScrolled = useRef(false);
  const teamShown = !!status?.team;
  useEffect(() => {
    if (!teamShown || teamScrolled.current || window.location.hash !== "#team") return;
    teamScrolled.current = true;
    const heading = teamHeading.current;
    if (!heading) return;
    heading.scrollIntoView({ block: "start" });
    heading.focus({ preventScroll: true });
  }, [teamShown]);

  /** Makes a new set (after the passkey check, if the server asks) and shows it. */
  const makeNewCodes = async (): Promise<ActionResult> => {
    try {
      const result = (await guard(async () => toStepUpResult(await regenerateBackupCodes()))) as Guarded<{
        codes: string[];
      }>;
      if (result?.ok) {
        setDialog({ kind: "codes", codes: result.codes });
        // The old set is gone whatever happens next.
        void refresh();
        return { ok: true };
      }
      // No message: the passkey prompt was dismissed.
      return { ok: false, error: result?.error?.message ?? undefined };
    } catch {
      return { ok: false, error: "Could not get new codes. Check your connection and try again." };
    }
  };

  /** Unused codes would stop working: ask first. Without any, there is nothing to lose. */
  const startNewCodes = async () => {
    if ((codes?.unused ?? 0) > 0) return setDialog({ kind: "new-codes" });
    setMakingCodes(true);
    try {
      const result = await makeNewCodes();
      if (!result.ok && result.error) toast.error(result.error);
    } finally {
      setMakingCodes(false);
    }
  };

  /** "I've saved these codes" for the set on screen, named by one of its codes. */
  const codesSaved = async (shownCode: string): Promise<ActionResult> => {
    try {
      const result = toStepUpResult(await confirmBackupCodesSaved(shownCode));
      if (!result.ok) {
        // Another tab replaced this set: the page should show the new one's state.
        if (result.error.code === STALE_CODES_CODE) void refresh();
        return { ok: false, error: result.error.message, code: result.error.code };
      }
      toast.success("Backup codes saved");
      await refresh();
      return { ok: true };
    } catch {
      return { ok: false, error: "Could not save that. Check your connection and try again." };
    }
  };

  const chooseTeam = async (required: boolean, which: Exclude<TeamPending, null>) => {
    setTeamPending(which);
    try {
      const result = (await guard(async () =>
        toStepUpResult(await setTeamPasskeyRequirement(required)),
      )) as Guarded<object>;
      if (result?.ok) {
        toast.success(required ? "Everyone on your team now needs a passkey" : "Passkeys stay optional for your team");
        await refresh();
      } else if (result?.error?.message) {
        toast.error(result.error.message);
      }
    } catch {
      toast.error("Could not save that. Check your connection and try again.");
    } finally {
      setTeamPending(null);
    }
  };

  const addPasskey = async (name: string): Promise<ActionResult> => {
    try {
      const result = await guard(() =>
        authClient.passkey.addPasskey({ name: name || describeDevice(navigator.userAgent) }),
      );
      if (result?.error) {
        // Dismissing the browser's prompt leaves the dialog as it was.
        if (isPasskeyPromptCancelled(result.error)) return { ok: false };
        return {
          ok: false,
          error: passkeyErrorMessage(result.error, "Could not add the passkey. Try again."),
        };
      }
      // No error and no data: the verification prompt was dismissed.
      if (!(result && "data" in result && result.data)) return { ok: false };
      // The login page may now open the passkey prompt on this browser.
      rememberPasskey();
      toast.success("Passkey added");
      // Whoever adds their first passkey also gets backup codes, as on the
      // setup page. The server refuses if a set exists (CODES_EXIST).
      if (passkeys.length === 0 && (codes?.total ?? 0) === 0) await showFirstCodes();
      await refresh();
      return { ok: true };
    } catch {
      return { ok: false, error: "Passkeys are not supported on this device or browser." };
    }
  };

  /** The first set, right after the first passkey; shown in the same dialog as new codes. */
  const showFirstCodes = async () => {
    try {
      const result = toStepUpResult(await issueFirstBackupCodes());
      if (result.ok) setDialog({ kind: "codes", codes: result.codes, first: true });
      else if (result.error.code !== "CODES_EXIST") toast.error(result.error.message);
    } catch {
      toast.error("Could not make your backup codes. Get them from Backup codes below.");
    }
  };

  const renamePasskey = async (passkey: Passkey, name: string): Promise<ActionResult> => {
    try {
      const result = await authClient.passkey.updatePasskey({ id: passkey.id, name });
      if (result.error) {
        return { ok: false, error: passkeyErrorMessage(result.error, "Could not rename the passkey. Try again.") };
      }
      toast.success("Passkey renamed");
      await refresh();
      return { ok: true };
    } catch {
      return { ok: false, error: "Could not rename the passkey. Check your connection and try again." };
    }
  };

  const removePasskey = async (passkey: Passkey): Promise<ActionResult> => {
    try {
      const result = await guard(() => authClient.passkey.deletePasskey({ id: passkey.id }));
      if (result?.error) {
        // The server may know better than this page did (LAST_PASSKEY).
        await refresh();
        return { ok: false, error: passkeyErrorMessage(result.error, "Could not remove the passkey. Try again.") };
      }
      if (!(result && "data" in result && result.data)) return { ok: false };
      toast.success("Passkey removed");
      await refresh();
      return { ok: true };
    } catch {
      return { ok: false, error: "Could not remove the passkey. Check your connection and try again." };
    }
  };

  const signOutSession = async (session: Session) => {
    // Gone at once; put back if the server did not agree.
    setSessions((list) => list.filter((s) => s.token !== session.token));
    const restore = () => {
      setSessions((list) => (list.some((s) => s.token === session.token) ? list : [...list, session]));
      toast.error("Could not sign that session out. Try again.");
    };
    try {
      const result = await authClient.revokeSession({ token: session.token });
      if (result.error) restore();
      else toast.success("Session signed out");
    } catch {
      restore();
    }
  };

  const signOutOthers = async () => {
    const count = otherSessions.length;
    setSigningOutOthers(true);
    try {
      const result = await authClient.revokeOtherSessions();
      if (result.error) toast.error("Could not sign the other sessions out. Try again.");
      else toast.success(`Signed out of ${count} other ${count === 1 ? "session" : "sessions"}`);
    } catch {
      toast.error("Could not sign the other sessions out. Check your connection and try again.");
    } finally {
      await refresh().catch(() => {});
      setSigningOutOthers(false);
    }
  };

  const onTask = (task: ProtectionTaskId) => {
    if (task === "passkey") return setDialog({ kind: "add" });
    if (task === "backup-codes") return void startNewCodes();
    const heading = sessionsHeading.current;
    if (!heading) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    heading.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
    heading.focus({ preventScroll: true });
  };

  const close = () => setDialog(null);
  const load = { loading, retrying, onRetry: () => void retry() };

  return (
    <>
      {stepUpDialog}

      <PageHeader
        title="Security"
        description="Your passkeys, backup codes, and the devices signed in to your account."
      />

      {loading ? (
        <Card className="p-6">
          <InlineLoader label="Loading your account protection" />
        </Card>
      ) : passkeysFailed || sessionsFailed || statusFailed ? null : (
        <ProtectionCard protection={protection} onAction={onTask} />
      )}

      <PasskeysSection
        passkeys={passkeys}
        load={{ ...load, failed: passkeysFailed }}
        onAdd={() => setDialog({ kind: "add" })}
        onRename={(passkey) => setDialog({ kind: "rename", passkey })}
        onRemove={(passkey) =>
          // Nothing is sent for the last one; the server would refuse it anyway.
          setDialog({ kind: passkeys.length === 1 ? "last" : "remove", passkey })
        }
      />

      <BackupCodesSection
        codes={codes}
        hasPasskey={passkeys.length > 0}
        load={{ ...load, failed: statusFailed }}
        pending={makingCodes}
        onNewCodes={() => void startNewCodes()}
      />

      <SessionsSection
        sessions={orderedSessions}
        currentToken={currentToken}
        load={{ ...load, failed: sessionsFailed }}
        headingRef={sessionsHeading}
        signingOutOthers={signingOutOthers}
        onSignOut={(session) => void signOutSession(session)}
        onSignOutOthers={() => void signOutOthers()}
      />

      {status?.team ? (
        <TeamSection
          choice={status.team}
          headingRef={teamHeading}
          pending={teamPending}
          onChoose={(required, which) => void chooseTeam(required, which)}
        />
      ) : null}

      <p className="flex items-start gap-2 border-t pt-5 text-[13px] text-muted-foreground">
        <Bell aria-hidden className="mt-0.5 size-4 shrink-0" />
        Every owner is emailed whenever a new device signs in.
      </p>

      <PasskeyNameDialog
        open={dialog?.kind === "add" || dialog?.kind === "rename"}
        mode={dialog?.kind === "rename" ? "rename" : "add"}
        initialName={dialog?.kind === "rename" ? (dialog.passkey.name ?? "") : ""}
        email={email}
        onSubmit={(name) =>
          dialog?.kind === "rename" ? renamePasskey(dialog.passkey, name) : addPasskey(name)
        }
        // Adding the first passkey may have moved on to its backup codes: keep those open.
        onClose={() => setDialog((open) => (open?.kind === "codes" ? open : null))}
      />
      <RemovePasskeyDialog
        open={dialog?.kind === "remove"}
        name={dialog?.kind === "remove" ? passkeyLabel(dialog.passkey) : ""}
        onConfirm={() =>
          dialog?.kind === "remove" ? removePasskey(dialog.passkey) : Promise.resolve({ ok: false })
        }
        onClose={close}
      />
      <NewCodesDialog
        open={dialog?.kind === "new-codes"}
        unused={codes?.unused ?? 0}
        onConfirm={makeNewCodes}
        onClose={close}
      />
      <BackupCodesDialog
        codes={dialog?.kind === "codes" ? dialog.codes : null}
        first={dialog?.kind === "codes" && dialog.first === true}
        email={email}
        onDone={() => (dialog?.kind === "codes" ? codesSaved(dialog.codes[0] ?? "") : Promise.resolve({ ok: false }))}
        onClose={close}
      />
      <LastPasskeyDialog
        open={dialog?.kind === "last"}
        name={dialog?.kind === "last" ? passkeyLabel(dialog.passkey) : ""}
        onAddAnother={() => setDialog({ kind: "add" })}
        onClose={close}
      />
    </>
  );
}
