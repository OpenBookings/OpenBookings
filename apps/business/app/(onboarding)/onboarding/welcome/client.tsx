"use client";

import { BRAND_NAME } from "@openbookings/site-config";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { MIN_HOTEL_ROOMS } from "@openbookings/authz/host-onboarding";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { saveDraft } from "../actions";
import { SmallHotelEnquiry } from "../_components/small-hotel-enquiry";
import { stepPath } from "../steps";
import { runAction } from "@/lib/run-action";

/** The welcome card's foot: the room-minimum link (a contact form for smaller hotels) and Start. */
export function WelcomeActions() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function start() {
    setError(null);
    startTransition(async () => {
      // Creates the wizard row; from here on the host resumes, not restarts.
      const outcome = await runAction(() => saveDraft("company", {}));
      const result = outcome.ok ? outcome.value : ({ ok: false, error: outcome.message } as const);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      router.push(stepPath("company"));
    });
  }

  return (
    <div className="grid gap-3">
      <div className="flex items-center justify-between gap-4">
        <Dialog>
          <DialogTrigger asChild>
            <button
              type="button"
              className="text-left text-sm text-muted-foreground underline decoration-line-strong underline-offset-4 hover:text-foreground"
            >
              For hotels with {MIN_HOTEL_ROOMS}+ rooms
            </button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>For hotels with {MIN_HOTEL_ROOMS} rooms or more</DialogTitle>
              <DialogDescription>
                {BRAND_NAME} is for hotels with {MIN_HOTEL_ROOMS} rooms or more for now. Smaller? Tell us about
                your hotel.
              </DialogDescription>
            </DialogHeader>
            <SmallHotelEnquiry />
          </DialogContent>
        </Dialog>
        <Button size="lg" onClick={start} disabled={pending}>
          {pending ? "Starting…" : "Start"}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
