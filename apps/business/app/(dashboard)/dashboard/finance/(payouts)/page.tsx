import { StatusBadge } from "@/components/ui/status-badge";
import { redirect } from "next/navigation";
import { getServerSession } from "@/lib/auth";
import { NoAccessPage } from "@/components/dashboard/no-access-page";
import { pageAccess } from "@/lib/page-access";
import { loadPayoutStatus } from "@/lib/finance/payout-status";
import { activeOrgId } from "@/lib/active-org";
import { ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { PageHeader } from "@/components/dashboard/page-header";
import { PageHold } from "@/components/dashboard/page-loaders";

export default async function FinancePage() {
  const session = await getServerSession();
  if (!session) redirect("/login");
  const access = await pageAccess("payouts");
  if (access.level === "none") {
    return (
      <PageHold id="payouts" fill>
        <NoAccessPage navKey="payouts" current={access.current} />
      </PageHold>
    );
  }
  // With no current hotel, the role that decides is the one in the session's org.
  const orgId = access.current ? null : await activeOrgId(session);
  const payouts = await loadPayoutStatus(access.current, { userId: session.user.id, orgId });

  return (
    <PageHold id="payouts">
      <PageHeader
        title="Payouts"
        description="Stripe pays your guests' payments out to your bank."
        className="px-4 lg:px-6"
      />
      <div className="px-4 lg:px-6">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              Payouts
              {payouts.state === "ok" ? (
                <StatusBadge tone={payouts.payoutsEnabled ? "positive" : "attention"}>
                  {payouts.payoutsEnabled ? "Active" : "Paused"}
                </StatusBadge>
              ) : null}
            </CardTitle>
            <CardDescription>
              Guests pay into your own Stripe account. OpenBookings never holds your money.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm">
            {payouts.state === "hidden" ? (
              <p className="text-muted-foreground">
                Payouts are visible to owners, general managers and back office.
              </p>
            ) : null}
            {payouts.state === "none" ? (
              <div className="flex flex-wrap items-center gap-3">
                <p className="text-muted-foreground">No Stripe account connected yet.</p>
                {/* No self-serve connect after onboarding yet: support links the account. Email, because the Support page may be switched off. */}
                <Button asChild size="sm">
                  <a href="mailto:support@openbookings.co?subject=Connect%20Stripe">Ask us to connect it</a>
                </Button>
              </div>
            ) : null}
            {payouts.state === "unavailable" ? (
              <p className="text-muted-foreground">
                We couldn&apos;t reach Stripe just now. Your payouts are not affected.
              </p>
            ) : null}
            {payouts.state === "ok" && payouts.requirementsDue > 0 ? (
              <p>
                Stripe needs {payouts.requirementsDue} more{" "}
                {payouts.requirementsDue === 1 ? "detail" : "details"} from you. Payouts can
                be paused until you provide {payouts.requirementsDue === 1 ? "it" : "them"}.
              </p>
            ) : null}
            {payouts.state === "none" ? null : (
              <div className="flex flex-wrap items-center gap-3">
                <Button asChild variant="outline" size="sm">
                  <a href="https://dashboard.stripe.com" target="_blank" rel="noopener noreferrer">
                    Open Stripe Dashboard
                    <ExternalLink aria-hidden />
                  </a>
                </Button>
                <span className="text-muted-foreground">Bank account, schedule, refunds and disputes live there.</span>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </PageHold>
  );
}
