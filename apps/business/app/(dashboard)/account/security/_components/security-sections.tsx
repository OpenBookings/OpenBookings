import { StatusBadge } from "@/components/ui/status-badge";
import * as React from "react";
import { KeyRound, Laptop, RectangleEllipsis, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { InlineLoader } from "@/components/dashboard/inline-loader";
import { formatSecurityTimestamp } from "@/lib/security-timestamp";
import { describeDevice } from "@/lib/device";
import { DANGER_OUTLINE, PendingButton } from "./pending-button";

export type Passkey = {
  id: string;
  name?: string | null;
  createdAt?: string | Date | null;
  backedUp?: boolean;
};

export type Session = {
  token: string;
  userAgent?: string | null;
  createdAt?: string | Date | null;
  updatedAt?: string | Date | null;
};

export function passkeyLabel(passkey: Passkey): string {
  return passkey.name || "Unnamed passkey";
}

function Section({
  id,
  title,
  helper,
  action,
  headingRef,
  footnote,
  children,
}: {
  id: string;
  title: string;
  helper: string;
  action?: React.ReactNode;
  headingRef?: React.Ref<HTMLHeadingElement>;
  footnote?: string | null;
  children: React.ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 basis-64">
          <h2 id={id} ref={headingRef} tabIndex={-1} className="scroll-mt-6 text-base font-semibold outline-none">
            {title}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">{helper}</p>
        </div>
        {action}
      </div>
      {children}
      {footnote ? <p className="text-[13px] text-muted-foreground">{footnote}</p> : null}
    </section>
  );
}

function RowList({ children }: { children: React.ReactNode }) {
  return <Card className="gap-0 divide-y overflow-hidden py-0">{children}</Card>;
}

function Row({
  icon,
  name,
  chip,
  meta,
  actions,
  wrapName = false,
}: {
  icon: React.ReactNode;
  name: string;
  chip?: React.ReactNode;
  meta: string;
  actions?: React.ReactNode;
  /** Let a sentence wrap instead of cutting it short like a device name. */
  wrapName?: boolean;
}) {
  return (
    <li className="flex flex-wrap items-center gap-4 px-5 py-4">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-secondary text-muted-foreground">
        {icon}
      </span>
      <div className="min-w-0 flex-1 basis-40">
        <p className="flex items-center gap-2 text-sm font-medium">
          <span className={wrapName ? undefined : "truncate"} title={wrapName ? undefined : name}>
            {name}
          </span>
          {chip}
        </p>
        <p className="mt-0.5 text-[13px] text-muted-foreground">{meta}</p>
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </li>
  );
}

function LoadingRows({ what }: { what: string }) {
  return (
    <RowList>
      <InlineLoader label={`Loading ${what}`} />
    </RowList>
  );
}

function LoadError({ what, onRetry, retrying }: { what: string; onRetry: () => void; retrying: boolean }) {
  return (
    <Card role="alert" className="flex-row flex-wrap items-center justify-between gap-4 px-5 py-4">
      <p className="text-sm text-muted-foreground">Your {what} could not be loaded.</p>
      <PendingButton variant="outline" pending={retrying} onClick={onRetry}>
        Retry
      </PendingButton>
    </Card>
  );
}

type LoadState = { loading: boolean; failed: boolean; retrying: boolean; onRetry: () => void };

export function PasskeysSection({
  passkeys,
  load,
  onAdd,
  onRename,
  onRemove,
}: {
  passkeys: Passkey[];
  load: LoadState;
  onAdd: () => void;
  onRename: (passkey: Passkey) => void;
  onRemove: (passkey: Passkey) => void;
}) {
  const ready = !load.loading && !load.failed;
  return (
    <Section
      id="security-passkeys"
      title="Passkeys"
      helper="Sign in and confirm sensitive changes without codes."
      action={
        <PendingButton variant="outline" className="max-sm:w-full" disabled={!ready} onClick={onAdd}>
          Add passkey
        </PendingButton>
      }
      footnote={
        ready && passkeys.length > 0 ? "You cannot remove your last passkey. Add another one first." : null
      }
    >
      {load.loading ? (
        <LoadingRows what="passkeys" />
      ) : load.failed ? (
        <LoadError what="passkeys" onRetry={load.onRetry} retrying={load.retrying} />
      ) : passkeys.length > 0 ? (
        <RowList>
          <ul className="divide-y">
            {passkeys.map((passkey) => {
              const added = formatSecurityTimestamp(passkey.createdAt);
              return (
                <Row
                  key={passkey.id}
                  icon={<KeyRound aria-hidden className="size-5" />}
                  name={passkeyLabel(passkey)}
                  chip={
                    <Badge variant="secondary" className="text-muted-foreground">
                      {passkey.backedUp ? "Synced" : "This device only"}
                    </Badge>
                  }
                  meta={added ? `Added ${added}` : "Added earlier"}
                  actions={
                    <>
                      <PendingButton variant="outline" onClick={() => onRename(passkey)}>
                        Rename
                      </PendingButton>
                      <PendingButton variant="outline" className={DANGER_OUTLINE} onClick={() => onRemove(passkey)}>
                        Remove
                      </PendingButton>
                    </>
                  }
                />
              );
            })}
          </ul>
        </RowList>
      ) : null}
    </Section>
  );
}

export function SessionsSection({
  sessions,
  currentToken,
  load,
  headingRef,
  signingOutOthers,
  onSignOut,
  onSignOutOthers,
}: {
  /** Current session first, then most recently active. */
  sessions: Session[];
  currentToken: string | null;
  load: LoadState;
  headingRef: React.Ref<HTMLHeadingElement>;
  signingOutOthers: boolean;
  onSignOut: (session: Session) => void;
  onSignOutOthers: () => void;
}) {
  const ready = !load.loading && !load.failed;
  const others = sessions.filter((session) => session.token !== currentToken).length;
  return (
    <Section
      id="security-sessions"
      title="Active sessions"
      helper="Everywhere this account is signed in."
      headingRef={headingRef}
      action={
        <PendingButton
          variant="outline"
          className="max-sm:w-full"
          disabled={!ready || others === 0}
          pending={signingOutOthers}
          onClick={onSignOutOthers}
        >
          Sign out other sessions
        </PendingButton>
      }
      footnote={ready ? "Do not recognise a session? Sign it out, then remove any passkey you did not add." : null}
    >
      {load.loading ? (
        <LoadingRows what="sessions" />
      ) : load.failed ? (
        <LoadError what="sessions" onRetry={load.onRetry} retrying={load.retrying} />
      ) : (
        <RowList>
          <ul className="divide-y">
            {sessions.map((session) => {
              const current = session.token === currentToken;
              const signedIn = formatSecurityTimestamp(session.createdAt);
              return (
                <Row
                  key={session.token}
                  icon={<Laptop aria-hidden className="size-5" />}
                  name={describeDevice(session.userAgent)}
                  chip={
                    current ? (
                      <StatusBadge tone="positive">This device</StatusBadge>
                    ) : null
                  }
                  meta={signedIn ? `Signed in ${signedIn}` : "Signed in earlier"}
                  actions={
                    current ? null : (
                      <PendingButton
                        variant="outline"
                        className={DANGER_OUTLINE}
                        disabled={signingOutOthers}
                        onClick={() => onSignOut(session)}
                      >
                        Sign out
                      </PendingButton>
                    )
                  }
                />
              );
            })}
          </ul>
          {others === 0 ? (
            <p className="px-5 py-3.5 text-sm text-muted-foreground">No other devices are signed in.</p>
          ) : null}
        </RowList>
      )}
    </Section>
  );
}

/** The host's backup codes, as the page reads them (lib/security/backup-codes.ts). */
export type BackupCodesInfo = { unused: number; total: number; madeAt: string | null };

export function BackupCodesSection({
  codes,
  hasPasskey,
  load,
  pending,
  onNewCodes,
}: {
  codes: BackupCodesInfo | null;
  hasPasskey: boolean;
  load: LoadState;
  /** New codes are being made straight from this button (no unused codes to lose). */
  pending: boolean;
  onNewCodes: () => void;
}) {
  const ready = !load.loading && !load.failed && codes !== null;
  const made = formatSecurityTimestamp(codes?.madeAt);
  let name = "No backup codes yet";
  let meta = hasPasskey
    ? "Get a set of 10 and keep them somewhere safe."
    : "Add a passkey first, then get a set of 10.";
  if (codes && codes.total > 0) {
    name = codes.unused > 0 ? `${codes.unused} of ${codes.total} left` : "No codes left";
    meta = codes.unused > 0 ? (made ? `Made ${made}` : "Made earlier") : "Every code has been used. Get a new set.";
  }
  return (
    <Section
      id="security-backup-codes"
      title="Backup codes"
      helper="For when your passkey isn’t with you. Each code works once."
      action={
        <PendingButton
          variant="outline"
          className="max-sm:w-full"
          disabled={!ready || !hasPasskey}
          pending={pending}
          onClick={onNewCodes}
        >
          {codes && codes.total > 0 ? "Get new codes" : "Get backup codes"}
        </PendingButton>
      }
    >
      {load.loading ? (
        <LoadingRows what="backup codes" />
      ) : load.failed || !codes ? (
        <LoadError what="backup codes" onRetry={load.onRetry} retrying={load.retrying} />
      ) : (
        <RowList>
          <ul>
            <Row icon={<RectangleEllipsis aria-hidden className="size-5" />} name={name} meta={meta} />
          </ul>
        </RowList>
      )}
    </Section>
  );
}

/** Which of the team choices is being saved. */
export type TeamPending = "optional" | "require" | "switch" | null;

/**
 * Whether everyone on the team needs a passkey. Owners and general managers
 * only. Until someone chooses it asks the question; after that it is a switch.
 * The anchor `#team` is what the Overview checklist's "Team passkeys" row links to.
 */
export function TeamSection({
  choice,
  headingRef,
  pending,
  onChoose,
}: {
  choice: { decided: boolean; required: boolean };
  headingRef?: React.Ref<HTMLHeadingElement>;
  pending: TeamPending;
  onChoose: (required: boolean, which: Exclude<TeamPending, null>) => void;
}) {
  const busy = pending !== null;
  const optionalNote = "Optional now: others are asked once and can say “Not now”.";
  return (
    <Section
      id="team"
      title="Your team"
      helper="Only owners and general managers see this."
      headingRef={headingRef}
    >
      <RowList>
        <ul>
          {choice.decided ? (
            <Row
              icon={<Users aria-hidden className="size-5" />}
              name="Require passkeys for everyone"
              meta={choice.required ? "Everyone adds a passkey the next time they sign in." : optionalNote}
              actions={
                <Switch
                  checked={choice.required}
                  disabled={busy}
                  aria-busy={pending === "switch" || undefined}
                  aria-label="Require passkeys for everyone"
                  onCheckedChange={(next) => onChoose(next, "switch")}
                />
              }
            />
          ) : (
            <Row
              icon={<Users aria-hidden className="size-5" />}
              name="Require passkeys for everyone on your team?"
              meta={optionalNote}
              wrapName
              actions={
                <>
                  <PendingButton
                    variant="outline"
                    className="max-sm:flex-1"
                    disabled={busy}
                    pending={pending === "optional"}
                    onClick={() => onChoose(false, "optional")}
                  >
                    Keep it optional
                  </PendingButton>
                  <PendingButton
                    variant="outline"
                    className="max-sm:flex-1"
                    disabled={busy}
                    pending={pending === "require"}
                    onClick={() => onChoose(true, "require")}
                  >
                    Require for everyone
                  </PendingButton>
                </>
              }
            />
          )}
        </ul>
      </RowList>
    </Section>
  );
}
