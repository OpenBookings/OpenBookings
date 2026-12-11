"use client";

import { useId, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";

/**
 * Who accepts, one checkbox ("I'm authorised to sign") and Accept. The
 * signer's name, role and company are shown, never typed here: they come
 * from the company step (or the request, on the signer's page).
 */
export function SignPanel({
  name,
  role,
  company,
  pending,
  error,
  onAccept,
  children,
}: {
  name: string;
  role: string;
  company: string;
  pending: boolean;
  error?: string | null;
  onAccept: () => void;
  /** Under Accept: "Someone else signs" on the host's step. */
  children?: ReactNode;
}) {
  const [authorised, setAuthorised] = useState(false);
  const id = useId();
  return (
    <div className="grid gap-4 rounded-xl border bg-card px-5 py-5">
      <p className="text-sm text-muted-foreground">
        <span className="font-medium text-foreground">{name}</span>, {role}
        <br />
        for {company}
      </p>
      <div className="flex items-start gap-2.5">
        <Checkbox id={id} checked={authorised} onCheckedChange={(v) => setAuthorised(v === true)} className="mt-0.5" />
        <Label htmlFor={id} className="font-normal text-[13px] text-muted-foreground leading-snug">
          I&apos;m authorised to sign
        </Label>
      </div>
      <Button size="lg" className="w-full" disabled={!authorised || pending} onClick={onAccept}>
        {pending ? "Accepting…" : "Accept"}
      </Button>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {children}
    </div>
  );
}
