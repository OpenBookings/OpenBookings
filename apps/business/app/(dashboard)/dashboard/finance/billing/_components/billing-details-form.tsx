"use client";

import { startTransition, useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { companyRules } from "@/lib/onboarding/company-ids";
import { withConnectionFallback } from "@/lib/run-action";
import { recheckVatId, saveBillingDetails, type BillingFormState } from "../actions";

export type BillingFormValues = {
  legalName: string;
  addressLine1: string;
  addressLine2: string;
  postalCode: string;
  city: string;
  countryCode: string;
  vatId: string;
  kvkNumber: string;
  /** org_profile.registration_court: Germany's register court, "" elsewhere. */
  registrationCourt: string;
  /** org_profile.tin: the company's tax number under its local name (RSIN, NIF, Steuernummer …). */
  tin: string;
  /** org_profile.tin_country, when another country than the billing country issued the TIN; else "". */
  tinCountry: string;
  billingEmail: string;
};

/** What the page knows about the saved VAT number, in words the form can show. */
export type VatStatus = {
  state: "none" | "not_needed" | "verified" | "invalid" | "unverified";
  /** Already formatted, e.g. `20 Oct 2026`. */
  checkedOn: string | null;
};

const IDLE: BillingFormState = { ok: false, message: null, fieldErrors: {}, vat: null };

// A request that never answered keeps the form as typed and says so.
const connectionFailed = (previous: BillingFormState, _payload: FormData, message: string): BillingFormState => ({
  ...previous,
  ok: false,
  message,
});
const recheckSafely = withConnectionFallback(recheckVatId, connectionFailed);
const saveSafely = withConnectionFallback(saveBillingDetails, connectionFailed);

const VAT_NOTES: Record<NonNullable<BillingFormState["vat"]>, string | null> = {
  not_needed: null,
  verified: "Your VAT number is verified.",
  invalid: "The EU VAT register says this VAT number is not valid. Check it and save again.",
  unavailable: "We couldn't reach the EU VAT register just now, so your VAT number is not verified yet. Try Check again in a while.",
  not_configured: "Your details are saved. Your VAT number is not verified yet.",
};

function Field({
  name,
  label,
  error,
  hint,
  ...props
}: { name: keyof BillingFormValues; label: string; error?: string; hint?: string } & React.ComponentProps<"input">) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={name}>{label}</Label>
      <Input id={name} name={name} aria-invalid={error ? true : undefined} aria-describedby={error ? `${name}-error` : undefined} {...props} />
      {error ? (
        <p id={`${name}-error`} className="text-sm text-destructive">
          {error}
        </p>
      ) : hint ? (
        <p className="text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}

function VatLine({ status, result, canUpdate }: { status: VatStatus; result: BillingFormState | null; canUpdate: boolean }) {
  const [state, recheck, pending] = useActionState(recheckSafely, IDLE);
  // The latest answer wins over what the page loaded with.
  const outcome = state.vat ?? result?.vat ?? null;
  const note = outcome ? VAT_NOTES[outcome] : null;

  let text: string | null = null;
  if (status.state === "verified") text = `Verified${status.checkedOn ? ` on ${status.checkedOn}` : ""}.`;
  else if (status.state === "invalid") text = "Not valid according to the EU VAT register.";
  else if (status.state === "unverified") text = "Not verified yet.";
  else if (status.state === "not_needed") text = "Dutch businesses need no VAT number check.";
  if (!text) return null;

  return (
    <div className="flex flex-col gap-2 rounded-lg border p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
      <div>
        <p className="font-medium">VAT number status</p>
        <p className="text-muted-foreground" aria-live="polite">
          {text} {state.message && !state.ok ? state.message : note && note !== text ? note : ""}
        </p>
      </div>
      {canUpdate && status.state !== "not_needed" && status.state !== "none" ? (
        <form action={recheck}>
          <Button type="submit" variant="outline" size="sm" disabled={pending}>
            {pending ? "Checking…" : "Check again"}
          </Button>
        </form>
      ) : null}
    </div>
  );
}

/** The legal details printed on the commission invoices. Read-only for roles that may only view. */
export function BillingDetailsForm({
  values,
  countries,
  vatStatus,
  canUpdate,
}: {
  values: BillingFormValues;
  countries: { code: string; name: string }[];
  vatStatus: VatStatus;
  canUpdate: boolean;
}) {
  const [state, save, pending] = useActionState(saveSafely, IDLE);
  // The tax number's name and rule follow the country: a Dutch company's is its RSIN (P5).
  const [country, setCountry] = useState(values.countryCode);
  // DAC7 asks which country issued the tax number: the billing country, unless the host says otherwise.
  const [tinCountry, setTinCountry] = useState(values.tinCountry);
  const [otherTinCountry, setOtherTinCountry] = useState(values.tinCountry !== "");
  const tinIssuer = tinCountry === country ? "" : tinCountry;
  const rules = companyRules(country, tinIssuer);
  const tinRule = rules.tin;
  // The registration number follows the country too: typed, or held by the VAT or tax number.
  const regRule = rules.registration;
  const err = state.fieldErrors;
  const vatNote = state.ok && state.vat ? VAT_NOTES[state.vat] : null;
  const ro = !canUpdate;

  return (
    <Card id="billing-details" className="scroll-mt-6">
      <CardHeader>
        <CardTitle>Billing details</CardTitle>
        <CardDescription>
          Printed on every invoice, so use the details your tax authority has. The country decides between Dutch VAT
          and reverse charge.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {/* onSubmit, not `action`: React resets a form after its action, which would wipe what was typed when the save fails. */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            startTransition(() => save(data));
          }}
          className="flex flex-col gap-4"
          key={JSON.stringify(values)}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Field name="legalName" label="Company name" defaultValue={values.legalName} error={err.legalName} readOnly={ro} required />
            </div>
            <Field name="addressLine1" label="Address" defaultValue={values.addressLine1} error={err.addressLine1} readOnly={ro} required />
            <Field name="addressLine2" label="Address line 2 (optional)" defaultValue={values.addressLine2} error={err.addressLine2} readOnly={ro} />
            <Field name="postalCode" label="Postal code" defaultValue={values.postalCode} error={err.postalCode} readOnly={ro} required />
            <Field name="city" label="City" defaultValue={values.city} error={err.city} readOnly={ro} required />
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="countryCode">Country</Label>
              <Select
                name="countryCode"
                defaultValue={values.countryCode || undefined}
                onValueChange={setCountry}
                disabled={ro}
                required
              >
                <SelectTrigger id="countryCode" className="w-full" aria-invalid={err.countryCode ? true : undefined}>
                  <SelectValue placeholder="Choose a country" />
                </SelectTrigger>
                <SelectContent>
                  {countries.map((c) => (
                    <SelectItem key={c.code} value={c.code}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {err.countryCode ? <p className="text-sm text-destructive">{err.countryCode}</p> : null}
            </div>
            <Field
              name="vatId"
              label="VAT number"
              defaultValue={values.vatId}
              error={err.vatId}
              hint="With the country prefix, e.g. NL123456789B01"
              readOnly={ro}
              required
              autoComplete="off"
            />
            {regRule.kind === "typed" ? (
              <Field
                name="kvkNumber"
                label={regRule.label}
                defaultValue={values.kvkNumber}
                error={err.kvkNumber}
                placeholder={regRule.example || undefined}
                hint="The company's registration number. Guests see it on your hotel's page."
                readOnly={ro}
                required
                autoComplete="off"
              />
            ) : (
              <div className="flex flex-col gap-1.5">
                <p className="text-sm font-medium">{regRule.kind === "from-vat" ? regRule.label : "Registration number"}</p>
                <p className="text-xs text-muted-foreground">
                  {regRule.kind === "from-vat" ? "Taken from your VAT number." : `The same as your ${tinRule.label}.`} Guests see
                  it on your hotel&apos;s page.
                </p>
              </div>
            )}
            {regRule.kind === "typed" && regRule.court ? (
              <Field
                name="registrationCourt"
                label="Register court"
                defaultValue={values.registrationCourt}
                error={err.registrationCourt}
                placeholder={regRule.court.example}
                hint="The court whose register holds your company. Guests see it with the number."
                readOnly={ro}
                required
                autoComplete="off"
              />
            ) : null}
            <input type="hidden" name="tinCountry" value={tinIssuer} />
            {tinRule.kind === "from-vat" ? (
              <div className="flex flex-col gap-1.5">
                <p className="text-sm font-medium">{tinRule.label}</p>
                <p className="text-xs text-muted-foreground">
                  Taken from your VAT number. For tax reporting (DAC7); not printed on invoices.
                </p>
              </div>
            ) : (
              <Field
                name="tin"
                label={tinRule.label}
                defaultValue={values.tin}
                error={err.tin}
                placeholder={tinRule.example || undefined}
                hint="For tax reporting (DAC7); not printed on invoices."
                readOnly={ro}
                required
                autoComplete="off"
              />
            )}
            {otherTinCountry ? (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="tinCountry">Tax number issued by</Label>
                <Select value={tinCountry || country || undefined} onValueChange={setTinCountry} disabled={ro}>
                  <SelectTrigger id="tinCountry" className="w-full" aria-invalid={err.tinCountry ? true : undefined}>
                    <SelectValue placeholder="Choose a country" />
                  </SelectTrigger>
                  <SelectContent>
                    {countries.map((c) => (
                      <SelectItem key={c.code} value={c.code}>
                        {c.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {err.tinCountry ? <p className="text-sm text-destructive">{err.tinCountry}</p> : null}
              </div>
            ) : canUpdate ? (
              <div className="flex items-end">
                <button
                  type="button"
                  className="w-fit text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
                  onClick={() => setOtherTinCountry(true)}
                >
                  Tax number issued by another country?
                </button>
              </div>
            ) : null}
            <Field
              name="billingEmail"
              label="Billing email"
              type="email"
              defaultValue={values.billingEmail}
              error={err.billingEmail}
              hint="Invoices are emailed here"
              readOnly={ro}
              required
            />
          </div>

          {state.message ? (
            <p role={state.ok ? "status" : "alert"} className={state.ok ? "text-sm" : "text-sm text-destructive"}>
              {state.message} {vatNote}
            </p>
          ) : null}

          {canUpdate ? (
            <div>
              <Button type="submit" disabled={pending}>
                {pending ? "Saving…" : "Save billing details"}
              </Button>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Your role can view the billing details but not change them.</p>
          )}
        </form>

        <VatLine status={vatStatus} result={state.ok ? state : null} canUpdate={canUpdate} />
        <p className="text-sm text-muted-foreground">
          Guests see the company name, address, registration number and VAT number on your hotel&apos;s page.
        </p>
      </CardContent>
    </Card>
  );
}
