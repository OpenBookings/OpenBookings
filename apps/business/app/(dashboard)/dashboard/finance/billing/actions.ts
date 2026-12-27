"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { getBillingProfile } from "@openbookings/billing/profiles";
import { emailDomainAcceptsMail, UNDELIVERABLE_EMAIL } from "@openbookings/mailing/email-domain";
import { getServerSession } from "@/lib/auth";
import { billingDetailsSchema, runVatCheck, storeBillingDetails, type VatCheckOutcome } from "@/lib/billing/details";
import { billingAccess } from "@/lib/billing/scope";
import { refreshGuestPages } from "@/lib/billing/refresh-guest-pages";

export type BillingFormState = {
  ok: boolean;
  message: string | null;
  fieldErrors: Record<string, string>;
  vat: VatCheckOutcome | null;
};

const BILLING_PATH = "/dashboard/finance/billing";
const FIELDS = ["legalName", "addressLine1", "addressLine2", "postalCode", "city", "countryCode", "vatId", "kvkNumber", "registrationCourt", "tin", "tinCountry", "billingEmail"] as const;

const fail = (message: string, fieldErrors: Record<string, string> = {}): BillingFormState => ({
  ok: false,
  message,
  fieldErrors,
  vat: null,
});

/** The caller's organization, when their role may update billing. Checked on every call, never taken from the page. */
async function updater() {
  return billingAccess(await getServerSession(), { billing: ["update"] });
}

/**
 * Saves the billing details (`billing:update`). The country must be in the
 * EU. After saving, a non-Dutch VAT number is checked against VIES; when VIES
 * cannot answer, the details are still saved and the number stays "not
 * verified yet".
 */
export async function saveBillingDetails(_prev: BillingFormState, formData: FormData): Promise<BillingFormState> {
  const scope = await updater();
  if (!scope) return fail("You don't have permission to change the billing details.");

  const raw = Object.fromEntries(FIELDS.map((f) => [f, String(formData.get(f) ?? "")]));
  const parsed = billingDetailsSchema.safeParse(raw);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "");
      if (key && !fieldErrors[key]) fieldErrors[key] = issue.message;
    }
    return fail("Check the highlighted fields.", fieldErrors);
  }

  if (!(await emailDomainAcceptsMail(parsed.data.billingEmail))) {
    return fail("Check the highlighted fields.", { billingEmail: UNDELIVERABLE_EMAIL });
  }

  const { outcome } = await storeBillingDetails(scope.db, scope.organizationId, parsed.data);
  revalidatePath(BILLING_PATH);
  // The Overview's "Complete company details" reads the same TIN and address.
  revalidatePath("/dashboard");
  // Every hotel's page shows the company's legal details from here. Refreshed
  // after the response, a few at a time, so the save never waits for them.
  // The details are saved by now: a failure here costs stale pages, not the save.
  try {
    const { rows } = await scope.db.query(`SELECT slug FROM properties WHERE organization_id = $1`, [scope.organizationId]);
    const slugs = (rows as { slug: string }[]).map((r) => r.slug);
    after(() => refreshGuestPages(slugs));
  } catch (error) {
    console.error("[billing] finding the hotel pages to refresh failed:", error instanceof Error ? error.message : error);
  }
  return { ok: true, message: "Billing details saved.", fieldErrors: {}, vat: outcome };
}

/** Checks the saved VAT number against VIES again (`billing:update`), for the "Check again" button. */
export async function recheckVatId(): Promise<BillingFormState> {
  const scope = await updater();
  if (!scope) return fail("You don't have permission to change the billing details.");
  const profile = await getBillingProfile(scope.db, scope.organizationId);
  if (!profile?.vatId) return fail("Save your VAT number first.");

  const outcome = await runVatCheck(scope.db, profile);
  revalidatePath(BILLING_PATH);
  return { ok: true, message: null, fieldErrors: {}, vat: outcome };
}
