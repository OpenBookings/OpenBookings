"use client";

import { useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { InlineLoader } from "@/components/dashboard/inline-loader";
import { InfoTip } from "@/app/(dashboard)/dashboard/listings/property/_components/info-tip";
import { COUNTRIES, countryName } from "@/app/(dashboard)/dashboard/listings/property/_lib/countries";
import { validVatDigits, type CompanyRules } from "@/lib/onboarding/company-ids";
import { cn } from "@/lib/utils";
import { runAction } from "@/lib/run-action";
import { completeStep, verifyCompanyVat } from "../actions";
import { DraftSaveError, PhoneDraftSaveError } from "../_components/draft-save-status";
import { useDraftSave } from "../_components/use-draft-save";
import { StepHeading } from "@/components/onboarding/step-heading";
import { OnboardingShell } from "../_components/shell";
import { StepBar } from "../_components/step-bar";
import { FIELD_INPUT, FormField } from "../_components/form-field";
import type { OnboardingProgress } from "../_lib/progress";
import { compactVat, DRAFT_LIMITS } from "../_lib/step-data";
import {
  companyFormErrors,
  companyFormWarnings,
  fillFromVies,
  formRules,
  showsRestOfForm,
  vatFromInput,
  vatInputText,
  viesBadge,
  viesFill,
  viesMarks,
  withCountry,
  withNumbersFromVat,
  withVatNumber,
  type CompanyFormValues,
  type ViesStatus,
} from "../_lib/company-form";
import { STEP_HEADINGS, STEP_SUBTITLES, SUPPORT_MAILTO, stepPath } from "../steps";

type AddressKey = "line1" | "postalCode" | "city";
type Vies = { vatNumber: string; status: ViesStatus; name: string | null; address: string | null } | null;
export type InitialVies = Vies;

const LOCKED_NOTE = "In the Host Agreement you accepted.";
/** Where the city comes before the postal code in an address. */
const CITY_FIRST = new Set(["IE", "LV", "MT"]);

/** The small mark on a field VIES filled in; gone once the host changes it. */
function FromVies() {
  return (
    <span className="rounded-full border border-state-onsite/35 px-1.5 text-[10.5px] font-semibold tracking-wide text-state-onsite uppercase">
      from VIES
    </span>
  );
}

/** A number taken from the VAT number: a quiet row, not a field. */
function DerivedRow({ label, value, note, info }: { label: string; value: string; note: string; info?: ReactNode }) {
  return (
    <div className="grid gap-1 rounded-xl border bg-card px-4 py-3.5" role="group" aria-label={label}>
      <div className="flex items-center justify-between gap-4 text-sm">
        <span className="flex items-center gap-1.5 text-muted-foreground">
          {label}
          {info}
        </span>
        <span className="font-medium tabular-nums">{value || "—"}</span>
      </div>
      <p className="text-xs text-muted-foreground">{note}</p>
    </div>
  );
}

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
  const [values, setValuesState] = useState(initial);
  // The latest values, for saves that follow a change in the same event.
  const valuesRef = useRef(initial);
  const [submitted, setSubmitted] = useState(false);
  const [vatTouched, setVatTouched] = useState(false);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [vies, setVies] = useState<Vies>(initialVies);
  const [checking, setChecking] = useState(false);
  const [revealed, setRevealed] = useState(() => showsRestOfForm(initial, initialVies !== null));
  const [otherTinCountry, setOtherTinCountry] = useState(initial.tinCountry !== "");
  const [pending, startTransition] = useTransition();
  const draft = useDraftSave("company", initial, (fieldErrors) =>
    setServerErrors((e) => ({ ...e, ...fieldErrors })),
  );

  function setValues(next: CompanyFormValues) {
    valuesRef.current = next;
    setValuesState(next);
  }

  const country = values.registeredAddress.countryCode;
  const rules = formRules(values);
  const clientErrors = submitted ? companyFormErrors(values) : vatTouched ? pick(companyFormErrors(values), "vatNumber") : {};
  const errorFor = (key: string) => serverErrors[key] ?? clientErrors[key];
  const warnings = companyFormWarnings(values);

  const currentVat = compactVat(values.vatNumber);
  const viesNow = vies?.vatNumber === currentVat ? vies : null;
  const badge = viesNow ? viesBadge(viesNow.status) : null;
  const fill = viesNow?.status === "verified" ? viesFill(viesNow, country) : { name: null, address: null };
  const marks = viesMarks(values, fill);
  const showRest = revealed || showsRestOfForm(values, viesNow !== null);

  function clearError(...keys: string[]) {
    setServerErrors((errors) => {
      if (!keys.some((key) => key in errors)) return errors;
      const next = { ...errors };
      for (const key of keys) delete next[key];
      return next;
    });
  }

  type TextKey = "legalName" | "registrationNumber" | "tin" | "registrationCourt" | "fullName" | "roleTitle";
  function set(key: TextKey, value: string) {
    setValues({ ...valuesRef.current, [key]: value });
    clearError(key);
  }

  function setAddress(key: AddressKey, value: string) {
    const v = valuesRef.current;
    setValues({ ...v, registeredAddress: { ...v.registeredAddress, [key]: value } });
    clearError(`registeredAddress.${key}`);
  }

  /** "Saved as you go": a draft on every blur that changed something. */
  function saveOnBlur(next: CompanyFormValues = valuesRef.current) {
    draft.save(next);
  }

  async function checkVat(next: CompanyFormValues = valuesRef.current) {
    saveOnBlur(next);
    const vat = compactVat(next.vatNumber);
    const nextRules = formRules(next);
    if (vat) setVatTouched(true);
    if (validVatDigits(nextRules, vat) === null) return;
    // Fill in from a verified answer: empty fields only, never a locked one.
    const fillIn = (name: string | null, address: string | null) => {
      const latest = valuesRef.current;
      if (compactVat(latest.vatNumber) !== vat) return;
      const filled = fillFromVies(latest, viesFill({ name, address }, latest.registeredAddress.countryCode), { locked });
      if (JSON.stringify(filled) !== JSON.stringify(latest)) {
        setValues(filled);
        saveOnBlur(filled);
      }
    };
    if (vies?.vatNumber === vat) {
      // Back to a number VIES already answered for: its details fill in again.
      if (vies.status === "verified") fillIn(vies.name, vies.address);
      return;
    }
    setChecking(true);
    // No answer is treated like a refused check: nothing fills in.
    const outcome = await runAction(() => verifyCompanyVat(vat), { onSettled: () => setChecking(false) });
    if (!outcome.ok) return;
    const result = outcome.value;
    if (!result.ok) return;
    setVies({ vatNumber: vat, status: result.status, name: result.viesName, address: result.viesAddress });
    setRevealed(true);
    if (result.status === "verified") fillIn(result.viesName, result.viesAddress);
  }

  /** What VIES filled in for the number the form holds now, if it verified it. */
  function currentFill(v: CompanyFormValues) {
    return vies?.status === "verified" && vies.vatNumber === compactVat(v.vatNumber)
      ? viesFill(vies, v.registeredAddress.countryCode)
      : { name: null, address: null };
  }

  function onVatChange(text: string) {
    const v = valuesRef.current;
    // A new number: what VIES gave for the old one goes, so the new answer can fill in.
    setValues(withVatNumber(v, vatFromInput(text, v.registeredAddress.countryCode), currentFill(v), { locked }));
    clearError("vatNumber", "registrationNumber", "tin");
  }

  function onCountryChange(code: string) {
    const next = withCountry(valuesRef.current, code, currentFill(valuesRef.current), { locked });
    setValues(next);
    clearError("vatNumber", "registrationNumber", "tin", "registrationCourt", "legalName", "registeredAddress.countryCode");
    void checkVat(next);
  }

  function onTinCountryChange(code: string) {
    const v = valuesRef.current;
    const next = withNumbersFromVat(v, { ...v, tinCountry: code === v.registeredAddress.countryCode ? "" : code });
    setValues(next);
    clearError("tin", "tinCountry", "registrationNumber");
    saveOnBlur(next);
  }

  function onContinue() {
    setSubmitted(true);
    setRevealed(true);
    setFormError(null);
    if (Object.keys(companyFormErrors(values)).length > 0 || badge?.kind === "invalid") return;
    startTransition(async () => {
      const outcome = await runAction(() => completeStep("company", values));
      if (!outcome.ok) {
        setFormError(outcome.message);
        return;
      }
      const result = outcome.value;
      if (result.ok) {
        router.push(stepPath("hotel"));
        return;
      }
      setServerErrors(result.fieldErrors ?? {});
      if (result.fieldErrors?.vatNumber === "VIES doesn't know this VAT number.") {
        setVies({ vatNumber: currentVat, status: "invalid", name: null, address: null });
      }
      if (!result.fieldErrors) setFormError(result.error);
    });
  }

  const vatError = badge?.kind === "invalid" ? null : errorFor("vatNumber");
  const tinInfo = (
    <InfoTip label={rules.tin.label}>
      <p>{rules.tinHelp}</p>
    </InfoTip>
  );

  return (
    <DraftSaveError.Provider value={draft.saveError}>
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
        <div className="grid gap-6 md:grid-cols-2 md:gap-5">
          <FormField id="countryCode" label="Registered in" error={errorFor("registeredAddress.countryCode")}>
            <Select value={country} onValueChange={onCountryChange}>
              <SelectTrigger id="countryCode" className="h-10! w-full">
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

          <FormField
            id="vatNumber"
            label={rules.vatLabel}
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
            note={
              !rules.viesSharesNameAndAddress && showRest
                ? `${countryName(country)} doesn't share names or addresses with VIES.`
                : undefined
            }
          >
            <div className="relative">
              <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center">
                <span className="rounded-md bg-surface-overlay px-1.5 py-0.5 text-xs font-semibold tracking-wide text-muted-foreground">
                  {rules.vatPrefix}
                </span>
              </span>
              <Input
                id="vatNumber"
                className={cn(FIELD_INPUT, "pr-20 pl-14")}
                value={vatInputText(values.vatNumber, country)}
                placeholder={rules.vatExample}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => onVatChange(e.target.value)}
                onBlur={() => void checkVat()}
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
        </div>

        {!showRest ? (
          <p className="text-sm text-muted-foreground">
            We look the company up in the EU&apos;s VAT register and fill in what it knows.
          </p>
        ) : (
          <>
            <FormField
              id="legalName"
              label="Legal name"
              info={marks.legalName ? <FromVies /> : undefined}
              error={errorFor("legalName")}
              note={locked ? LOCKED_NOTE : undefined}
            >
              <Input
                id="legalName"
                className={FIELD_INPUT}
                value={values.legalName}
                maxLength={DRAFT_LIMITS.company.legalName}
                readOnly={locked}
                autoComplete="organization"
                placeholder={rules.viesSharesNameAndAddress ? undefined : "As in the company register"}
                onChange={(e) => set("legalName", e.target.value)}
                onBlur={() => saveOnBlur()}
                aria-invalid={!!errorFor("legalName")}
              />
            </FormField>

            <fieldset className="grid gap-3">
              <legend className="mb-2 flex items-center gap-1.5 text-[13px] font-medium text-muted-foreground">
                Registered address {marks.address ? <FromVies /> : null}
              </legend>
              <FormField id="line1" label="Street and number" error={errorFor("registeredAddress.line1")} className="[&_label]:sr-only">
                <Input
                  id="line1"
                  className={FIELD_INPUT}
                  placeholder="Street and number"
                  autoComplete="address-line1"
                  value={values.registeredAddress.line1}
                  maxLength={DRAFT_LIMITS.company.line1}
                  onChange={(e) => setAddress("line1", e.target.value)}
                  onBlur={() => saveOnBlur()}
                  aria-invalid={!!errorFor("registeredAddress.line1")}
                />
              </FormField>
              <div className="grid grid-cols-[9rem_1fr] gap-3 md:grid-cols-[10rem_1fr]">
                <FormField
                  id="postalCode"
                  label="Postal code"
                  error={errorFor("registeredAddress.postalCode")}
                  className={cn("[&_label]:sr-only", CITY_FIRST.has(country) && "order-2")}
                >
                  <Input
                    id="postalCode"
                    className={FIELD_INPUT}
                    placeholder="Postal code"
                    autoComplete="postal-code"
                    value={values.registeredAddress.postalCode}
                    maxLength={DRAFT_LIMITS.company.postalCode}
                    onChange={(e) => setAddress("postalCode", e.target.value)}
                    onBlur={() => saveOnBlur()}
                    aria-invalid={!!errorFor("registeredAddress.postalCode")}
                  />
                </FormField>
                <FormField
                  id="city"
                  label="City"
                  error={errorFor("registeredAddress.city")}
                  className={cn("[&_label]:sr-only", CITY_FIRST.has(country) && "order-1")}
                >
                  <Input
                    id="city"
                    className={FIELD_INPUT}
                    placeholder="City"
                    autoComplete="address-level2"
                    value={values.registeredAddress.city}
                    maxLength={DRAFT_LIMITS.company.city}
                    onChange={(e) => setAddress("city", e.target.value)}
                    onBlur={() => saveOnBlur()}
                    aria-invalid={!!errorFor("registeredAddress.city")}
                  />
                </FormField>
              </div>
            </fieldset>

            <CompanyNumbers
              rules={rules}
              values={values}
              errorFor={errorFor}
              warning={warnings.tin}
              tinInfo={tinInfo}
              onChange={set}
              onBlur={() => saveOnBlur()}
            />

            <div className="-mt-3 grid gap-3">
              {otherTinCountry ? (
                <FormField id="tinCountry" label="Tax number issued by" error={errorFor("tinCountry")}>
                  <Select value={values.tinCountry || country} onValueChange={onTinCountryChange}>
                    <SelectTrigger id="tinCountry" className="h-10! w-full md:w-1/2">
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
              ) : (
                <button
                  type="button"
                  className="w-fit text-[13px] text-muted-foreground underline underline-offset-4 hover:text-foreground"
                  onClick={() => setOtherTinCountry(true)}
                >
                  Tax number issued by another country?
                </button>
              )}
            </div>

            <div className="grid gap-6 md:grid-cols-2 md:gap-5">
              <FormField id="fullName" label="Your name" error={errorFor("fullName")} note={locked ? LOCKED_NOTE : undefined}>
                <Input
                  id="fullName"
                  className={FIELD_INPUT}
                  autoComplete="name"
                  value={values.fullName}
                  maxLength={DRAFT_LIMITS.company.fullName}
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
                  maxLength={DRAFT_LIMITS.company.roleTitle}
                  readOnly={locked}
                  onChange={(e) => set("roleTitle", e.target.value)}
                  onBlur={() => saveOnBlur()}
                  aria-invalid={!!errorFor("roleTitle")}
                />
              </FormField>
            </div>
          </>
        )}

        {formError && (
          <p role="alert" className="text-sm text-destructive">
            {formError}
          </p>
        )}
        <PhoneDraftSaveError error={draft.saveError} />
      </div>
    </OnboardingShell>
    </DraftSaveError.Provider>
  );
}

function pick(errors: Record<string, string>, key: string): Record<string, string> {
  return key in errors ? { [key]: errors[key]! } : {};
}

/** The registration number and TIN, as the country's rules have them. */
function CompanyNumbers({
  rules,
  values,
  errorFor,
  warning,
  tinInfo,
  onChange,
  onBlur,
}: {
  rules: CompanyRules;
  values: CompanyFormValues;
  errorFor: (key: string) => string | undefined;
  warning: string | undefined;
  tinInfo: ReactNode;
  onChange: (key: "registrationNumber" | "tin" | "registrationCourt", value: string) => void;
  onBlur: () => void;
}) {
  const { registration, tin } = rules;

  // Both in the VAT number, and the same number (BE, FR, SE …): one row.
  if (registration.kind === "from-vat" && tin.kind === "from-vat" && values.registrationNumber === values.tin) {
    return (
      <DerivedRow
        label={registration.label}
        value={values.registrationNumber ? registration.display(values.registrationNumber) : ""}
        note="Your registration and tax number. It's in your VAT number."
        info={tinInfo}
      />
    );
  }

  let registrationBlock: ReactNode = null;
  if (registration.kind === "from-vat") {
    registrationBlock = (
      <DerivedRow
        label={registration.label}
        value={values.registrationNumber ? registration.display(values.registrationNumber) : ""}
        note="Your registration number. It's in your VAT number."
      />
    );
  } else if (registration.kind === "typed" && registration.court) {
    const error = errorFor("registrationCourt") ?? errorFor("registrationNumber");
    registrationBlock = (
      <div className="grid min-w-0 content-start gap-2" data-invalid={error ? true : undefined}>
        <span className="text-[13px] font-medium text-muted-foreground">{registration.label}</span>
        <div className="grid grid-cols-[1.3fr_1fr] gap-2">
          <Input
            id="registrationCourt"
            maxLength={DRAFT_LIMITS.company.registrationCourt}
            aria-label={registration.court.label}
            className={FIELD_INPUT}
            placeholder={registration.court.example}
            value={values.registrationCourt}
            onChange={(e) => onChange("registrationCourt", e.target.value)}
            onBlur={onBlur}
            aria-invalid={!!errorFor("registrationCourt")}
          />
          <Input
            id="registrationNumber"
            maxLength={DRAFT_LIMITS.company.registrationNumber}
            aria-label={`${registration.label} number`}
            className={FIELD_INPUT}
            placeholder={registration.example}
            value={values.registrationNumber}
            onChange={(e) => onChange("registrationNumber", e.target.value)}
            onBlur={onBlur}
            aria-invalid={!!errorFor("registrationNumber")}
          />
        </div>
        {error ? (
          <div role="alert" className="text-sm text-destructive">
            {error}
          </div>
        ) : null}
      </div>
    );
  } else if (registration.kind === "typed") {
    registrationBlock = (
      <FormField id="registrationNumber" label={registration.label} error={errorFor("registrationNumber")}>
        <Input
          id="registrationNumber"
          maxLength={DRAFT_LIMITS.company.registrationNumber}
          className={FIELD_INPUT}
          placeholder={registration.example}
          value={values.registrationNumber}
          onChange={(e) => onChange("registrationNumber", e.target.value)}
          onBlur={onBlur}
          aria-invalid={!!errorFor("registrationNumber")}
        />
      </FormField>
    );
  }

  let tinBlock: ReactNode;
  if (tin.kind === "from-vat") {
    tinBlock = (
      <DerivedRow
        label={tin.label}
        value={values.tin ? tin.display(values.tin) : ""}
        note="Your tax number. It's in your VAT number."
        info={tinInfo}
      />
    );
  } else {
    const error = errorFor("tin");
    tinBlock = (
      <FormField
        id="tin"
        label={tin.label}
        info={tinInfo}
        error={error}
        note={
          warning ? (
            <span className="text-state-attention">{warning}</span>
          ) : tin.kind === "usually-from-vat" ? (
            tin.differsNote
          ) : registration.kind === "same-as-tin" ? (
            "Your registration and tax number."
          ) : undefined
        }
      >
        <Input
          id="tin"
          maxLength={DRAFT_LIMITS.company.tin}
          className={FIELD_INPUT}
          placeholder={tin.example}
          value={values.tin}
          onChange={(e) => onChange("tin", e.target.value)}
          onBlur={onBlur}
          aria-invalid={!!error}
        />
      </FormField>
    );
  }

  // Derived rows take the full width; typed fields sit side by side.
  const sideBySide = registration.kind === "typed" && !registration.court && tin.kind !== "from-vat";
  return (
    <div className={cn("grid gap-6", sideBySide && "md:grid-cols-2 md:gap-5")}>
      {registrationBlock}
      {tinBlock}
    </div>
  );
}
