"use client";

import { useState, useTransition } from "react";
import { CheckIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { runAction } from "@/lib/run-action";
import { sendSmallHotelEnquiry } from "../actions";

/**
 * "Tell us about your hotel" (P11): OpenBookings is for hotels with
 * MIN_HOTEL_ROOMS rooms or more for now; a smaller hotel can tell support
 * about itself instead of hitting a dead end. On the welcome screen (behind
 * "For hotels with 20+ rooms") and under the room count on the hotel step.
 */
export function SmallHotelEnquiry({ rooms: initialRooms, city: initialCity }: { rooms?: number | null; city?: string }) {
  const [rooms, setRooms] = useState(initialRooms ? String(initialRooms) : "");
  const [city, setCity] = useState(initialCity ?? "");
  const [message, setMessage] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [pending, startTransition] = useTransition();

  if (sent) {
    return (
      <p role="status" className="flex items-center gap-2 text-sm">
        <CheckIcon className="size-4 text-state-positive" />
        Thanks. We&apos;ll reply by email.
      </p>
    );
  }

  function send(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      const outcome = await runAction(() => sendSmallHotelEnquiry({ rooms: Number(rooms) || 0, city, message }));
      const result = outcome.ok ? outcome.value : ({ ok: false, fieldErrors: undefined, error: outcome.message } as const);
      if (result.ok) {
        setSent(true);
        return;
      }
      setErrors(result.fieldErrors ?? {});
      setError(result.fieldErrors ? null : result.error);
    });
  }

  return (
    <form onSubmit={send} className="grid gap-4" noValidate>
      <div className="grid grid-cols-[7rem_1fr] gap-3">
        <div className="grid gap-2">
          <Label htmlFor="enquiry-rooms">Rooms</Label>
          <Input
            id="enquiry-rooms"
            inputMode="numeric"
            value={rooms}
            onChange={(e) => setRooms(e.target.value.replace(/\D/g, ""))}
            aria-invalid={!!errors.rooms}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="enquiry-city">City</Label>
          <Input id="enquiry-city" value={city} onChange={(e) => setCity(e.target.value)} aria-invalid={!!errors.city} />
        </div>
      </div>
      {(errors.rooms || errors.city) && (
        <p role="alert" className="text-sm text-destructive">
          {errors.rooms ? "Enter how many rooms your hotel has." : errors.city}
        </p>
      )}
      <div className="grid gap-2">
        <Label htmlFor="enquiry-message">Message</Label>
        <Textarea
          id="enquiry-message"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="Optional: anything we should know"
          maxLength={2000}
        />
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div>
        <Button type="submit" variant="outline" disabled={pending}>
          {pending ? "Sending…" : "Send"}
        </Button>
      </div>
    </form>
  );
}
