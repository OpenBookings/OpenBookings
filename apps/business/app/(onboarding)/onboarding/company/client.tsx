"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { InlineLoader } from "@/components/dashboard/inline-loader";
import { InfoTip } from "@/app/(dashboard)/dashboard/listings/property/_components/info-tip";
import { COUNTRIES } from "@/app/(dashboard)/dashboard/listings/property/_lib/countries";
import { cn } from "@/lib/utils";
import { completeStep, saveDraft, verifyCompanyVat } from "../actions";
import { OnboardingShell, StepHeading } from "../_components/shell";
import { StepBar } from "../_components/step-bar";
import { FIELD_INPUT, FormField } from "../_components/form-field";
import type { OnboardingProgress } from "../_lib/progress";
import { compactVat } from "../_lib/step-data";
import {
  companyFormErrors,
  companyLabels,
  viesBadge,
  type CompanyFormValues,
  type ViesStatus,
} from "../_lib/company-form";
import { STEP_HEADINGS, STEP_SUBTITLES, SUPPORT_MAILTO, stepPath } from "../steps";

type AddressKey = keyof CompanyFormValues["registeredAddress"];
type Vies = { vatNumber: string; status: ViesStatus } | null;

const LOCKED_NOTE = "In the Host Agreement you accepted.";

export function CompanyStep({
  progress,
  initial,
  initialVies,
  locked,
}: {
  progress: OnboardingProgress;
  initial: CompanyFormValues;
  initialVies: Vies;
  /** The current agreement is accepted: the names it states can't change here. */
  locked: boolean;
}) {
  const router = useRouter();
  const [values, setValues] = useState(initial);
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [vies, setVies] = useState<Vies>(initialVies);
  const [checking, setChecking] = useState(false);
  const [pending, startTransition] = useTransition();
  const lastSaved = useRef(JSON.stringify(initial));

  const labels = companyLabels(values.registeredAddress.countryCode);
  const clientErrors = submitted ? companyFormErrors(values) : {};
  const errorFor = (key: string) => serverErrors[key] ?? clientErrors[key];

  const currentVat = compactVat(values.vatNumber);
  const badge = vies?.vatNumber === currentVat ? viesBadge(vies.status) : null;

  function clearError(key: string) {
    setServerErrors((errors) => {
      if (!(key in errors)) return errors;
      const next = { ...errors };
      delete next[key];
      return next;
    });
  }

  function set<K extends Exclude<keyof CompanyFormValues, "registeredAddress">>(key: K, value: string) {
    setValues((v) => ({ ...v, [key]: value }));
    clearError(key);
  }

  function setAddress(key: AddressKey, value: string) {
    setValues((v) => ({ ...v, registeredAddress: { ...v.registeredAddress, [key]: value } }));
    clearError(`registeredAddress.${key}`);
  }

  /** "Saved as you go": a draft on every blur that changed something. */
  function saveOnBlur(next: CompanyFormValues = values) {
    const json = JSON.stringify(next);
    if (json === lastSaved.current) return;
    lastSaved.current = json;
    void saveDraft("company", next).then((result) => {
      if (!result.ok && result.fieldErrors) setServerErrors((e) => ({ ...e, ...result.fieldErrors }));
    });
  }

  async function checkVat() {
    saveOnBlur();
    if (!/^[A-Z]{2}[A-Z0-9]{2,12}$/.test(currentVat) || vies?.vatNumber === currentVat) return;
    setChecking(true);
    try {
      const result = await verifyCompanyVat(currentVat);
      setVies(result.ok ? { vatNumber: currentVat, status: result.status } : null);
    } finally {
      setChecking(false);
    }
  }

  function onContinue() {
    setSubmitted(true);
    setFormError(null);
    if (Object.keys(companyFormErrors(values)).length > 0 || badge?.kind === "invalid") return;
    startTransition(async () => {
      const result = await completeStep("company", values);
      if (result.ok) {
        router.push(stepPath("hotel"));
        return;
      }
      setServerErrors(result.fieldErrors ?? {});
      if (result.fieldErrors?.vatNumber) setVies({ vatNumber: currentVat, status: "invalid" });
      if (!result.fieldErrors) setFormError(result.error);
    });
  }

  const vatError = badge?.kind === "invalid" ? null : errorFor("vatNumber");

  return (
    <OnboardingShell
      progress={progress}
      current="company"
      bar={
        <StepBar
          privacy
          primary={
            <Button size="lg" onClick={onContinue} disabled={pending || checking}>
              {pending ? "Saving…" : "Continue"}
            </Button>
          }
        />
      }
    >
      <StepHeading title={STEP_HEADINGS.company} subtitle={STEP_SUBTITLES.company} />

      <div className="grid gap-6">
        <FormField id="legalName" label="Legal name" error={errorFor("legalName")} note={locked ? LOCKED_NOTE : undefined}>
          <Input
            id="legalName"
            className={FIELD_INPUT}
            value={values.legalName}
            readOnly={locked}
            autoComplete="organization"
            onChange={(e) => set("legalName", e.target.value)}
            onBlur={() => saveOnBlur()}
            aria-invalid={!!errorFor("legalName")}
          />
        </FormField>

        <div className="grid gap-6 md:grid-cols-[1.5fr_1fr_1fr] md:gap-5">
          <FormField
            id="vatNumber"
            label="VAT number"
            error={
              badge?.kind === "invalid" ? (
                <>
                  {badge.text}{" "}
                  <a href={SUPPORT_MAILTO} className="underline underline-offset-4">
                    Email support
                  </a>
                </>
              ) : (
                vatError
              )
            }
          >
            <div className="relative">
              <Input
                id="vatNumber"
                className={cn(FIELD_INPUT, "pr-20")}
                value={values.vatNumber}
                onChange={(e) => set("vatNumber", e.target.value)}
                onBlur={checkVat}
                aria-invalid={badge?.kind === "invalid" || !!vatError}
              />
              <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs">
                {checking ? (
                  <InlineLoader label="Checking with VIES" size="sm" />
                ) : badge?.kind === "verified" ? (
                  <span className="text-state-positive">{badge.text}</span>
                ) : null}
              </span>
            </div>
          </FormField>
          <FormField id="registrationNumber" label={labels.registrationNumber} error={errorFor("registrationNumber")}>
            <Input
              id="registrationNumber"
              className={FIELD_INPUT}
              inputMode={values.registeredAddress.countryCode === "NL" ? "numeric" : undefined}
              value={values.registrationNumber}
              onChange={(e) => set("registrationNumber", e.target.value)}
              onBlur={() => saveOnBlur()}
              aria-invalid={!!errorFor("registrationNumber")}
            />
          </FormField>
          <FormField
            id="tin"
            label={labels.tin}
            error={errorFor("tin")}
            info={
              <InfoTip label={labels.tin}>
                <p>
                  DAC7, an EU rule, has platforms like OpenBookings report what hosts earn to the tax office once a
                  year, with the company&apos;s tax number.
                </p>
                {values.registeredAddress.countryCode === "NL" ? (
                  <p>For a Dutch company that is the RSIN. It is on your KvK extract.</p>
                ) : null}
              </InfoTip>
            }
          >
            <Input
              id="tin"
              className={FIELD_INPUT}
              value={values.tin}
              onChange={(e) => set("tin", e.target.value)}
              onBlur={() => saveOnBlur()}
              aria-invalid={!!errorFor("tin")}
            />
          </FormField>
        </div>

        <fieldset className="grid gap-3">
          <legend className="mb-2 text-[13px] font-medium text-muted-foreground">Registered address</legend>
          <FormField id="line1" label="Street and number" error={errorFor("registeredAddress.line1")} className="[&_label]:sr-only">
            <Input
              id="line1"
              className={FIELD_INPUT}
              placeholder="Street and number"
              autoComplete="address-line1"
              value={values.registeredAddress.line1}
              onChange={(e) => setAddress("line1", e.target.value)}
              onBlur={() => saveOnBlur()}
              aria-invalid={!!errorFor("registeredAddress.line1")}
            />
          </FormField>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-[9rem_1fr_12rem]">
            <FormField id="postalCode" label="Postal code" error={errorFor("registeredAddress.postalCode")} className="[&_label]:sr-only">
              <Input
                id="postalCode"
                className={FIELD_INPUT}
                placeholder="Postal code"
                autoComplete="postal-code"
                value={values.registeredAddress.postalCode}
                onChange={(e) => setAddress("postalCode", e.target.value)}
                onBlur={() => saveOnBlur()}
                aria-invalid={!!errorFor("registeredAddress.postalCode")}
              />
            </FormField>
            <FormField id="city" label="City" error={errorFor("registeredAddress.city")} className="[&_label]:sr-only">
              <Input
                id="city"
                className={FIELD_INPUT}
                placeholder="City"
                autoComplete="address-level2"
                value={values.registeredAddress.city}
                onChange={(e) => setAddress("city", e.target.value)}
                onBlur={() => saveOnBlur()}
                aria-invalid={!!errorFor("registeredAddress.city")}
              />
            </FormField>
            <FormField
              id="countryCode"
              label="Country"
              error={errorFor("registeredAddress.countryCode")}
              className="col-span-2 md:col-span-1 [&_label]:sr-only"
            >
              <Select
                value={values.registeredAddress.countryCode}
                onValueChange={(code) => {
                  const next = { ...values, registeredAddress: { ...values.registeredAddress, countryCode: code } };
                  setAddress("countryCode", code);
                  saveOnBlur(next);
                }}
              >
                <SelectTrigger id="countryCode" className="h-10! w-full" aria-label="Country">
                  <SelectValue placeholder="Country" />
                </SelectTrigger>
                <SelectContent>
                  {COUNTRIES.map((c) => (
                    <SelectItem key={c.code} value={c.code}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
          </div>
        </fieldset>

        <div className="grid gap-6 md:grid-cols-2 md:gap-5">
          <FormField id="fullName" label="Your name" error={errorFor("fullName")} note={locked ? LOCKED_NOTE : undefined}>
            <Input
              id="fullName"
              className={FIELD_INPUT}
              autoComplete="name"
              value={values.fullName}
              readOnly={locked}
              onChange={(e) => set("fullName", e.target.value)}
              onBlur={() => saveOnBlur()}
              aria-invalid={!!errorFor("fullName")}
            />
          </FormField>
          <FormField id="roleTitle" label="Your role" error={errorFor("roleTitle")} note={locked ? LOCKED_NOTE : undefined}>
            <Input
              id="roleTitle"
              className={FIELD_INPUT}
              autoComplete="organization-title"
              placeholder="e.g. General manager"
              value={values.roleTitle}
              readOnly={locked}
              onChange={(e) => set("roleTitle", e.target.value)}
              onBlur={() => saveOnBlur()}
              aria-invalid={!!errorFor("roleTitle")}
            />
          </FormField>
        </div>

        {formError && (
          <p role="alert" className="text-sm text-destructive">
            {formError}
          </p>
        )}
      </div>
    </OnboardingShell>
  );
}
