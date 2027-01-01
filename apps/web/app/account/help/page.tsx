import type { Metadata } from "next";
import Link from "next/link";
import { ChevronDown, FileText, LifeBuoy, LockKeyhole, Mail, MessageSquare, CalendarDays } from "lucide-react";
import {
  policyRuleLines,
  REFUND_TIMING_LINE,
  TIER_LABELS,
  tierSummary,
  unstayedTaxException,
} from "@openbookings/pricing";
import { getPool } from "@openbookings/db";
import { policyInForce } from "@openbookings/legal";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PageHeader, Row, RowList, Section } from "../_components/section";

export const metadata: Metadata = { title: "Help & Support" };

/** `policyVersion`: the rules a booking made now gets. */
const faq = (policyVersion: string): { q: string; a: React.ReactNode }[] => [
  {
    q: "How do I change or cancel a booking?",
    a: (
      <>
        Open the booking from{" "}
        <Link href="/account/bookings" className="underline underline-offset-2 hover:text-foreground">
          Bookings
        </Link>
        . You can cancel the whole booking or a single room, and you see the exact refund before you confirm. To change
        dates, message the property.
      </>
    ),
  },
  {
    q: "What do Flex, Standard and Non-refundable mean?",
    a: (
      <ul className="flex flex-col gap-1.5">
        {(["flex", "standard", "non_refundable"] as const).map((tier) => (
          <li key={tier}>
            <span className="font-medium text-foreground">{TIER_LABELS[tier]}:</span> {tierSummary(tier, policyVersion)}
          </li>
        ))}
        <li>{policyRuleLines(policyVersion).earlyDeparture}</li>
        <li>
          {policyRuleLines(policyVersion).noShow} {policyRuleLines(policyVersion).touristTax} {unstayedTaxException(policyVersion)}
        </li>
      </ul>
    ),
  },
  {
    q: "When does my refund arrive?",
    a: `Refunds go back to the card you paid with. ${REFUND_TIMING_LINE}`,
  },
  {
    q: "Can I pay at the property?",
    a: "Your stay and tourist tax are paid in full on OpenBookings when you book. The one exception is a cot or extra bed: if you add one, its price is shown when you book and you pay for it at the property.",
  },
  {
    q: "How do I reach the property before I arrive?",
    a: (
      <>
        Open the booking and choose Message the property. Replies show up in{" "}
        <Link href="/account/messages" className="underline underline-offset-2 hover:text-foreground">
          Messages
        </Link>
        .
      </>
    ),
  },
];

export default async function HelpPage() {
  const policyVersion = await policyInForce(getPool());
  return (
    <>
      <PageHeader title="Help & Support" description="Answers to common questions, and how to reach us." />

      <Section id="help-faq" title="Common questions">
        <Card className="gap-0 divide-y overflow-hidden py-0">
          {faq(policyVersion).map((item) => (
            <details key={item.q} className="group">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-4 text-sm font-medium outline-none hover:bg-accent focus-visible:bg-accent [&::-webkit-details-marker]:hidden">
                {item.q}
                <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
              </summary>
              <div className="px-5 pb-4 text-sm text-muted-foreground">{item.a}</div>
            </details>
          ))}
        </Card>
      </Section>

      <Section id="help-contact" title="Contact us" helper="Our AI assistant may answer first, and every reply it writes says so. A person is always available if you ask.">
        <RowList>
          <ul className="divide-y">
            <Row
              icon={<LifeBuoy aria-hidden className="size-5" />}
              name="Bookings and payments"
              meta="support@openbookings.co"
              actions={
                <Button asChild variant="outline" className="h-11">
                  <a href="mailto:support@openbookings.co">
                    <Mail aria-hidden />
                    Email support
                  </a>
                </Button>
              }
            />
            <Row
              icon={<LockKeyhole aria-hidden className="size-5" />}
              name="Privacy and your data"
              meta="privacy@openbookings.co · we reply within 5 business days"
              actions={
                <Button asChild variant="outline" className="h-11">
                  <a href="mailto:privacy@openbookings.co">
                    <Mail aria-hidden />
                    Email privacy
                  </a>
                </Button>
              }
            />
            <Row
              icon={<MessageSquare aria-hidden className="size-5" />}
              name="A question about your stay"
              meta="The property knows its rooms, parking and check-in best."
              actions={
                <Button asChild variant="outline" className="h-11">
                  <Link href="/account/bookings">
                    <CalendarDays aria-hidden />
                    Open a booking
                  </Link>
                </Button>
              }
            />
          </ul>
        </RowList>
      </Section>

      <Section id="help-legal" title="Legal">
        <RowList>
          <ul className="divide-y">
            <Row
              icon={<FileText aria-hidden className="size-5" />}
              name={
                <Link href="/legal/en/terms" className="hover:underline">
                  Terms of service
                </Link>
              }
            />
            <Row
              icon={<FileText aria-hidden className="size-5" />}
              name={
                <Link href="/legal/en/privacy" className="hover:underline">
                  Privacy policy
                </Link>
              }
            />
          </ul>
        </RowList>
      </Section>
    </>
  );
}
