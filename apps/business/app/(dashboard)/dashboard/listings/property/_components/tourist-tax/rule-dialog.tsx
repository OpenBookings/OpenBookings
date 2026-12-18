"use client";

import * as React from "react";
import { AlertCircleIcon, PlusIcon, Trash2Icon } from "lucide-react";
import posthog from "posthog-js";
import { toast } from "sonner";
import { AGE_RANGES, describeCharge, vatRatesFor, type TouristTaxCharge, type TouristTaxRule } from "@openbookings/pricing";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Empty, EmptyDescription } from "@/components/ui/empty";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { addTouristTaxRule } from "../../_lib/actions";
import {
  MAX_CHARGES,
  touristTaxChargeSchema,
  touristTaxRuleSchema,
  type TouristTaxChargeInput,
} from "../../_lib/tourist-tax-schema";
import { ExampleCalculator } from "./example-calculator";
import { runAction } from "@/lib/run-action";

/** A charge as typed: numbers stay strings until they are saved. */
interface ChargeDraft {
  key: number;
  kind: TouristTaxCharge["kind"];
  amount: string;
  perPerson: boolean;
  perNight: boolean;
  perRoom: boolean;
  vatOff: boolean;
  vat: string;
}

let nextKey = 0;
const newCharge = (): ChargeDraft => ({
  key: nextKey++,
  kind: "fixed",
  amount: "",
  perPerson: true,
  perNight: true,
  perRoom: false,
  vatOff: false,
  vat: "",
});

/** "1 January 2027". A date has no time zone, so it is formatted as UTC. */
const longDate = (value: string) =>
  new Date(`${value}T00:00:00Z`).toLocaleDateString("en-GB", {
    timeZone: "UTC",
    day: "numeric",
    month: "long",
    year: "numeric",
  });

/** "" → null, anything else → a number (NaN included, so the schema can say so). */
const num = (v: string) => (v.trim() === "" ? null : Number(v.replace(",", ".")));

/** The charge as the schema reads it: the amount stays the text the host typed. */
function toCharge(c: ChargeDraft): TouristTaxChargeInput {
  return {
    kind: c.kind,
    amount: c.amount,
    perPerson: c.perPerson,
    perNight: c.perNight,
    perRoom: c.perRoom,
    vatIncludedPercent: c.kind === "percent" && c.vatOff ? num(c.vat) : null,
  };
}

/** The charge as the calculator prices it, once its amount reads; else why not. */
function readCharge(c: ChargeDraft): { ok: true; charge: TouristTaxCharge } | { ok: false; error: string } {
  const read = touristTaxChargeSchema.safeParse(toCharge(c));
  return read.success ? { ok: true, charge: read.data } : { ok: false, error: read.error.issues[0].message };
}

interface RuleDialogProps {
  propertyId: string;
  today: string;
  /**
   * Start date of the rule already waiting to start, if any. Only one may
   * wait, so while it exists a new rule can only start today.
   */
  waitingFrom: string | null;
  commissionRate: number;
  /** The property's country, for the accommodation VAT rate the VAT field starts from. */
  country: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function RuleDialog({
  propertyId,
  today,
  waitingFrom,
  commissionRate,
  country,
  open,
  onOpenChange,
}: RuleDialogProps) {
  const [effectiveFrom, setEffectiveFrom] = React.useState(today);
  const [charges, setCharges] = React.useState<ChargeDraft[]>(() => [newCharge()]);
  const [childrenExempt, setChildrenExempt] = React.useState(false);
  const [infantsTaxed, setInfantsTaxed] = React.useState(false);
  const [taxesUnstayedNights, setTaxesUnstayedNights] = React.useState(false);
  const [maxNights, setMaxNights] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();

  function reset() {
    setEffectiveFrom(today);
    setCharges([newCharge()]);
    setChildrenExempt(false);
    setInfantsTaxed(false);
    setTaxesUnstayedNights(false);
    setMaxNights("");
    setError(null);
  }

  const update = (key: number, patch: Partial<ChargeDraft>) =>
    setCharges((cs) => cs.map((c) => (c.key === key ? { ...c, ...patch } : c)));

  const draft = {
    effectiveFrom,
    charges: charges.map(toCharge),
    childrenExempt,
    // Children exempt means infants are too.
    infantsTaxed: infantsTaxed && !childrenExempt,
    taxesUnstayedNights,
    maxNights: num(maxNights),
  };
  const parsed = touristTaxRuleSchema.safeParse(draft);

  // The example only prices what is already valid, so a half-typed amount
  // shows as nothing rather than as NaN.
  const previewRule: TouristTaxRule = {
    effectiveFrom,
    charges: charges.flatMap((c) => {
      const read = readCharge(c);
      return read.ok ? [read.charge] : [];
    }),
    childrenExempt,
    infantsTaxed: draft.infantsTaxed,
    taxesUnstayedNights,
    maxNights: draft.maxNights && draft.maxNights >= 1 ? Math.floor(draft.maxNights) : null,
  };

  function save() {
    if (!parsed.success) {
      setError(parsed.error.issues[0].message);
      return;
    }
    if (parsed.data.effectiveFrom < today) {
      setError("A new rule cannot start in the past.");
      return;
    }
    if (waitingFrom && parsed.data.effectiveFrom > today) {
      setError(
        `You already have a rule starting on ${longDate(waitingFrom)}. Delete it first to plan a different one.`,
      );
      return;
    }
    setError(null);
    startTransition(async () => {
      // The amounts go as typed; the server reads them into cents again.
      const outcome = await runAction(() => addTouristTaxRule(propertyId, draft));
      const result = outcome.ok ? outcome.value : ({ ok: false, error: outcome.message } as const);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      toast.success("Tourist tax rule added");
      posthog.capture("tourist_tax_rule_added", {
        charges: parsed.data.charges.map((c) => c.kind),
        children_exempt: parsed.data.childrenExempt,
        infants_taxed: parsed.data.infantsTaxed,
        taxes_unstayed_nights: parsed.data.taxesUnstayedNights,
      });
      onOpenChange(false);
      reset();
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return;
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-6xl">
        <DialogHeader>
          <DialogTitle>New tourist tax rule</DialogTitle>
          <DialogDescription>
            Set it up the way your town charges it. Combine charges if your town uses more than
            one, for example a percentage plus an amount per person per night.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_24rem]">
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="tt-effective-from">Effective from</FieldLabel>
              <Input
                className="w-48"
                id="tt-effective-from"
                type="date"
                min={today}
                max={waitingFrom ? today : undefined}
                value={effectiveFrom}
                onChange={(e) => setEffectiveFrom(e.target.value)}
                disabled={pending}
              />
              <FieldDescription>
                {waitingFrom
                  ? `Applies to nights from this date on. Your next rule already starts on ${longDate(waitingFrom)}, so a new rule can only start today; delete that one to plan a different change.`
                  : "Applies to nights from this date on. You can have one rule in force and one waiting to start."}
              </FieldDescription>
            </Field>

            <div className="flex flex-col gap-3">
              <Label>Charges</Label>
              {charges.length === 0 && (
                <Empty className="gap-0 border p-4 md:p-4">
                  <EmptyDescription>No charges: guests pay no tourist tax from this date.</EmptyDescription>
                </Empty>
              )}
              {charges.map((c, i) => (
                <ChargeEditor
                  key={c.key}
                  index={i}
                  charge={c}
                  defaultVat={vatRatesFor(country, "hotel", effectiveFrom)?.accommodation ?? null}
                  disabled={pending}
                  onChange={(patch) => update(c.key, patch)}
                  onRemove={() => setCharges((cs) => cs.filter((x) => x.key !== c.key))}
                />
              ))}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="self-start"
                disabled={pending || charges.length >= MAX_CHARGES}
                onClick={() => setCharges((cs) => [...cs, newCharge()])}
              >
                <PlusIcon />
                Add a charge
              </Button>
            </div>

            <Field orientation="horizontal">
              <Switch
                id="tt-children"
                checked={childrenExempt}
                onCheckedChange={setChildrenExempt}
                disabled={pending}
              />
              <div className="flex flex-col gap-1">
                <FieldLabel htmlFor="tt-children">Children don&apos;t pay</FieldLabel>
                <FieldDescription>Per-person charges count adults only.</FieldDescription>
              </div>
            </Field>

            <Field orientation="horizontal" data-disabled={childrenExempt || undefined}>
              <Switch
                id="tt-infants"
                checked={infantsTaxed && !childrenExempt}
                onCheckedChange={setInfantsTaxed}
                disabled={pending || childrenExempt}
              />
              <div className="flex flex-col gap-1">
                <FieldLabel htmlFor="tt-infants">Infants ({AGE_RANGES.infants}) pay tourist tax</FieldLabel>
                <FieldDescription>
                  {childrenExempt
                    ? "Children don't pay, so infants don't either."
                    : "Off: per-person charges leave infants out. Turn on if your town taxes them too."}
                </FieldDescription>
              </div>
            </Field>

            <Field orientation="horizontal">
              <Switch
                id="tt-unstayed"
                checked={taxesUnstayedNights}
                onCheckedChange={setTaxesUnstayedNights}
                disabled={pending}
              />
              <div className="flex flex-col gap-1">
                <FieldLabel htmlFor="tt-unstayed">My town also taxes nights paid for but not stayed</FieldLabel>
                <FieldDescription>
                  Off: guests get the tourist tax back for every night they don&apos;t stay, also on a no-show. Turn
                  on only if your town&apos;s rules charge it on those nights too (Berlin does). You keep it on a
                  no-show and for unused nights you don&apos;t refund, and you pay it to the town.
                </FieldDescription>
              </div>
            </Field>

            <Field>
              <FieldLabel htmlFor="tt-max-nights">Maximum nights taxed</FieldLabel>
              <InputGroup className="w-48">
                <InputGroupInput
                  id="tt-max-nights"
                  type="number"
                  min={1}
                  inputMode="numeric"
                  placeholder="No maximum"
                  value={maxNights}
                  onChange={(e) => setMaxNights(e.target.value)}
                  disabled={pending}
                />
                <InputGroupAddon align="inline-end">
                  <InputGroupText>nights</InputGroupText>
                </InputGroupAddon>
              </InputGroup>
              <FieldDescription>Some towns stop charging after a number of nights.</FieldDescription>
            </Field>
          </FieldGroup>

          <div className="lg:sticky lg:top-0 lg:self-start">
            <ExampleCalculator
              rules={[previewRule]}
              commissionRate={commissionRate}
              defaultArrival={effectiveFrom || today}
            />
          </div>
        </div>

        {error && (
          <Alert variant="destructive" role="alert">
            <AlertCircleIcon />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancel
          </Button>
          <Button type="button" onClick={save} disabled={pending}>
            {pending && <Spinner />}
            Save rule
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface ChargeEditorProps {
  index: number;
  charge: ChargeDraft;
  /** Accommodation VAT in the property's country on the rule's start date, if known. */
  defaultVat: number | null;
  disabled: boolean;
  onChange: (patch: Partial<ChargeDraft>) => void;
  onRemove: () => void;
}

function ChargeEditor({ index, charge, defaultVat, disabled, onChange, onRemove }: ChargeEditorProps) {
  const id = `tt-charge-${charge.key}`;
  const read = readCharge(charge);
  const summary = read.ok ? describeCharge(read.charge) : null;
  // A typed amount that doesn't read says why, under the field.
  const amountError = !read.ok && charge.amount.trim() !== "" ? read.error : null;

  return (
    <div className="flex flex-col gap-4 rounded-lg border p-4">
      <div className="flex items-center justify-between gap-3">
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={charge.kind}
          onValueChange={(v) => v && onChange({ kind: v as ChargeDraft["kind"] })}
          disabled={disabled}
          aria-label={`Charge ${index + 1} type`}
        >
          <ToggleGroupItem value="fixed">Fixed amount</ToggleGroupItem>
          <ToggleGroupItem value="percent">Percentage of room price</ToggleGroupItem>
        </ToggleGroup>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onRemove}
          disabled={disabled}
          aria-label={`Remove charge ${index + 1}`}
        >
          <Trash2Icon />
        </Button>
      </div>

      <InputGroup className="w-40">
        {charge.kind === "fixed" && (
          <InputGroupAddon>
            <InputGroupText>€</InputGroupText>
          </InputGroupAddon>
        )}
        <InputGroupInput
          id={`${id}-amount`}
          inputMode="decimal"
          placeholder={charge.kind === "fixed" ? "2.50" : "12.5"}
          value={charge.amount}
          onChange={(e) => onChange({ amount: e.target.value })}
          disabled={disabled}
          aria-label={`Charge ${index + 1} amount`}
          aria-invalid={amountError !== null}
        />
        {charge.kind === "percent" && (
          <InputGroupAddon align="inline-end">
            <InputGroupText>%</InputGroupText>
          </InputGroupAddon>
        )}
      </InputGroup>

      {/* How the amount applies, on a row of its own. */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        {charge.kind === "fixed" ? (
          <>
            {(
              [
                ["perPerson", "Per person"],
                ["perRoom", "Per room"],
                ["perNight", "Per night"],
              ] as const
            ).map(([flag, label]) => (
              <div key={flag} className="flex items-center gap-2">
                <Checkbox
                  id={`${id}-${flag}`}
                  checked={charge[flag]}
                  onCheckedChange={(v) => onChange({ [flag]: v === true })}
                  disabled={disabled}
                />
                <Label htmlFor={`${id}-${flag}`} className="font-normal">
                  {label}
                </Label>
              </div>
            ))}
          </>
        ) : (
          <div className="flex items-center gap-2">
            <Checkbox
              id={`${id}-vat`}
              checked={charge.vatOff}
              onCheckedChange={(v) => {
                const on = v === true;
                // Start from the country's accommodation VAT; the host can still change it.
                const prefill = on && charge.vat === "" && defaultVat !== null ? String(defaultVat) : charge.vat;
                onChange({ vatOff: on, vat: prefill });
              }}
              disabled={disabled}
            />
            <Label htmlFor={`${id}-vat`} className="font-normal">
              Leave VAT out first
            </Label>
            {charge.vatOff && (
              <InputGroup className="w-24">
                <InputGroupInput
                  type="number"
                  min={0}
                  step="0.1"
                  inputMode="decimal"
                  placeholder={defaultVat !== null ? String(defaultVat) : undefined}
                  value={charge.vat}
                  onChange={(e) => onChange({ vat: e.target.value })}
                  disabled={disabled}
                  aria-label={`Charge ${index + 1} VAT rate`}
                />
                <InputGroupAddon align="inline-end">
                  <InputGroupText>%</InputGroupText>
                </InputGroupAddon>
              </InputGroup>
            )}
          </div>
        )}
      </div>

      <p className={amountError ? "text-(--red-9) text-xs" : "text-muted-foreground text-xs"} aria-live="polite">
        {summary ?? amountError ?? "Enter an amount."}
        {charge.kind === "fixed" && !charge.perPerson && !charge.perRoom && !charge.perNight && summary
          ? " Charged once for the whole booking."
          : ""}
      </p>
    </div>
  );
}
