export type ProtectionTaskId = "passkey" | "backup-codes" | "sessions";

type OpenTask = {
  id: ProtectionTaskId;
  title: string;
  description: string;
  action: string;
};

type CompletedTask = {
  id: ProtectionTaskId;
  label: string;
  /** When it was completed, for the passkey steps. */
  at?: string | Date | null;
  /** What to say instead of a time. */
  note?: string;
};

export type Protection = {
  done: number;
  total: number;
  headline: string;
  subline: string;
  /** The first step still open; the others wait their turn. */
  openTask: OpenTask | null;
  completed: CompletedTask[];
};

/** The host's backup codes, as far as this checklist cares. */
export type BackupCodeFacts = {
  /** Codes of the current set not used yet. */
  unused: number;
  /** Codes in the current set, used or not; 0 when the host never had any. */
  total: number;
  /** "I've saved these codes" was ticked for the current set. */
  saved: boolean;
};

const LABELS: Record<ProtectionTaskId, string> = {
  passkey: "Passkey added",
  "backup-codes": "Backup codes saved",
  sessions: "Signed-in devices checked",
};

/**
 * The security page's checklist. Nothing here is stored: it is worked out
 * from the passkey, backup-code and session facts every time, so a new device
 * signing in reopens its step by itself.
 *
 * One passkey is the goal. A second one is welcome but is not asked for.
 * Backup codes count only once the host ticked "I've saved these codes" for
 * the current set and at least one of them is still unused. They stand in
 * for a passkey, so their step only appears once there is one: two steps
 * without a passkey, three with.
 */
export function deriveProtection(input: {
  passkeys: { createdAt?: string | Date | null }[];
  backupCodes: BackupCodeFacts;
  otherSessionCount: number;
}): Protection {
  const { otherSessionCount, backupCodes } = input;
  const byAge = [...input.passkeys].sort(
    (a, b) => new Date(a.createdAt ?? 0).getTime() - new Date(b.createdAt ?? 0).getTime(),
  );
  const hasPasskey = byAge.length >= 1;
  const codesSaved = backupCodes.saved && backupCodes.unused > 0;
  const sessionsClear = otherSessionCount === 0;

  const open: OpenTask[] = [];
  const completed: CompletedTask[] = [];

  if (hasPasskey) completed.push({ id: "passkey", label: LABELS.passkey, at: byAge[0].createdAt });
  else
    open.push({
      id: "passkey",
      title: "Add a passkey",
      description: "Sign in without codes.",
      action: "Add passkey",
    });

  if (!hasPasskey) {
    // No backup-codes step yet: the server refuses codes without a passkey.
  } else if (codesSaved)
    completed.push({
      id: "backup-codes",
      label: LABELS["backup-codes"],
      note: `${backupCodes.unused} of ${backupCodes.total} left`,
    });
  else
    open.push({
      id: "backup-codes",
      title: "Save backup codes",
      description:
        backupCodes.unused > 0
          ? "You haven't said you saved your codes. Get a new set and keep it somewhere safe."
          : "If you lose your passkey, a code signs you in once.",
      action: backupCodes.total > 0 ? "Get new codes" : "Get backup codes",
    });

  if (sessionsClear)
    completed.push({ id: "sessions", label: LABELS.sessions, note: "Only this device is signed in" });
  else
    open.push({
      id: "sessions",
      title: "Review signed-in devices",
      description:
        otherSessionCount === 1
          ? "1 other device is signed in."
          : `${otherSessionCount} other devices are signed in.`,
      action: "Review sessions",
    });

  let headline: string;
  let subline: string;
  if (!hasPasskey) {
    headline = "Secure your account";
    subline = "Add a passkey to sign in and confirm sensitive changes without codes.";
  } else if (open.length === 0) {
    headline = "Your account is fully protected";
    subline = "You have a passkey, backup codes and no unknown sessions.";
  } else {
    headline = open.length === 1 ? "One step left to full protection" : "Two steps left to full protection";
    subline = !codesSaved
      ? "Save backup codes so a lost passkey can't lock you out."
      : "You have a passkey and backup codes. Check the other devices that are signed in.";
  }

  return {
    done: completed.length,
    total: hasPasskey ? 3 : 2,
    headline,
    subline,
    openTask: open[0] ?? null,
    completed,
  };
}
