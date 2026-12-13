"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { TriangleAlertIcon } from "lucide-react";
import { MIN_HOTEL_ROOMS } from "@openbookings/authz/host-onboarding";
import { AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AttentionAlert } from "@/components/dashboard/attention-alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { completeStep, saveDraft } from "../actions";
import { OnboardingShell, StepHeading } from "../_components/shell";
import { StepBar } from "../_components/step-bar";
import { FIELD_INPUT, FormField } from "../_components/form-field";
import { SmallHotelEnquiry } from "../_components/small-hotel-enquiry";
import type { OnboardingProgress } from "../_lib/progress";
import { hotelFormErrors, meetsRoomMinimum, phonePlaceholder, type HotelFormValues } from "../_lib/hotel-form";
import { STEP_HEADINGS, STEP_SUBTITLES, stepPath } from "../steps";
import { HotelLocation, type HotelLocationValues } from "./location";

export function HotelStep({ progress, initial }: { progress: OnboardingProgress; initial: HotelFormValues }) {
  const router = useRouter();
  const [values, setValues] = useState(initial);
  // The latest values for saving on blur; a commit in the same event passes its own change.
  const valuesRef = useRef(initial);
  useEffect(() => {
    valuesRef.current = values;
  }, [values]);
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const lastSaved = useRef(JSON.stringify(initial));

  const belowMinimum = !meetsRoomMinimum(values.rooms);
  const clientErrors = submitted ? hotelFormErrors(values) : {};
  const errorFor = (key: string) => serverErrors[key] ?? clientErrors[key];

  function update(patch: Partial<HotelFormValues>) {
    setValues((v) => ({ ...v, ...patch }));
    setServerErrors({});
  }

  /** "Saved as you go": a draft on every blur that changed something. */
  function saveOnBlur(patch: Partial<HotelFormValues> = {}) {
    const next = { ...valuesRef.current, ...patch, address: { ...valuesRef.current.address, ...patch.address } };
    const json = JSON.stringify(next);
    if (json === lastSaved.current) return;
    lastSaved.current = json;
    void saveDraft("hotel", next);
  }

  function onLocationChange(patch: Partial<HotelLocationValues>) {
    const { coordinates, ...address } = patch;
    setValues((v) => ({
      ...v,
      address: { ...v.address, ...address },
      ...(coordinates !== undefined ? { coordinates } : {}),
    }));
    setServerErrors({});
  }

  function onLocationCommit(patch: Partial<HotelLocationValues>) {
    const { coordinates, ...address } = patch;
    saveOnBlur({
      address: { ...valuesRef.current.address, ...address },
      ...(coordinates !== undefined ? { coordinates } : {}),
    });
  }

  function onContinue() {
    setSubmitted(true);
    setFormError(null);
    if (belowMinimum || Object.keys(hotelFormErrors(values)).length > 0) return;
    startTransition(async () => {
      const result = await completeStep("hotel", values);
      if (result.ok) {
        router.push(stepPath("agreement"));
        return;
      }
      setServerErrors(result.fieldErrors ?? {});
      if (!result.fieldErrors) setFormError(result.error);
    });
  }

  const addressErrors = {
    streetAddress: errorFor("address.streetAddress"),
    city: errorFor("address.city"),
    postalCode: errorFor("address.postalCode"),
    country: errorFor("address.country"),
  };

  return (
    <OnboardingShell
      progress={progress}
      current="hotel"
      bar={
        <StepBar
          back={stepPath("company")}
          primary={
            <Button size="lg" onClick={onContinue} disabled={pending || belowMinimum}>
              {pending ? "Saving…" : "Continue"}
            </Button>
          }
        />
      }
    >
      <StepHeading title={STEP_HEADINGS.hotel} subtitle={STEP_SUBTITLES.hotel} />

      <div className="grid gap-6">
        <div className="grid gap-6 md:grid-cols-[1fr_10rem] md:gap-5">
          <FormField id="name" label="Hotel name" error={errorFor("name")}>
            <Input
              id="name"
              className={FIELD_INPUT}
              value={values.name}
              onChange={(e) => update({ name: e.target.value })}
              onBlur={() => saveOnBlur()}
              aria-invalid={!!errorFor("name")}
            />
          </FormField>
          <FormField id="rooms" label="Rooms" error={belowMinimum ? undefined : errorFor("rooms")}>
            <Input
              id="rooms"
              className={FIELD_INPUT}
              inputMode="numeric"
              value={values.rooms ?? ""}
              onChange={(e) => {
                const digits = e.target.value.replace(/\D/g, "").slice(0, 6);
                update({ rooms: digits ? Number(digits) : null });
              }}
              onBlur={() => saveOnBlur()}
              aria-invalid={belowMinimum || !!errorFor("rooms")}
            />
          </FormField>
        </div>

        {belowMinimum && (
          <AttentionAlert role="status">
            <TriangleAlertIcon />
            <AlertTitle>OpenBookings is for hotels with {MIN_HOTEL_ROOMS} rooms or more for now.</AlertTitle>
            <AlertDescription className="w-full gap-4">
              <p>Tell us about your hotel and we&apos;ll get back to you.</p>
              <div className="w-full">
                <SmallHotelEnquiry rooms={values.rooms} city={values.address.city} />
              </div>
            </AlertDescription>
          </AttentionAlert>
        )}

        <FormField id="phone" label="Phone for guests" error={errorFor("phone")}>
          <Input
            id="phone"
            type="tel"
            autoComplete="tel"
            className={FIELD_INPUT}
            placeholder={phonePlaceholder(values.address.country)}
            value={values.phone}
            onChange={(e) => update({ phone: e.target.value })}
            onBlur={() => saveOnBlur()}
            aria-invalid={!!errorFor("phone")}
          />
        </FormField>

        <FormField id="address" label="Address">
          <HotelLocation
            values={{ ...values.address, coordinates: values.coordinates }}
            onChange={onLocationChange}
            onCommit={onLocationCommit}
            errors={addressErrors}
          />
        </FormField>

        {formError && (
          <p role="alert" className="text-sm text-destructive">
            {formError}
          </p>
        )}
      </div>
    </OnboardingShell>
  );
}
