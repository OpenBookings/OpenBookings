"use client";

import * as React from "react";
import { TriangleAlert } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { BackupCodesReveal } from "@/components/security/backup-codes-reveal";
import { runAction } from "@/lib/run-action";
import { STALE_CODES_CODE } from "@/lib/security/passkey-flow";
import { DANGER_OUTLINE, PendingButton } from "./pending-button";

/** Longest label a passkey can be given on this page. */
const PASSKEY_NAME_MAX = 40;

const SUGGESTIONS = ["iPhone", "Security key", "Work laptop"];

/**
 * What a dialog's action came to. Not ok without an error means nothing
 * happened and nothing needs saying: the host dismissed a prompt.
 */
export type ActionResult = { ok: true } | { ok: false; error?: string; code?: string };

function Shell({
  open,
  onClose,
  wide = false,
  children,
}: {
  open: boolean;
  /** Left out, the dialog only closes from its own buttons. */
  onClose?: () => void;
  wide?: boolean;
  children: React.ReactNode;
}) {
  const hold = onClose ? undefined : (event: Event) => event.preventDefault();
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose?.()}>
      <DialogContent
        showCloseButton={false}
        onEscapeKeyDown={hold}
        onInteractOutside={hold}
        className={`gap-5 rounded-2xl bg-card p-7 ${wide ? "sm:max-w-[540px]" : "sm:max-w-[460px]"}`}
      >
        {/* Mounted only while open, so nothing typed survives into the next one. */}
        {open ? children : null}
      </DialogContent>
    </Dialog>
  );
}

/** Runs the dialog's action, holding the button busy and keeping any error. */
function useAction(run: () => Promise<ActionResult>, onDone: () => void) {
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const start = async () => {
    setPending(true);
    setError(null);
    const outcome = await runAction(run, { onSettled: () => setPending(false) });
    const result: ActionResult = outcome.ok ? outcome.value : { ok: false, error: outcome.message };
    if (result.ok) onDone();
    else setError(result.error ?? null);
  };
  return { pending, error, start };
}

export function PasskeyNameDialog({
  open,
  mode,
  initialName = "",
  email,
  onSubmit,
  onClose,
}: {
  open: boolean;
  mode: "add" | "rename";
  initialName?: string;
  email?: string | null;
  onSubmit: (name: string) => Promise<ActionResult>;
  onClose: () => void;
}) {
  return (
    <Shell open={open} onClose={onClose}>
      <NameForm mode={mode} initialName={initialName} email={email} onSubmit={onSubmit} onClose={onClose} />
    </Shell>
  );
}

function NameForm({
  mode,
  initialName,
  email,
  onSubmit,
  onClose,
}: {
  mode: "add" | "rename";
  initialName: string;
  email?: string | null;
  onSubmit: (name: string) => Promise<ActionResult>;
  onClose: () => void;
}) {
  const [name, setName] = React.useState(initialName);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const { pending, error, start } = useAction(() => onSubmit(name.trim()), onClose);
  const adding = mode === "add";

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        void start();
      }}
    >
      <DialogHeader>
        <DialogTitle>{adding ? "Add a passkey" : "Rename passkey"}</DialogTitle>
        <DialogDescription>
          Give it a name so you can tell your passkeys apart later.
        </DialogDescription>
      </DialogHeader>

      <div className="flex flex-col gap-2">
        <Label htmlFor="passkey-name">Name</Label>
        <Input
          ref={inputRef}
          id="passkey-name"
          autoFocus
          autoComplete="off"
          className="h-11 bg-background dark:bg-background"
          placeholder="e.g. iPhone, YubiKey"
          maxLength={PASSKEY_NAME_MAX}
          value={name}
          onChange={(event) => setName(event.target.value)}
          aria-describedby="passkey-name-help"
          aria-invalid={error ? true : undefined}
        />
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          spacing={2}
          value={SUGGESTIONS.includes(name) ? name : ""}
          onValueChange={(suggestion) => {
            if (suggestion) setName(suggestion);
            inputRef.current?.focus();
          }}
          aria-label="Suggested names"
          className="flex-wrap"
        >
          {SUGGESTIONS.map((suggestion) => (
            <ToggleGroupItem key={suggestion} value={suggestion} className="text-xs">
              {suggestion}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <p id="passkey-name-help" className="text-[13px] text-muted-foreground">
          Only shown here. On your device the passkey is saved under {email || "your email address"}.
        </p>
        <p aria-live="polite" className="text-[13px] text-(--red-11) empty:hidden">
          {error}
        </p>
      </div>

      {adding ? (
        <p className="rounded-lg border bg-background px-3.5 py-3 text-[13px] text-muted-foreground">
          Next, your browser will ask you to confirm with Touch ID, your phone, or a security key.
        </p>
      ) : null}

      <DialogFooter>
        <PendingButton type="button" variant="outline" onClick={onClose}>
          Cancel
        </PendingButton>
        <PendingButton type="submit" pending={pending} disabled={!adding && !name.trim()}>
          {adding ? "Continue" : "Save"}
        </PendingButton>
      </DialogFooter>
    </form>
  );
}

export function RemovePasskeyDialog({
  open,
  name,
  onConfirm,
  onClose,
}: {
  open: boolean;
  name: string;
  onConfirm: () => Promise<ActionResult>;
  onClose: () => void;
}) {
  return (
    <Shell open={open} onClose={onClose}>
      <RemoveBody name={name} onConfirm={onConfirm} onClose={onClose} />
    </Shell>
  );
}

function RemoveBody({
  name,
  onConfirm,
  onClose,
}: {
  name: string;
  onConfirm: () => Promise<ActionResult>;
  onClose: () => void;
}) {
  const { pending, error, start } = useAction(onConfirm, onClose);
  return (
    <>
      <DialogHeader>
        <DialogTitle className="leading-snug break-words">Remove {name}?</DialogTitle>
        <DialogDescription>You will no longer be able to sign in with this passkey.</DialogDescription>
      </DialogHeader>
      <p aria-live="polite" className="text-[13px] text-(--red-11) empty:hidden">
        {error}
      </p>
      <DialogFooter>
        <PendingButton variant="outline" onClick={onClose}>
          Cancel
        </PendingButton>
        <PendingButton variant="outline" className={DANGER_OUTLINE} pending={pending} onClick={() => void start()}>
          Remove
        </PendingButton>
      </DialogFooter>
    </>
  );
}

export function LastPasskeyDialog({
  open,
  name,
  onAddAnother,
  onClose,
}: {
  open: boolean;
  name: string;
  onAddAnother: () => void;
  onClose: () => void;
}) {
  return (
    <Shell open={open} onClose={onClose}>
      <DialogHeader>
        <span className="mb-2 flex size-10 items-center justify-center rounded-lg bg-state-attention/15 text-state-attention max-sm:mx-auto">
          <TriangleAlert aria-hidden className="size-5" />
        </span>
        <DialogTitle>Add another passkey first</DialogTitle>
        <DialogDescription className="break-words">
          {name} is your only passkey. Removing it would leave your account without one, so we
          keep it until you have added another one.
        </DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <PendingButton variant="outline" onClick={onClose}>
          Cancel
        </PendingButton>
        <PendingButton autoFocus onClick={onAddAnother}>
          Add another passkey
        </PendingButton>
      </DialogFooter>
    </Shell>
  );
}

/**
 * "Get new codes" while unused ones exist: say what stops working first.
 * `onConfirm` moves the page on to the codes itself, so nothing closes here
 * on success.
 */
export function NewCodesDialog({
  open,
  unused,
  onConfirm,
  onClose,
}: {
  open: boolean;
  unused: number;
  onConfirm: () => Promise<ActionResult>;
  onClose: () => void;
}) {
  return (
    <Shell open={open} onClose={onClose}>
      <NewCodesBody unused={unused} onConfirm={onConfirm} onClose={onClose} />
    </Shell>
  );
}

function NewCodesBody({
  unused,
  onConfirm,
  onClose,
}: {
  unused: number;
  onConfirm: () => Promise<ActionResult>;
  onClose: () => void;
}) {
  const { pending, error, start } = useAction(onConfirm, () => {});
  return (
    <>
      <DialogHeader>
        <DialogTitle>Get new backup codes?</DialogTitle>
        <DialogDescription>
          Your {unused} unused {unused === 1 ? "code stops" : "codes stop"} working straight away.
        </DialogDescription>
      </DialogHeader>
      <p aria-live="polite" className="text-[13px] text-(--red-11) empty:hidden">
        {error}
      </p>
      <DialogFooter>
        <PendingButton variant="outline" onClick={onClose}>
          Cancel
        </PendingButton>
        <PendingButton pending={pending} onClick={() => void start()}>
          Get new codes
        </PendingButton>
      </DialogFooter>
    </>
  );
}

/**
 * A set of codes, shown once, with the same codes card as the setup page. It
 * closes through Done, which needs "I've saved these codes" ticked: the codes
 * count as saved from then on. If recording the tick fails, a Close appears
 * that closes without it (the "Backup codes saved" step stays open). If
 * another tab replaced this set meanwhile (STALE_CODES), the codes no longer
 * work: they are hidden, with no copy or download, and only Close is left.
 */
export function BackupCodesDialog({
  codes,
  email,
  first = false,
  onDone,
  onClose,
}: {
  /** The codes; null keeps the dialog closed. */
  codes: string[] | null;
  email: string | null;
  /** The first set, right after the first passkey: not "new" codes. */
  first?: boolean;
  /** Records the tick. */
  onDone: () => Promise<ActionResult>;
  onClose: () => void;
}) {
  return (
    <Shell open={codes !== null} wide>
      {codes ? <CodesBody codes={codes} email={email} first={first} onDone={onDone} onClose={onClose} /> : null}
    </Shell>
  );
}

function CodesBody({
  codes,
  email,
  first,
  onDone,
  onClose,
}: {
  codes: string[];
  email: string | null;
  first: boolean;
  onDone: () => Promise<ActionResult>;
  onClose: () => void;
}) {
  const [saved, setSaved] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const [stale, setStale] = React.useState(false);
  const { pending, error, start } = useAction(async () => {
    const result = await onDone();
    if (!result.ok) {
      setFailed(true);
      if (result.code === STALE_CODES_CODE) setStale(true);
    }
    return result;
  }, onClose);
  return (
    <>
      <DialogHeader>
        <DialogTitle>{first ? "Save your backup codes" : "Your new backup codes"}</DialogTitle>
        <DialogDescription>
          {first
            ? "If you lose your passkey, each code signs you in once. We only show them now."
            : "Each code signs you in once. We only show them now."}
        </DialogDescription>
      </DialogHeader>
      {stale ? null : (
        <BackupCodesReveal codes={codes} email={email ?? ""} saved={saved} onSavedChange={setSaved} />
      )}
      <p aria-live="polite" className="text-[13px] text-(--red-11) empty:hidden">
        {error}
      </p>
      <DialogFooter>
        {failed ? (
          <PendingButton variant="outline" disabled={pending} onClick={onClose}>
            Close
          </PendingButton>
        ) : null}
        <PendingButton disabled={!saved || stale} pending={pending} onClick={() => void start()}>
          Done
        </PendingButton>
      </DialogFooter>
    </>
  );
}
