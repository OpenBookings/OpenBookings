import { BRAND_NAME } from "@openbookings/site-config";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { roleAllows } from "@openbookings/authz/permissions";
import { getBillingProfile } from "@openbookings/billing/profiles";
import { countryNameOf } from "@openbookings/billing/render/document";
import { EU_COUNTRY_CODES, vatTreatmentFor } from "@openbookings/billing/vat";
import { getServerSession } from "@/lib/auth";
import { pageAccess } from "@/lib/page-access";
import { NoAccessPage } from "@/components/dashboard/no-access-page";
import { billingAccess } from "@/lib/billing/scope";
import { listInvoices, organizationReadiness, upcomingInvoice } from "@/lib/billing/queries";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/dashboard/page-header";
import { PageHold } from "@/components/dashboard/page-loaders";
import { BillingDetailsForm, type VatStatus } from "./_components/billing-details-form";
import { InvoiceList } from "./_components/invoice-list";
import { ReadinessChecklist } from "./_components/readiness-checklist";
import { UpcomingInvoiceCard } from "./_components/upcoming-invoice";

export const metadata: Metadata = { title: "Billing" };

const HEADER = (
  <PageHeader
    title="Billing"
    description={`Your monthly commission invoices from ${BRAND_NAME}, and the details we put on them.`}
    className="px-4 lg:px-6"
  />
);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function checkedOn(d: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(d);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return `${get("day")} ${MONTHS[get("month") - 1]} ${get("year")}`;
}

export default async function BillingPage() {
  const session = await getServerSession();
  if (!session) redirect("/login");

  const access = await pageAccess("billing");
  if (access.level === "none") {
    return (
      <PageHold id="billing" fill>
        <NoAccessPage navKey="billing" current={access.current} />
      </PageHold>
    );
  }

  // Access is decided here on every request, not by the layout.
  const scope = await billingAccess(session, { billing: ["read"] });
  if (!scope) {
    return (
      <PageHold id="billing">
        {HEADER}
        <div className="px-4 lg:px-6">
          <Card>
            <CardContent className="text-sm text-muted-foreground">
              Billing is visible to owners, general managers and back office.
            </CardContent>
          </Card>
        </div>
      </PageHold>
    );
  }

  const canUpdate = roleAllows(scope.memberRole, { billing: ["update"] }, false);
  const [profile, invoices, upcoming, properties, company] = await Promise.all([
    getBillingProfile(scope.db, scope.organizationId),
    listInvoices(scope),
    upcomingInvoice(scope, new Date()),
    organizationReadiness(scope),
    scope.db
      .query(`SELECT tin, tin_country, registration_court FROM org_profile WHERE organization_id = $1`, [scope.organizationId])
      .then(({ rows }) => rows[0] as { tin: string | null; tin_country: string | null; registration_court: string | null } | undefined),
  ]);

  let vatStatus: VatStatus = { state: "none", checkedOn: null };
  if (profile?.vatId && profile.countryCode) {
    let reverse = false;
    try {
      reverse = vatTreatmentFor(profile.countryCode) === "EU_REVERSE_CHARGE";
    } catch {
      reverse = true;
    }
    if (!reverse) vatStatus = { state: "not_needed", checkedOn: null };
    else if (profile.vatIdValid === true) vatStatus = { state: "verified", checkedOn: profile.vatIdCheckedAt ? checkedOn(profile.vatIdCheckedAt) : null };
    else if (profile.vatIdValid === false) vatStatus = { state: "invalid", checkedOn: null };
    else vatStatus = { state: "unverified", checkedOn: null };
  }

  const countries = EU_COUNTRY_CODES.map((code) => ({ code, name: countryNameOf(code) })).sort((a, b) => a.name.localeCompare(b.name));
  const values = {
    legalName: profile?.legalName ?? "",
    addressLine1: profile?.addressLine1 ?? "",
    addressLine2: profile?.addressLine2 ?? "",
    postalCode: profile?.postalCode ?? "",
    city: profile?.city ?? "",
    countryCode: profile?.countryCode ?? "",
    vatId: profile?.vatId ?? "",
    kvkNumber: profile?.kvkNumber ?? "",
    registrationCourt: company?.registration_court ?? "",
    tin: company?.tin ?? "",
    // Only when another country issued it; otherwise it follows the billing country.
    tinCountry: company?.tin_country && company.tin_country.trim() !== profile?.countryCode ? company.tin_country.trim() : "",
    billingEmail: profile?.billingEmail ?? "",
  };

  return (
    <PageHold id="billing">
      {HEADER}
      <div className="flex flex-col gap-4 px-4 md:gap-6 lg:px-6">
        <UpcomingInvoiceCard upcoming={upcoming} />
        <InvoiceList invoices={invoices} />
        <BillingDetailsForm values={values} countries={countries} vatStatus={vatStatus} canUpdate={canUpdate} />
        <ReadinessChecklist properties={properties} />
      </div>
    </PageHold>
  );
}
