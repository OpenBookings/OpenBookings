"use server";

import { revalidatePath } from "next/cache";
import { userOwnsProperty } from "@openbookings/authz";
import { query, queryOne, type Queryable } from "@openbookings/db";
import { retrieveConnectAccount } from "@openbookings/stripe";
import type { z } from "zod";
import { getServerSession } from "@/lib/auth";
import { currentPropertyPin } from "@/lib/current-property";
import { purgePropertyPageBySlug } from "@/lib/purge-property-page";
import { canPublish } from "./completion";
import { publishBlocker } from "./publish-readiness";
import { loadEditorData } from "./query";
import * as touristTax from "./tourist-tax-mutations";
import {
  identitySchema,
  legalSchema,
  locationSchema,
  overviewSchema,
  policiesSchema,
} from "./schema";
import type { FormState } from "./types";

/**
 * Ownership is checked on every write, through the authz package rather than
 * inline SQL. A property id arriving in a FormData field is attacker-controlled
 * like any other form value. The check is pinned to the current hotel, so a
 * stale tab still showing another hotel cannot save to it.
 */
async function authorize(propertyId: string) {
  const session = await getServerSession();
  if (!session) throw new Error("Unauthenticated");
  if (!propertyId || !(await userOwnsProperty(session, propertyId, await currentPropertyPin()))) {
    // Deliberately not "forbidden": a host must not be able to probe which
    // property ids exist.
    throw new Error("Not found");
  }
  return session;
}

/**
 * The 1:1 content row may not exist yet — a property seeded before this feature,
 * or one whose promotion predates property_content. Every section that writes to
 * it calls this first, so no section has to care.
 */
async function ensureContentRow(propertyId: string) {
  await query(
    `INSERT INTO property_content (property_id) VALUES ($1)
     ON CONFLICT (property_id) DO NOTHING`,
    [propertyId],
  );
}

/**
 * The public listing page is server-rendered from these same rows, so a save
 * that only revalidates the dashboard leaves guests looking at stale content.
 *
 * `revalidatePath` only reaches routes in *this* app, and `/p/<slug>` belongs
 * to apps/web in a different container. The purge is what crosses the app
 * boundary: Redis, then the guest app's page cache, then Cloudflare.
 */
async function revalidateBoth(propertyId: string) {
  const row = await queryOne<{ slug: string }>(
    `SELECT slug FROM properties WHERE id = $1`,
    [propertyId],
  );
  revalidatePath("/dashboard/listings/property");
  if (row) {
    await purgePropertyPageBySlug(row.slug);
  }
}

/** zod's flatten() shape is exactly what the Field components consume. */
function fieldErrors(error: z.ZodError): Record<string, string[]> {
  return error.flatten().fieldErrors as Record<string, string[]>;
}

export async function saveIdentity(
  _prev: FormState<z.input<typeof identitySchema>>,
  formData: FormData,
): Promise<FormState<z.input<typeof identitySchema>>> {
  const propertyId = String(formData.get("propertyId") ?? "");
  const values = {
    name: String(formData.get("name") ?? ""),
    subtitle: String(formData.get("subtitle") ?? ""),
  };

  await authorize(propertyId);

  const parsed = identitySchema.safeParse(values);
  if (!parsed.success) return { values, errors: fieldErrors(parsed.error), success: false };

  await query(
    `UPDATE properties SET name = $1, subtitle = $2, updated_at = NOW() WHERE id = $3`,
    [parsed.data.name, parsed.data.subtitle, propertyId],
  );

  await revalidateBoth(propertyId);
  return { values, errors: null, success: true };
}

export async function saveOverview(
  _prev: FormState<z.input<typeof overviewSchema>>,
  formData: FormData,
): Promise<FormState<z.input<typeof overviewSchema>>> {
  const propertyId = String(formData.get("propertyId") ?? "");
  const values = {
    overviewHeadline: String(formData.get("overviewHeadline") ?? ""),
    overviewDescription: String(formData.get("overviewDescription") ?? ""),
    ctaHeadline: String(formData.get("ctaHeadline") ?? ""),
    ctaBody: String(formData.get("ctaBody") ?? ""),
    amenityIds: formData.getAll("amenityIds").map(String),
  };

  await authorize(propertyId);

  const parsed = overviewSchema.safeParse(values);
  if (!parsed.success) return { values, errors: fieldErrors(parsed.error), success: false };

  await ensureContentRow(propertyId);
  await query(
    `UPDATE property_content
     SET overview_headline = $1, overview_description = $2,
         cta_headline = $3, cta_body = $4, updated_at = NOW()
     WHERE property_id = $5`,
    [
      parsed.data.overviewHeadline,
      parsed.data.overviewDescription,
      parsed.data.ctaHeadline,
      parsed.data.ctaBody,
      propertyId,
    ],
  );

  // Replace-all rather than diff: the set is small, the join table has no other
  // columns to preserve, and a diff would need a transaction to stay consistent.
  await query(`DELETE FROM property_amenities WHERE property_id = $1`, [propertyId]);
  await query(
    `INSERT INTO property_amenities (property_id, amenity_id)
     SELECT $1, UNNEST($2::uuid[])`,
    [propertyId, parsed.data.amenityIds],
  );

  await revalidateBoth(propertyId);
  return { values, errors: null, success: true };
}

export async function savePolicies(
  _prev: FormState<Record<string, unknown>>,
  formData: FormData,
): Promise<FormState<Record<string, unknown>>> {
  const propertyId = String(formData.get("propertyId") ?? "");
  const values = {
    checkInTime: String(formData.get("checkInTime") ?? ""),
    checkInUntil: String(formData.get("checkInUntil") ?? ""),
    checkOutTime: String(formData.get("checkOutTime") ?? ""),
    reception24h: formData.get("reception24h"),
    cancellationTier: String(formData.get("cancellationTier") ?? ""),
    childrenWelcome: formData.get("childrenWelcome"),
    minCheckInAge: String(formData.get("minCheckInAge") ?? ""),
    petsAllowed: formData.get("petsAllowed"),
    paymentMethods: formData.getAll("paymentMethods").map(String),
    finePrint: formData.getAll("finePrint").map(String),
  };

  await authorize(propertyId);

  const parsed = policiesSchema.safeParse(values);
  if (!parsed.success) return { values, errors: fieldErrors(parsed.error), success: false };
  const d = parsed.data;

  await query(
    `UPDATE properties
     SET check_in_time = $1::time, check_in_until = $2::time,
         check_out_time = $3::time, cancellation_tier = $4::cancellation_tier,
         -- Saving the form is choosing the tier on it: Go live's
         -- cancellation row is done from here on (P3).
         cancellation_tier_set_at = NOW(),
         updated_at = NOW()
     WHERE id = $5`,
    [d.checkInTime, d.checkInUntil, d.checkOutTime, d.cancellationTier, propertyId],
  );

  await ensureContentRow(propertyId);
  await query(
    `UPDATE property_content
     SET reception_24h = $1,
         -- Not a host choice: every payment goes through the platform, so a
         -- booking is always paid up front. Written on every save so a row
         -- predating 0021 cannot keep saying otherwise.
         prepayment_required = true,
         children_welcome = $2, min_check_in_age = $3, pets_allowed = $4,
         payment_methods = $5::text[], fine_print = $6::text[], updated_at = NOW()
     WHERE property_id = $7`,
    [
      d.reception24h,
      d.childrenWelcome,
      d.minCheckInAge,
      d.petsAllowed,
      d.paymentMethods,
      d.finePrint,
      propertyId,
    ],
  );

  await revalidateBoth(propertyId);
  return { values, errors: null, success: true };
}

/**
 * "Keep Standard": the host chooses the tier the property already has (the
 * default), without saving the rest of the policies form, which may not be
 * complete yet. Records the choice once; the tier itself is not touched.
 */
export async function keepCancellationTier(propertyId: string): Promise<{ ok: boolean }> {
  await authorize(propertyId);
  await query(
    `UPDATE properties
     SET cancellation_tier_set_at = NOW(), updated_at = NOW()
     WHERE id = $1 AND cancellation_tier_set_at IS NULL`,
    [propertyId],
  );
  revalidatePath("/dashboard/listings/property");
  revalidatePath("/dashboard");
  return { ok: true };
}

export async function saveLocation(
  _prev: FormState<Record<string, unknown>>,
  formData: FormData,
): Promise<FormState<Record<string, unknown>>> {
  const propertyId = String(formData.get("propertyId") ?? "");
  const values = {
    locationAbout: String(formData.get("locationAbout") ?? ""),
    addressLine1: String(formData.get("addressLine1") ?? ""),
    addressLine2: String(formData.get("addressLine2") ?? ""),
    postalCode: String(formData.get("postalCode") ?? ""),
    city: String(formData.get("city") ?? ""),
    country: String(formData.get("country") ?? ""),
    timezone: String(formData.get("timezone") ?? ""),
    lat: String(formData.get("lat") ?? ""),
    lon: String(formData.get("lon") ?? ""),
    pinSetManually: formData.get("pinSetManually"),
  };

  await authorize(propertyId);

  const parsed = locationSchema.safeParse(values);
  if (!parsed.success) return { values, errors: fieldErrors(parsed.error), success: false };
  const d = parsed.data;

  await query(
    `UPDATE properties
     SET address_line_1 = $1, address_line_2 = $2, postal_code = $3,
         city = $4, country = $5, timezone = $6,
         location = ST_SetSRID(ST_MakePoint($7::float8, $8::float8), 4326)::geography,
         pin_set_manually = $9, updated_at = NOW()
     WHERE id = $10`,
    [
      d.addressLine1, d.addressLine2, d.postalCode, d.city, d.country, d.timezone,
      d.lon, d.lat, d.pinSetManually, propertyId,
    ],
  );

  await ensureContentRow(propertyId);
  await query(
    `UPDATE property_content SET location_about = $1, updated_at = NOW() WHERE property_id = $2`,
    [d.locationAbout, propertyId],
  );

  await revalidateBoth(propertyId);
  return { values, errors: null, success: true };
}

export async function saveLegal(
  _prev: FormState<z.input<typeof legalSchema>>,
  formData: FormData,
): Promise<FormState<z.input<typeof legalSchema>>> {
  const propertyId = String(formData.get("propertyId") ?? "");
  const values = {
    legalCompanyName: String(formData.get("legalCompanyName") ?? ""),
    contactEmail: String(formData.get("contactEmail") ?? ""),
    contactPhone: String(formData.get("contactPhone") ?? ""),
    companyRegistration: String(formData.get("companyRegistration") ?? ""),
    vatNumber: String(formData.get("vatNumber") ?? ""),
  };

  await authorize(propertyId);

  const parsed = legalSchema.safeParse(values);
  if (!parsed.success) return { values, errors: fieldErrors(parsed.error), success: false };
  const d = parsed.data;

  await ensureContentRow(propertyId);
  await query(
    `UPDATE property_content
     SET legal_company_name = $1, contact_email = $2, contact_phone = $3,
         company_registration = $4, vat_number = $5, updated_at = NOW()
     WHERE property_id = $6`,
    [d.legalCompanyName, d.contactEmail, d.contactPhone, d.companyRegistration, d.vatNumber, propertyId],
  );

  await revalidateBoth(propertyId);
  return { values, errors: null, success: true };
}

export interface HighlightInput {
  label: string;
  icon: string;
  distance: string;
}

/**
 * Nearby highlights are optional, so they save independently of the Location
 * form rather than blocking it. Replace-all, for the same reason as amenities.
 */
export async function saveHighlights(
  propertyId: string,
  rows: HighlightInput[],
): Promise<{ ok: boolean }> {
  await authorize(propertyId);

  const clean = rows
    .map((r) => ({
      label: r.label.trim(),
      icon: r.icon.trim(),
      distance: r.distance.trim(),
    }))
    .filter((r) => r.label && r.icon && r.distance)
    .slice(0, 12);

  await query(`DELETE FROM property_highlights WHERE property_id = $1`, [propertyId]);
  if (clean.length > 0) {
    await query(
      `INSERT INTO property_highlights (property_id, label, icon, distance, sort_order)
       SELECT $1, l, i, d, ord - 1
       FROM UNNEST($2::text[], $3::text[], $4::text[]) WITH ORDINALITY AS t(l, i, d, ord)`,
      [propertyId, clean.map((r) => r.label), clean.map((r) => r.icon), clean.map((r) => r.distance)],
    );
  }

  await revalidateBoth(propertyId);
  return { ok: true };
}

const globalDb: Queryable = {
  query: async (text, values) => ({ rows: await query(text, values) }),
};

/**
 * Publishing is gated on the same completeness rule the rail shows, re-checked
 * here against freshly loaded data: the client's view of completeness is a
 * convenience, not an authority. It also needs the property to be ready to be
 * paid for: a Stripe account that can charge, confirmed rates, legal details
 * and a billing profile.
 */
export async function setPublished(
  propertyId: string,
  published: boolean,
): Promise<{ ok: boolean; error?: string }> {
  const session = await authorize(propertyId);

  if (published) {
    const data = await loadEditorData(session, propertyId);
    if (!data || !canPublish(data)) {
      return { ok: false, error: "Finish every section before publishing." };
    }
    const blocker = await publishBlocker(
      globalDb,
      propertyId,
      async (accountId) => (await retrieveConnectAccount(accountId)).charges_enabled === true,
    );
    if (blocker) return { ok: false, error: blocker };
  }

  await query(`UPDATE properties SET is_active = $1, updated_at = NOW() WHERE id = $2`, [
    published,
    propertyId,
  ]);

  await revalidateBoth(propertyId);
  return { ok: true };
}

/**
 * Tourist tax rules. Unlike the form sections these save on their own, one
 * rule at a time: a rule is a dated record rather than a field to overwrite.
 * The rules themselves live in tourist-tax-mutations.ts.
 */
export async function addTouristTaxRule(
  propertyId: string,
  rule: unknown,
): Promise<touristTax.Result<{ ruleId: string }>> {
  const session = await getServerSession();
  if (!session) throw new Error("Unauthenticated");
  const result = await touristTax.addTouristTaxRule(session, propertyId, rule);
  if (result.ok) await revalidateBoth(propertyId);
  return result;
}

export async function deleteTouristTaxRule(
  propertyId: string,
  ruleId: string,
): Promise<touristTax.Result> {
  const session = await getServerSession();
  if (!session) throw new Error("Unauthenticated");
  const result = await touristTax.deleteTouristTaxRule(session, propertyId, ruleId);
  if (result.ok) await revalidateBoth(propertyId);
  return result;
}
