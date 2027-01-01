"use client";

import { useEffect, useState, useTransition, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import useSWR from "swr";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cancelSignature, requestSignature, resendSignature, signHostAgreement } from "../actions";
import { AcceptedReceipt, AgreementColumns, AgreementSummary } from "../_components/agreement-parts";
import { FIELD_INPUT, FormField } from "../_components/form-field";
import { StepHeading } from "@/components/onboarding/step-heading";
import { OnboardingShell } from "../_components/shell";
import { SignPanel } from "../_components/sign-panel";
import { StepBar } from "../_components/step-bar";
import {
  formatAcceptedAt,
  formatLinkExpiry,
  localAgreementState,
  shownAgreementState,
  type AgreementChange,
  type AgreementRequest,
  type AgreementState,
} from "../_lib/agreement-view";
import type { ShownAgreement } from "../_lib/agreement-text";
import type { OnboardingProgress } from "../_lib/progress";
import type { OnboardingStatus } from "../_lib/status";
import { STEP_HEADINGS, stepPath } from "../steps";
import { runAction } from "@/lib/run-action";

export type { AgreementAccepted, AgreementRequest } from "../_lib/agreement-view";

const STATUS_ENDPOINT = "/api/onboarding/status";
const fetchStatus = () =>
  fetch(STATUS_ENDPOINT, { credentials: "same-origin" }).then((r) => {
    if (!r.ok) throw new Error("Failed to fetch status");
    return r.json() as Promise<OnboardingStatus>;
  });

const linkButton =
  "text-sm text-muted-foreground underline decoration-line-strong underline-offset-4 hover:text-foreground disabled:opacity-50";

export function AgreementStep({
  progress,
  agreement,
  signer,
  accepted: serverAccepted,
  request: serverRequest,
  document,
}: {
  progress: OnboardingProgress;
  agreement: Omit<ShownAgreement, "document">;
  signer: { name: string; role: string; company: string };
  accepted: AgreementState["accepted"];
  request: AgreementState["request"];
  document: ReactNode;
}) {
  const router = useRouter();
  // The props are the server's answer and change on every refresh; a change
  // the host makes here shows until the next one.
  const server = { docId: agreement.docId, accepted: serverAccepted, request: serverRequest };
  const [change, setChange] = useState<AgreementChange | null>(null);
  const { accepted, request } = shownAgreementState(server, change);
  const update = (next: Partial<AgreementState>) =>
    setChange(localAgreementState(server, { accepted, request, ...next }));
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  // While someone else is asked, notice when they accept.
  const { data: status } = useSWR(request && !accepted ? STATUS_ENDPOINT : null, fetchStatus, { refreshInterval: 10_000 });
  useEffect(() => {
    if (status?.progress.agreement === "accepted") router.refresh();
  }, [status, router]);

  function accept() {
    setError(null);
    startTransition(async () => {
      const outcome = await runAction(() => signHostAgreement({ authorised: true, docId: agreement.docId }));
      const result = outcome.ok ? outcome.value : ({ ok: false, error: outcome.message } as const);
      if (!result.ok) {
        setError(result.error);
        if ("outdated" in result && result.outdated) router.refresh();
        return;
      }
      // With another version to accept, the refresh brings it.
      if (result.done) update({ accepted: { version: agreement.version, signedAt: result.signedAt, by: signer.name }, request: null });
      router.refresh();
    });
  }

  const canContinue = accepted !== null || request !== null;

  let panel: ReactNode;
  if (accepted) {
    panel = <AcceptedReceipt version={accepted.version} when={formatAcceptedAt(accepted.signedAt)} by={accepted.by} />;
  } else if (request) {
    panel = (
      <WaitingPanel
        request={request}
        onResent={(expiresAt) => update({ request: { ...request, expiresAt } })}
        onCancelled={() => {
          update({ request: null });
          router.refresh();
        }}
      />
    );
  } else {
    panel = (
      <SignPanel key={agreement.docId} name={signer.name} role={signer.role} company={signer.company} pending={pending} error={error} onAccept={accept}>
        <button type="button" className={`${linkButton} justify-self-center`} onClick={() => setAsking(true)}>
          Someone else signs
        </button>
      </SignPanel>
    );
  }

  return (
    <OnboardingShell
      progress={progress}
      current="agreement"
      wide
      bar={
        <StepBar
          wide
          back={stepPath("hotel")}
          primary={
            canContinue ? (
              <Button asChild size="lg">
                <Link href={stepPath("payments")}>Continue</Link>
              </Button>
            ) : undefined
          }
        />
      }
    >
      <StepHeading title={STEP_HEADINGS.agreement} subtitle={`Version ${agreement.version}`} />
      <AgreementColumns
        document={document}
        side={
          <>
            <AgreementSummary agreement={agreement} />
            {panel}
          </>
        }
      />
      <AskSomeoneElse
        open={asking}
        onOpenChange={setAsking}
        company={signer.company}
        onSent={(sent) => {
          update({ request: sent });
          setAsking(false);
          router.refresh();
        }}
      />
    </OnboardingShell>
  );
}

/** "Waiting for {name}": who was asked, until when the link works, and what the host can do meanwhile. */
function WaitingPanel({
  request,
  onResent,
  onCancelled,
}: {
  request: AgreementRequest;
  onResent: (expiresAt: string) => void;
  onCancelled: () => void;
}) {
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  function resend() {
    setNotice(null);
    startTransition(async () => {
      const outcome = await runAction(() => resendSignature());
      const result = outcome.ok ? outcome.value : ({ ok: false, error: outcome.message } as const);
      if (result.ok) {
        onResent(new Date(result.expiresAt).toISOString());
        setNotice({ error: false, text: "Sent again, with a new link." });
      } else {
        setNotice({ error: true, text: result.error });
      }
    });
  }

  function cancel() {
    setNotice(null);
    startTransition(async () => {
      const outcome = await runAction(() => cancelSignature());
      if (!outcome.ok) {
        setNotice({ error: true, text: outcome.message });
        return;
      }
      onCancelled();
    });
  }

  return (
    <div className="grid gap-4 rounded-xl border bg-card px-5 py-5" role="status">
      <div className="grid gap-1.5">
        <p className="font-semibold">Waiting for {request.signerName}</p>
        <p className="text-sm text-muted-foreground">
          We emailed {request.signerEmail} a link to accept. It works until {formatLinkExpiry(request.expiresAt)}.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={resend} disabled={pending}>
          Resend
        </Button>
        <Button variant="ghost" size="sm" onClick={cancel} disabled={pending}>
          Cancel
        </Button>
      </div>
      {notice ? (
        <p role={notice.error ? "alert" : undefined} className={notice.error ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
          {notice.text}
        </p>
      ) : null}
      <button type="button" className={`${linkButton} justify-self-start`} onClick={cancel} disabled={pending}>
        I&apos;ll sign myself
      </button>
    </div>
  );
}

/** "Someone else signs": the name, role and email of the person who may sign for the company. */
function AskSomeoneElse({
  open,
  onOpenChange,
  company,
  onSent,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  company: string;
  onSent: (request: AgreementRequest) => void;
}) {
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [email, setEmail] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function send(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      const outcome = await runAction(() => requestSignature({ name, role, email }));
      const result = outcome.ok ? outcome.value : ({ ok: false, fieldErrors: undefined, error: outcome.message } as const);
      if (result.ok) {
        setErrors({});
        onSent({ signerName: name.trim(), signerRole: role.trim(), signerEmail: email.trim(), expiresAt: new Date(result.expiresAt).toISOString() });
        return;
      }
      setErrors(result.fieldErrors ?? {});
      if (!result.fieldErrors) setError(result.error);
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Someone else signs</DialogTitle>
          <DialogDescription>
            We email them a personal link to accept the Host Agreement for {company}. You can go on to payments meanwhile.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={send} className="grid gap-4" noValidate>
          <FormField id="signer-name" label="Name" error={errors.name}>
            <Input id="signer-name" className={FIELD_INPUT} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
          </FormField>
          <FormField id="signer-role" label="Role" error={errors.role}>
            <Input id="signer-role" className={FIELD_INPUT} value={role} onChange={(e) => setRole(e.target.value)} placeholder="e.g. Director" />
          </FormField>
          <FormField id="signer-email" label="Email" error={errors.email}>
            <Input id="signer-email" type="email" className={FIELD_INPUT} value={email} onChange={(e) => setEmail(e.target.value)} />
          </FormField>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end">
            <Button type="submit" disabled={pending}>
              {pending ? "Sending…" : "Send link"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
