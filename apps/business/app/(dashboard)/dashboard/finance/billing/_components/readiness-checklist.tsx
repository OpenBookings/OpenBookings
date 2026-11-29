import { Check, Circle } from "lucide-react";
import type { ReactNode } from "react";
import type { ReadinessItem } from "@openbookings/billing/readiness";
import type { PropertyChecklist } from "@/lib/billing/queries";
import { ConsoleLink } from "@/components/dashboard/console-link";
import { STRIPE_DASHBOARD_URL } from "@/lib/stripe-dashboard";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

/**
 * Where each missing item is fixed. The listings links switch to the item's
 * hotel (`?property=`), so ConsoleLink renders them as full page loads.
 * Stripe is fixed outside the console: with no account yet support connects
 * it (email, because the Support page may be switched off); an account that
 * can't take charges yet finishes in the host's own Stripe Dashboard.
 */
function fixLink(item: ReadinessItem, propertyId: string): string {
  switch (item) {
    case "stripe_account":
      return "mailto:support@openbookings.co?subject=Connect%20Stripe";
    case "stripe_charges":
      return STRIPE_DASHBOARD_URL;
    case "rates_confirmed":
      return `/dashboard/listings/rates-availability?property=${propertyId}`;
    case "legal_details":
      return `/dashboard/listings/property?property=${propertyId}`;
    case "billing_profile":
    case "vat_id_verified":
      return "#billing-details";
  }
}

function FixLink({ href, children }: { href: string; children: ReactNode }) {
  const className = "underline underline-offset-2";
  if (href.startsWith("mailto:")) return <a href={href} className={className}>{children}</a>;
  if (href.startsWith("https://")) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className={className}>
        {children}
        <span className="sr-only"> (opens Stripe in a new tab)</span>
      </a>
    );
  }
  return <ConsoleLink href={href} className={className}>{children}</ConsoleLink>;
}

/** Per property, what is still needed before it can go live and take bookings. */
export function ReadinessChecklist({ properties }: { properties: PropertyChecklist[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Ready to take bookings</CardTitle>
        <CardDescription>
          A property can only be published and booked once these are in place, so every commission invoice has the
          details it needs.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        {properties.length === 0 ? <p className="text-muted-foreground">You have no properties yet.</p> : null}
        {properties.map((p) => (
          <div key={p.propertyId} className="flex flex-col gap-1.5">
            <p className="font-medium">{p.name}</p>
            {p.missing.length === 0 ? (
              <p className="flex items-center gap-2 text-muted-foreground">
                <Check className="size-4" aria-hidden /> Everything is in place.
              </p>
            ) : (
              <ul className="flex flex-col gap-1">
                {p.missing.map((m) => (
                  <li key={m.item} className="flex items-center gap-2">
                    <Circle className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                    <FixLink href={fixLink(m.item, p.propertyId)}>{m.text}</FixLink>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
