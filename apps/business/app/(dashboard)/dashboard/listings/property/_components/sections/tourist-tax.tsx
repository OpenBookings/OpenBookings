"use client";

import { BRAND_NAME } from "@openbookings/site-config";
import { StatusBadge } from "@/components/ui/status-badge";
import * as React from "react";
import { ChevronDownIcon, LandmarkIcon, PlusIcon, Trash2Icon } from "lucide-react";
import posthog from "posthog-js";
import { toast } from "sonner";
import { describeCharge } from "@openbookings/pricing";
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
import { PageHeader } from "@/components/dashboard/page-header";
import { Button } from "@/components/ui/button";
import { useEditAccess, ViewOnlyHint } from "@/components/dashboard/edit-access";
import { Card } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { addTouristTaxRule, deleteTouristTaxRule } from "../../_lib/actions";
import { groupRules } from "../../_lib/tourist-tax-view";
import type { TouristTaxRuleRecord } from "../../_lib/types";
import { ExampleCalculator } from "../tourist-tax/example-calculator";
import { RuleDialog } from "../tourist-tax/rule-dialog";
import type { SectionProps } from "./props";
import { runAction } from "@/lib/run-action";

/** "1 January 2027". A date has no time zone, so it is formatted as UTC. */
const longDate = (value: string) =>
  new Date(`${value}T00:00:00Z`).toLocaleDateString("en-GB", {
    timeZone: "UTC",
    day: "numeric",
    month: "long",
    year: "numeric",
  });

/**
 * Not a SectionForm: a rule is a dated record that saves on its own, not a
 * field held until Save. Started rules are history and stay read-only; a host
 * changes their tourist tax by adding a rule with a later date.
 */
export function TouristTaxSection({ data }: SectionProps) {
  const { property, touristTax } = data;
  const { rules, commissionRate, today } = touristTax;
  const [adding, setAdding] = React.useState(false);
  const { canEdit } = useEditAccess();
  const groups = groupRules(rules, today);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        title="Tourist tax"
        description={`Added on top of your room prices. Guests see one all-in price, and ${BRAND_NAME} never takes commission on tourist tax. You pay it to your town.`}
        actions={
          rules.length > 0 ? (
            <ViewOnlyHint>
              <Button size="sm" disabled={!canEdit} onClick={() => setAdding(true)}>
                <PlusIcon />
                New rule
              </Button>
            </ViewOnlyHint>
          ) : null
        }
        className="border-b px-6 py-5"
      />

      <div className="flex-1 overflow-y-auto px-6 py-6">
        {rules.length === 0 ? (
          <Empty className="border border-dashed">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <LandmarkIcon />
              </EmptyMedia>
              <EmptyTitle>No tourist tax set up</EmptyTitle>
              <EmptyDescription>
                If your town charges tourist tax, add it here so it is included in what guests
                pay. A percentage, an amount per person or room, per night, or a mix. If it
                doesn&apos;t, say so: going live waits for one or the other.
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent className="flex-row flex-wrap justify-center">
              <ViewOnlyHint>
                <Button disabled={!canEdit} onClick={() => setAdding(true)}>
                  <PlusIcon />
                  Set up tourist tax
                </Button>
              </ViewOnlyHint>
              <NoTouristTaxButton propertyId={property.id} today={today} disabled={!canEdit} />
            </EmptyContent>
          </Empty>
        ) : (
          <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_24rem]">
            <div className="flex flex-col gap-4">
              {groups.current ? (
                <RuleCard propertyId={property.id} rule={groups.current} status="current" today={today} />
              ) : (
                <Empty className="gap-0 border p-4 md:p-6">
                  <EmptyDescription>
                    No rule applies yet. Guests pay no tourist tax until your first rule starts.
                  </EmptyDescription>
                </Empty>
              )}

              {groups.upcoming.map((rule) => (
                <RuleCard key={rule.id} propertyId={property.id} rule={rule} status="upcoming" today={today} />
              ))}

              {groups.previous.length > 0 && (
                <Collapsible>
                  <CollapsibleTrigger asChild>
                    <Button variant="ghost" size="sm" className="group self-start">
                      Earlier rules ({groups.previous.length})
                      <ChevronDownIcon className="transition-transform group-data-[state=open]:rotate-180" />
                    </Button>
                  </CollapsibleTrigger>
                  <CollapsibleContent className="mt-3 flex flex-col gap-4">
                    {groups.previous.map((rule) => (
                      <RuleCard key={rule.id} propertyId={property.id} rule={rule} status="previous" today={today} />
                    ))}
                  </CollapsibleContent>
                </Collapsible>
              )}
            </div>

            <div className="lg:sticky lg:top-0 lg:self-start">
              <ExampleCalculator rules={rules} commissionRate={commissionRate} defaultArrival={today} />
            </div>
          </div>
        )}
      </div>

      <RuleDialog
        propertyId={property.id}
        today={today}
        waitingFrom={groups.upcoming[0]?.effectiveFrom ?? null}
        commissionRate={commissionRate}
        country={property.country}
        open={adding}
        onOpenChange={setAdding}
      />
    </div>
  );
}

/**
 * "None here": a rule with no charges from today, which is what "No tourist
 * tax" already means to pricing. It answers Go live's tourist tax row, and it
 * stays a dated record like any other rule: a town that starts charging later
 * gets a new rule from that date.
 */
function NoTouristTaxButton({ propertyId, today, disabled }: { propertyId: string; today: string; disabled: boolean }) {
  const [pending, startTransition] = React.useTransition();
  function save() {
    startTransition(async () => {
      const outcome = await runAction(() =>
        addTouristTaxRule(propertyId, {
          effectiveFrom: today,
          charges: [],
          childrenExempt: false,
          infantsTaxed: false,
          taxesUnstayedNights: false,
          maxNights: null,
        }),
      );
      const result = outcome.ok ? outcome.value : ({ ok: false, error: outcome.message } as const);
      if (!result.ok) {
        toast.error("Could not save", { description: result.error });
        return;
      }
      toast.success("Saved: no tourist tax here");
      posthog.capture("tourist_tax_none_here");
    });
  }
  return (
    <ViewOnlyHint>
      <Button variant="outline" disabled={disabled || pending} onClick={save}>
        No tourist tax here
      </Button>
    </ViewOnlyHint>
  );
}

const STATUS = {
  current: { label: "Current", tone: "positive" },
  upcoming: { label: "Upcoming", tone: "attention" },
  previous: { label: "Ended", tone: "neutral" },
} as const;

function RuleCard({
  propertyId,
  rule,
  status,
  today,
}: {
  propertyId: string;
  rule: TouristTaxRuleRecord;
  status: keyof typeof STATUS;
  today: string;
}) {
  const [confirming, setConfirming] = React.useState(false);
  const [pending, startTransition] = React.useTransition();
  const { canEdit } = useEditAccess();
  // Same line the save path draws: no night has been charged under it yet.
  const deletable = rule.effectiveFrom >= today;

  const options = [
    rule.childrenExempt && "Children don't pay",
    !rule.childrenExempt && rule.infantsTaxed && "Infants pay too",
    rule.taxesUnstayedNights && "Also on nights paid for but not stayed",
    rule.maxNights && `At most ${rule.maxNights} ${rule.maxNights === 1 ? "night" : "nights"} taxed`,
  ].filter(Boolean) as string[];

  function remove() {
    startTransition(async () => {
      const outcome = await runAction(() => deleteTouristTaxRule(propertyId, rule.id));
      const result = outcome.ok ? outcome.value : ({ ok: false, error: outcome.message } as const);
      if (!result.ok) {
        toast.error("Could not delete this rule", { description: result.error });
        return;
      }
      toast.success("Tourist tax rule deleted");
      posthog.capture("tourist_tax_rule_deleted");
      setConfirming(false);
    });
  }

  return (
    <Card className="gap-3 p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <StatusBadge tone={STATUS[status].tone}>{STATUS[status].label}</StatusBadge>
            <span className="font-medium">
              {status === "upcoming" ? "Starts" : "From"} {longDate(rule.effectiveFrom)}
            </span>
          </div>
        </div>
        {deletable && (
          <ViewOnlyHint>
            <Button
              variant="ghost"
              size="icon"
              disabled={!canEdit}
              aria-label={`Delete the rule starting ${longDate(rule.effectiveFrom)}`}
              onClick={() => setConfirming(true)}
            >
              <Trash2Icon />
            </Button>
          </ViewOnlyHint>
        )}
      </div>

      {rule.charges.length === 0 ? (
        <p className="text-sm">No tourist tax.</p>
      ) : (
        <ul className="flex flex-col gap-1 text-sm">
          {rule.charges.map((charge, i) => (
            <li key={i}>{describeCharge(charge)}</li>
          ))}
        </ul>
      )}

      {options.length > 0 && (
        <ul className="flex flex-col gap-1 text-muted-foreground text-sm">
          {options.map((o) => (
            <li key={o}>{o}</li>
          ))}
        </ul>
      )}

      <AlertDialog open={confirming} onOpenChange={(o) => !pending && setConfirming(o)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this rule?</AlertDialogTitle>
            <AlertDialogDescription>
              The rule starting {longDate(rule.effectiveFrom)} will not apply. Bookings already
              made keep the tourist tax they were charged.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Keep it</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                remove();
              }}
              disabled={pending}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
