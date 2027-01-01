"use client";

import * as React from "react";
import Link from "next/link";
import { toast } from "sonner";
import posthog from "posthog-js";
import { AlertCircleIcon, ArrowUpRightIcon, StarIcon, TriangleAlert } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { SectionLabel } from "@/components/dashboard/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AttentionAlert } from "@/components/dashboard/attention-alert";
import { EditFieldset, useEditAccess, ViewOnlyHint } from "@/components/dashboard/edit-access";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupText, InputGroupTextarea } from "@/components/ui/input-group";
import { RadioGroup, RadioGroupCard } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { runAction, withConnectionFallback } from "@/lib/run-action";
import { cn } from "@/lib/utils";
import {
  NON_REFUNDABLE_PAIRING_LINE,
  TIER_LABELS,
  tierSummary,
  openNightsWithin,
  touristServiceWords,
  type PropertyCancellationTier,
} from "@openbookings/pricing";
import { formatCents } from "@openbookings/pricing/money";
import { saveRate } from "../_lib/actions";
import { saveRecommendedPrice } from "../../_components/recommended-price";
import {
  NonRefundableConfirmDialog,
  NonRefundableHint,
  NonRefundableNote,
} from "../../_components/non-refundable-check";
import { nonRefundableStanding, nonRefundableWarnings, type GuardRate } from "../_lib/refundable-guard";
import {
  LIMITS,
  MAX_ADVANCE_OPTIONS,
  MIN_ADVANCE_OPTIONS,
  RATE_EXTRAS,
} from "../_lib/constants";
import { maxAdvanceLabel, mealLabel, minAdvanceLabel } from "../_lib/derive";
import { featuredTwinIds, featuredWhenText, featureSwitchText } from "../_lib/featured";
import type { RateFormState, RateValues } from "../_lib/mutations";
import type { RatePlanRecord } from "../_lib/types";

// A save that never answered leaves the Sheet as typed (onSubmit keeps the fields) and says so.
const saveRateSafely = withConnectionFallback<RateFormState, FormData>(saveRate, (previous, _data, message) => {
  toast.error("Rate not saved", { description: message });
  return { ...previous, success: false };
});

interface RateSheetProps {
  open: boolean;
  /** null = a new rate. */
  rate: RatePlanRecord | null;
  roomId: string;
  roomName: string;
  pricingHref: string;
  /** The property's base cancellation tier, which a refundable rate follows. */
  propertyTier: PropertyCancellationTier;
  policyVersion: string;
  /** Every rate on the room, this one included: what a Non-refundable rate is compared with. */
  roomRates: RatePlanRecord[];
  /** The rate the room features on the hotel page, or null. */
  featuredRateId: string | null;
  /** Today where the property is, YYYY-MM-DD: when "Guests see it" counts from. */
  today: string;
  onClose: () => void;
}

/**
 * Create or edit one rate's terms. Shaped like the R&A detail Sheet — right
 * side, same width, header / scrolling body / pinned footer — but modal: this
 * is a form with a Save, not a panel to compare against the grid behind it.
 *
 * Nothing here is a price, an availability figure or a stay rule. Those live
 * in R&A; the Pricing block says so and links there.
 */
export function RateSheet(props: RateSheetProps) {
  const { open, rate } = props;
  const [dirty, setDirty] = React.useState(false);
  const [confirmClose, setConfirmClose] = React.useState(false);

  function requestClose() {
    if (dirty) setConfirmClose(true);
    else props.onClose();
  }

  return (
    <>
      <Sheet open={open} onOpenChange={(o) => !o && requestClose()}>
        <SheetContent side="right" className="w-full gap-0 sm:max-w-[380px]">
          {open && (
            <RateForm
              // A different rate is a different form: fresh state, fresh values.
              key={rate?.id ?? "new"}
              {...props}
              onDirtyChange={setDirty}
              onSaved={() => {
                setDirty(false);
                props.onClose();
              }}
              onCancel={requestClose}
            />
          )}
        </SheetContent>
      </Sheet>

      <AlertDialog open={confirmClose} onOpenChange={setConfirmClose}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard your changes?</AlertDialogTitle>
            <AlertDialogDescription>
              You have edits to this rate that have not been saved. Closing now loses them.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setDirty(false);
                props.onClose();
              }}
            >
              Discard
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <SectionLabel as="h3">{title}</SectionLabel>
      {children}
    </section>
  );
}

function guardRate(r: RatePlanRecord): GuardRate {
  return {
    id: r.id,
    name: r.name,
    isActive: r.active,
    isRefundable: r.refundable,
    barCents: r.barCents,
    meals: { breakfast: r.breakfast, lunch: r.lunch, dinner: r.dinner },
  };
}

/** "Massage", "Massage and excursion", "Massage, tour and ticket". */
function wordList(words: string[]): string {
  const [first, ...rest] = words;
  const head = first.charAt(0).toUpperCase() + first.slice(1);
  if (rest.length === 0) return head;
  return `${[head, ...rest.slice(0, -1)].join(", ")} and ${rest[rest.length - 1]}`;
}

/**
 * Annex B B.4.7: a rate can't include tourist services, which could make the
 * booking a package holiday. The host's own words are checked as they type;
 * a match only warns (it can be a false alarm), and the admin console lists
 * the rate for a look.
 */
function TouristServiceNote({ text }: { text: string }) {
  const words = touristServiceWords(text);
  if (words.length === 0) return null;
  return (
    <AttentionAlert role="status">
      <TriangleAlert aria-hidden />
      <AlertDescription className="text-foreground">
        <p>
          {wordList(words)} can&apos;t be part of a rate. Rates can include meals, drinks and your own facilities, not
          treatments, tours, tickets or transport (Host Agreement, Annex B). Sell these at the hotel instead.
        </p>
      </AlertDescription>
    </AttentionAlert>
  );
}

function initialValues(rate: RatePlanRecord | null, roomId: string): RateValues {
  return {
    ratePlanId: rate?.id ?? "",
    roomId,
    name: rate?.name ?? "",
    description: rate?.description ?? "",
    breakfast: rate?.breakfast ?? false,
    lunch: rate?.lunch ?? false,
    dinner: rate?.dinner ?? false,
    extras: rate?.extras ?? [],
    otherInclusion: rate?.otherInclusion ?? "",
    minAdvanceDays: String(rate?.minAdvanceDays ?? 0),
    maxAdvanceDays: rate?.maxAdvanceDays == null ? "none" : String(rate.maxAdvanceDays),
    // A new rate starts refundable: Non-refundable is the deliberate exception.
    refundable: String(rate?.refundable ?? true),
    // New rates start inactive: they have no price until R&A sets one.
    active: rate?.active ?? false,
    featured: "",
  };
}

function RateForm({
  rate,
  roomId,
  roomName,
  pricingHref,
  propertyTier,
  policyVersion,
  roomRates,
  featuredRateId,
  today,
  onDirtyChange,
  onSaved,
  onCancel,
}: RateSheetProps & {
  onDirtyChange: (dirty: boolean) => void;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const { canEdit } = useEditAccess();
  const [state, formAction, pending] = React.useActionState<RateFormState, FormData>(saveRateSafely, {
    values: initialValues(rate, roomId),
    errors: null,
    success: false,
  });
  const v = state.values;
  const formRef = React.useRef<HTMLFormElement>(null);

  // Controlled where the Sheet derives something live from the value, or
  // where the control is not a native input the form can read.
  const [meals, setMeals] = React.useState({ breakfast: v.breakfast, lunch: v.lunch, dinner: v.dinner });
  const [extras, setExtras] = React.useState(() => new Set(v.extras));
  const [minAdvance, setMinAdvance] = React.useState(v.minAdvanceDays);
  const [maxAdvance, setMaxAdvance] = React.useState(v.maxAdvanceDays);
  const [active, setActive] = React.useState(v.active);
  const [descriptionLength, setDescriptionLength] = React.useState(v.description.length);
  const [refundable, setRefundable] = React.useState(v.refundable);
  const [otherInclusion, setOtherInclusion] = React.useState(v.otherInclusion);
  // Sent only when the host changes it (RateValues.featured), so a Sheet
  // opened before the star moved in the table doesn't move it back.
  const initiallyFeatured = rate !== null && featuredRateId === rate.id;
  const [featured, setFeatured] = React.useState(initiallyFeatured);

  // The last form sent, so "Save anyway" and "Use €…" can send it again.
  const lastSubmit = React.useRef<FormData | null>(null);
  // The save state whose Non-refundable question the host closed; a new save brings a new one.
  const [dismissed, setDismissed] = React.useState<RateFormState | null>(null);
  const [repricing, setRepricing] = React.useState(false);
  const askNonRefundable = state.nonRefundable && dismissed !== state ? state.nonRefundable : null;

  function submit(data: FormData, confirmed = false) {
    lastSubmit.current = data;
    const sent = new FormData();
    for (const [key, value] of data) sent.append(key, value);
    if (confirmed) sent.set("confirmNonRefundable", "true");
    React.startTransition(() => formAction(sent));
  }

  /** "Use €176": price the rate in R&A, then save the form again, which now passes. */
  async function applyRecommendedPrice(cents: number) {
    if (!rate || !lastSubmit.current) return;
    const sent = lastSubmit.current;
    setRepricing(true);
    const outcome = await runAction(() => saveRecommendedPrice(rate.id, cents, rate.barCents), {
      onSettled: () => setRepricing(false),
    });
    const result = outcome.ok ? outcome.value : ({ ok: false, error: outcome.message } as const);
    if (!result.ok) {
      toast.error("Price not changed", { description: result.error });
      return;
    }
    submit(sent);
  }

  const isNew = rate === null;
  const canActivate = !isNew && rate.priced;

  // Annex B B.4, live: the rate as the form now stands, against the room's
  // other rates at their base rate. The server checks the same on Save.
  const nonRefundable = React.useMemo(() => {
    if (!rate) return null;
    const next: GuardRate = {
      ...guardRate(rate),
      isActive: active,
      isRefundable: refundable === "true",
      meals,
    };
    const rates = roomRates.map(guardRate);
    return { warnings: nonRefundableWarnings(rates, next), standing: nonRefundableStanding(rates, next) };
  }, [rate, roomRates, active, refundable, meals]);

  // What featuring this rate would show, worked out from the form as it
  // stands: its booking window narrows the nights guests see it.
  const featuredInstead =
    featured && !initiallyFeatured && featuredRateId && !featuredTwinIds(roomRates, featuredRateId).has(rate?.id ?? "")
      ? (roomRates.find((r) => r.id === featuredRateId) ?? null)
      : null;
  const featuredWhen = featured
    ? featuredWhenText(
        openNightsWithin(rate?.openRuns ?? [], {
          today,
          minAdvanceDays: Number(minAdvance) || 0,
          maxAdvanceDays: maxAdvance === "none" ? null : Number(maxAdvance),
        }),
        { active, today },
      )
    : null;

  const markDirty = React.useCallback(() => onDirtyChange(true), [onDirtyChange]);

  React.useEffect(() => {
    if (!state.success) return;
    onDirtyChange(false);
    toast.success(isNew ? "Rate added" : "Rate saved", {
      description: isNew
        ? "Set its price in Rates & Availability, then switch it on."
        : `${state.values.name} is up to date.`,
    });
    posthog.capture(isNew ? "rate_created" : "rate_saved");
    onSaved();
    // Fires once per successful save; the callbacks are stable for that.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.success]);

  const errorEntries = Object.entries(state.errors ?? {}).filter(([, m]) => (m?.length ?? 0) > 0);

  // Same as SectionForm: take the host to the first problem, and announce it.
  React.useEffect(() => {
    if (errorEntries.length === 0) return;
    const el = formRef.current?.querySelector<HTMLElement>(`[data-field="${errorEntries[0][0]}"]`);
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.errors]);

  const err = (name: keyof RateValues) => state.errors?.[name]?.[0];

  return (
    <>
      <SheetHeader className="gap-1 pb-3">
        <SheetDescription className="text-xs">{roomName}</SheetDescription>
        <SheetTitle className="text-lg">{isNew ? "New rate" : rate.name}</SheetTitle>
      </SheetHeader>

      {/* onSubmit, not `action`: React resets a form after its action, which would wipe
          fields that default from page data when the save comes back with errors. */}
      <form
        ref={formRef}
        onSubmit={(event) => {
          event.preventDefault();
          if (!canEdit) return;
          submit(new FormData(event.currentTarget));
        }}
        id="rate-form"
        onChange={markDirty}
        className="flex-1 space-y-5 overflow-y-auto px-4 pb-6"
      >
        <input type="hidden" name="ratePlanId" value={rate?.id ?? ""} />
        {/* View-only roles see the rate, every field disabled. The form's
            space-y does not reach through a display:contents fieldset, so it
            spaces its own children. */}
        <EditFieldset className="space-y-5">
        <input type="hidden" name="roomId" value={roomId} />

        {errorEntries.length > 0 && (
          <Alert variant="destructive" role="alert">
            <AlertCircleIcon />
            <AlertTitle>
              {errorEntries.length === 1
                ? "One field needs your attention"
                : `${errorEntries.length} fields need your attention`}
            </AlertTitle>
          </Alert>
        )}

        <Section title="Basics">
          <FieldGroup className="gap-4">
            <Field data-invalid={!!err("name")}>
              <FieldLabel htmlFor="rate-name">Name</FieldLabel>
              <Input
                id="rate-name"
                name="name"
                data-field="name"
                defaultValue={v.name}
                disabled={pending}
                aria-invalid={!!err("name")}
                maxLength={LIMITS.rateName.max}
                placeholder="Bed & Breakfast"
                autoComplete="off"
              />
              {err("name") && <FieldError>{err("name")}</FieldError>}
            </Field>

            <Field data-invalid={!!err("description")}>
              <FieldLabel htmlFor="rate-description">Description</FieldLabel>
              <InputGroup>
                <InputGroupTextarea
                  id="rate-description"
                  name="description"
                  data-field="description"
                  defaultValue={v.description}
                  disabled={pending}
                  aria-invalid={!!err("description")}
                  rows={3}
                  className="min-h-20 resize-none"
                  placeholder="Optional"
                  onChange={(e) => setDescriptionLength(e.target.value.length)}
                />
                <InputGroupAddon align="block-end">
                  <InputGroupText
                    className={cn(
                      "tabular-nums",
                      descriptionLength > LIMITS.rateDescription.max && "text-destructive",
                    )}
                  >
                    {descriptionLength}/{LIMITS.rateDescription.max}
                  </InputGroupText>
                </InputGroupAddon>
              </InputGroup>
              <FieldDescription>
                Shown to guests under the rate name.
                {featured && " The first two lines show on the featured card."}
              </FieldDescription>
              {err("description") && <FieldError>{err("description")}</FieldError>}
            </Field>
          </FieldGroup>
        </Section>

        <Separator />

        <Section title="On the hotel page">
          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor="rate-featured">Feature this rate</FieldLabel>
              <FieldDescription>
                {featureSwitchText(refundable === "true")}
                {featuredInstead && ` ${featuredInstead.name} stops being featured.`}
              </FieldDescription>
            </FieldContent>
            {featured !== initiallyFeatured && <input type="hidden" name="featured" value={featured ? "on" : "off"} />}
            <Switch
              id="rate-featured"
              checked={featured}
              disabled={pending}
              onCheckedChange={(c) => {
                setFeatured(c);
                markDirty();
              }}
            />
          </Field>
          {featuredWhen && (
            <AttentionAlert role="status">
              <StarIcon aria-hidden />
              <AlertDescription className="text-foreground">{featuredWhen}</AlertDescription>
            </AttentionAlert>
          )}
        </Section>

        <Separator />

        <Section title="What's included">
          <FieldGroup className="gap-4">
            <Field>
              <FieldTitle>Meals</FieldTitle>
              <div className="flex flex-wrap gap-x-5 gap-y-2" role="group" aria-label="Meals">
                {(["breakfast", "lunch", "dinner"] as const).map((meal) => (
                  <div key={meal} className="flex items-center gap-2">
                    {meals[meal] && <input type="hidden" name={meal} value="on" />}
                    <Checkbox
                      id={`rate-${meal}`}
                      checked={meals[meal]}
                      disabled={pending}
                      onCheckedChange={(c) => {
                        setMeals((m) => ({ ...m, [meal]: c === true }));
                        markDirty();
                      }}
                    />
                    <FieldLabel htmlFor={`rate-${meal}`} className="font-normal capitalize">
                      {meal}
                    </FieldLabel>
                  </div>
                ))}
              </div>
              <FieldDescription aria-live="polite">
                Guests see <span className="text-foreground">{mealLabel(meals)}</span>.
              </FieldDescription>
            </Field>

            <Field>
              <FieldTitle>Extras</FieldTitle>
              <div className="flex flex-col gap-2" role="group" aria-label="Extras">
                {RATE_EXTRAS.map((extra) => (
                  <div key={extra.key} className="flex items-center gap-2">
                    {extras.has(extra.key) && <input type="hidden" name="extras" value={extra.key} />}
                    <Checkbox
                      id={`rate-extra-${extra.key}`}
                      checked={extras.has(extra.key)}
                      disabled={pending}
                      onCheckedChange={(c) => {
                        setExtras((prev) => {
                          const next = new Set(prev);
                          if (c === true) next.add(extra.key);
                          else next.delete(extra.key);
                          return next;
                        });
                        markDirty();
                      }}
                    />
                    <FieldLabel htmlFor={`rate-extra-${extra.key}`} className="font-normal">
                      {extra.label}
                    </FieldLabel>
                  </div>
                ))}
              </div>
            </Field>

            <Field data-invalid={!!err("otherInclusion")}>
              <FieldLabel htmlFor="rate-other">Other</FieldLabel>
              <Input
                id="rate-other"
                name="otherInclusion"
                data-field="otherInclusion"
                defaultValue={v.otherInclusion}
                disabled={pending}
                aria-invalid={!!err("otherInclusion")}
                maxLength={LIMITS.otherInclusion.max}
                placeholder="Optional, e.g. a bottle of wine on arrival"
                onChange={(e) => setOtherInclusion(e.target.value)}
              />
              {err("otherInclusion") && <FieldError>{err("otherInclusion")}</FieldError>}
              <TouristServiceNote text={otherInclusion} />
            </Field>
          </FieldGroup>
        </Section>

        <Separator />

        <Section title="Conditions">
          <FieldGroup className="gap-4">
            <Field data-invalid={!!err("minAdvanceDays")}>
              <FieldLabel htmlFor="rate-min-advance">Book at least</FieldLabel>
              <Select
                name="minAdvanceDays"
                value={minAdvance}
                onValueChange={(val) => {
                  setMinAdvance(val);
                  markDirty();
                }}
                disabled={pending}
              >
                <SelectTrigger id="rate-min-advance" data-field="minAdvanceDays" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MIN_ADVANCE_OPTIONS.map((d) => (
                    <SelectItem key={d} value={String(d)}>
                      {minAdvanceLabel(d)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {err("minAdvanceDays") && <FieldError>{err("minAdvanceDays")}</FieldError>}
            </Field>

            <Field data-invalid={!!err("maxAdvanceDays")}>
              <FieldLabel htmlFor="rate-max-advance">Book at most</FieldLabel>
              <Select
                name="maxAdvanceDays"
                value={maxAdvance}
                onValueChange={(val) => {
                  setMaxAdvance(val);
                  markDirty();
                }}
                disabled={pending}
              >
                <SelectTrigger id="rate-max-advance" data-field="maxAdvanceDays" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MAX_ADVANCE_OPTIONS.map((d) => (
                    <SelectItem key={d ?? "none"} value={d === null ? "none" : String(d)}>
                      {maxAdvanceLabel(d)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldDescription>Minimum and maximum stay are set in Rates &amp; Availability.</FieldDescription>
              {err("maxAdvanceDays") && <FieldError>{err("maxAdvanceDays")}</FieldError>}
            </Field>
          </FieldGroup>
        </Section>

        <Separator />

        <Section title="Cancellation">
          <Field data-invalid={!!err("refundable")}>
            <FieldLabel>Cancellation</FieldLabel>
            <RadioGroup
              name="refundable"
              aria-label="Cancellation"
              value={refundable}
              disabled={pending}
              onValueChange={(value) => {
                setRefundable(value);
                markDirty();
              }}
              className="gap-2"
            >
              {(
                [
                  ["true", `Refundable — follows your property's policy (${TIER_LABELS[propertyTier]})`, tierSummary(propertyTier, policyVersion)],
                  ["false", "Non-refundable", `${tierSummary("non_refundable", policyVersion)} ${NON_REFUNDABLE_PAIRING_LINE} Rooms that offer both usually get more bookings.`],
                ] as const
              ).map(([value, label, summary]) => (
                <RadioGroupCard
                  key={value}
                  value={value}
                  data-field="refundable"
                  aria-invalid={!!err("refundable")}
                  title={label}
                  description={summary}
                />
              ))}
            </RadioGroup>
            {err("refundable") && <FieldError>{err("refundable")}</FieldError>}
          </Field>
        </Section>

        <Separator />

        <Section title="Pricing">
          <p className="text-sm">
            Prices and availability are managed in Rates &amp; Availability.{" "}
            <Link href={pricingHref} className="inline-flex items-center gap-0.5 underline underline-offset-2 hover:no-underline">
              Open R&amp;A
              <ArrowUpRightIcon className="size-3.5" aria-hidden />
            </Link>
          </p>
          {!isNew && !rate.priced && (
            <p className="text-muted-foreground text-sm">This rate has no base rate yet.</p>
          )}
          {!isNew && rate.priced && (
            <p className="text-sm">
              Base rate <span className="font-medium tabular-nums">{formatCents(rate.barCents)}</span> a night.
            </p>
          )}
          {nonRefundable && nonRefundable.warnings.length > 0 ? (
            <NonRefundableNote warning={nonRefundable.warnings[0]} own={nonRefundable.warnings[0].rateId === rate?.id} />
          ) : nonRefundable?.standing?.check.kind === "below" &&
            !nonRefundable.standing.check.meetsRecommendation &&
            nonRefundable.standing.comparableName ? (
            <NonRefundableHint
              comparableName={nonRefundable.standing.comparableName}
              lessCents={nonRefundable.standing.check.lessCents}
              recommendedMaxCents={nonRefundable.standing.check.recommendedMaxCents}
            />
          ) : null}
        </Section>

        <Separator />

        <Section title="Status">
          <Field orientation="horizontal" data-invalid={!!err("active")}>
            <FieldContent>
              <FieldLabel htmlFor="rate-active">Active</FieldLabel>
              <FieldDescription>
                {isNew
                  ? "Save the rate, set its price in R&A, then switch it on."
                  : !rate.priced
                    ? "Set a price in R&A before switching this rate on."
                    : "Guests can book active rates on a published room."}
              </FieldDescription>
              {err("active") && <FieldError>{err("active")}</FieldError>}
            </FieldContent>
            {active && <input type="hidden" name="active" value="on" />}
            <Switch
              id="rate-active"
              data-field="active"
              checked={active}
              // Switching off is never blocked here; the server decides
              // whether this is a published room's last active rate.
              disabled={pending || (!active && !canActivate)}
              onCheckedChange={(c) => {
                setActive(c);
                markDirty();
              }}
            />
          </Field>
        </Section>
        </EditFieldset>
      </form>

      {/* Pinned, like the R&A Sheet's actions. */}
      <div className="flex items-center justify-end gap-2 border-t bg-(--ari-group) p-4">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
        <ViewOnlyHint side="top">
          <Button type="submit" size="sm" form="rate-form" disabled={pending || !canEdit}>
            {pending && <Spinner />}
            Save
          </Button>
        </ViewOnlyHint>
      </div>

      <NonRefundableConfirmDialog
        warnings={askNonRefundable}
        ownRateId={rate?.id ?? null}
        pending={pending || repricing}
        onCancel={() => setDismissed(state)}
        onSaveAnyway={() => lastSubmit.current && submit(lastSubmit.current, true)}
        onUsePrice={(cents) => void applyRecommendedPrice(cents)}
      />
    </>
  );
}
