"use client";

import { useState } from "react";
import { DangerousDialog } from "@/components/dangerous-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { adminPostpone, adminWithdraw } from "@/lib/legal-actions";

export function ReleaseActions({ releaseId, names, editorial, from }: { releaseId: string; names: string; editorial: boolean; /** The first day it can move to. */ from: string }) {
  const [open, setOpen] = useState<"postpone" | "withdraw" | null>(null);
  const [day, setDay] = useState("");
  const told = editorial ? "Nobody is emailed." : "Everyone who was told gets an email.";
  const close = (isOpen: boolean) => {
    if (!isOpen) setOpen(null);
  };

  return (
    <div className="flex justify-end gap-2">
      <Button size="sm" variant="outline" onClick={() => setOpen("postpone")}>
        Postpone
      </Button>
      <Button size="sm" variant="outline" onClick={() => setOpen("withdraw")}>
        Withdraw
      </Button>
      <DangerousDialog
        open={open === "postpone"}
        onOpenChange={close}
        action="legal.postpone"
        targetId={releaseId}
        summary={`${names}. ${told}`}
        stepUpSummary={`Postpone ${names} to ${day}. ${told}`}
        form={{
          title: "Postpone",
          fields: (
            <div className="grid gap-2">
              <Label htmlFor={`day-${releaseId}`}>New date, from 00:00 in Amsterdam</Label>
              <Input id={`day-${releaseId}`} type="date" min={from} value={day} onChange={(e) => setDay(e.target.value)} />
            </div>
          ),
          ready: day >= from,
          continueLabel: "Continue",
        }}
        onConfirm={async (reason, stepUpToken) => {
          const answer = await adminPostpone(releaseId, day, { reason, stepUpToken });
          return !answer.ok ? answer.message : answer.value.ok ? null : answer.value.error;
        }}
      />
      <DangerousDialog
        open={open === "withdraw"}
        onOpenChange={close}
        action="legal.withdraw"
        targetId={releaseId}
        summary={`${names} won't take effect. ${told} This can't be undone.`}
        onConfirm={async (reason, stepUpToken) => {
          const answer = await adminWithdraw(releaseId, { reason, stepUpToken });
          return !answer.ok ? answer.message : answer.value.ok ? null : answer.value.error;
        }}
      />
    </div>
  );
}
