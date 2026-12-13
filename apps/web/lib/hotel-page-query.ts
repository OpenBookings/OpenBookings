import type { PropertyCancellationTier } from "@openbookings/pricing";
import { sql } from "@openbookings/db";
import { RATES_TAX_INCLUSIVE_DOC_ID } from "@openbookings/authz/rates-doc";

/** One row of the `payment_methods` catalogue, as the listing page renders it. */
interface PaymentMethodArtwork {
  code: string;
  label: string;
  /** NULL for methods with no logo (cash) — those render as their label. */
  artwork_url: string | null;
  /** Tooltip shown beside the label, e.g. cash being in-person only. */
  note: string | null;
}

/** The operator's registered address, as Billing holds it. */
export interface RegisteredAddress {
  line_1: string;
  line_2: string | null;
  postal_code: string | null;
  city: string | null;
  country: string | null;
}

/**
 * Everything the public listing page renders about a property.
 *
 * Fields sourced from `property_content` are NULL until the host fills that
 * section in from the dashboard editor, so every one of them is nullable and
 * every consumer must handle the empty case rather than render a blank shell.
 */
export interface HotelPageData {
  id: string;
  name: string;
  subtitle: string | null;
  hero_image_url: string | null;
  logo_image_url: string | null;
  gallery_images: { url: string; alt_text: string | null }[];
  lat: number;
  lon: number;

  // Address, from `properties` — the page hardcoded an Italian address before.
  address_line_1: string;
  address_line_2: string | null;
  postal_code: string | null;
  city: string;
  country: string;

  // Arrival window, from `properties`.
  check_in_time: string;
  check_in_until: string | null;
  check_out_time: string;
  /**
   * IANA zone the property's dates are in. Optional: pages cached before it
   * was added do not have it.
   */
  timezone?: string;

  // Everything below is `property_content`, and is NULL until the host fills it in.
  overview_headline: string | null;
  overview_description: string | null;
  location_about: string | null;
  cta_headline: string | null;
  cta_body: string | null;
  fine_print: string[] | null;
  reception_24h: boolean | null;
  /** Base tier for the property's refundable rates (0027). */
  cancellation_tier: PropertyCancellationTier;
  prepayment_required: boolean | null;
  children_welcome: boolean | null;
  min_check_in_age: number | null;
  pets_allowed: boolean | null;
  /**
   * Resolved from the `payment_methods` catalogue, not the raw codes the host
   * selected: the listing page needs the artwork and display name, and those
   * are a row edit rather than a deploy. Already ordered for display.
   */
  payment_methods: PaymentMethodArtwork[];
  /**
   * The company that operates the hotel, from the organisation's billing
   * profile (Billing in the dashboard), the one place hosts enter it. A
   * property whose organisation has no profile falls back to what the old
   * Legal section saved in `property_content`, then to the property name.
   */
  legal_company_name: string | null;
  /** Per hotel, from `property_content`. */
  contact_email: string | null;
  /** Per hotel, from `property_content`. */
  contact_phone: string | null;
  /** Billing's registration number, else the old `property_content` copy. */
  company_registration: string | null;
  /** Billing's VAT number, else the old `property_content` copy. */
  vat_number: string | null;
  /**
   * The register court that keeps the registration number (Germany:
   * "Amtsgericht München"), from `org_profile`. Optional: pages cached
   * before it was added do not have it.
   */
  registration_court?: string | null;
  /**
   * The company's registered address, from Billing. NULL when Billing has no
   * address; the page then shows the hotel's own. Optional for the same
   * reason as registration_court.
   */
  registered_address?: RegisteredAddress | null;

  highlights: { label: string; icon: string; distance: string }[];

  /**
   * Whether the host's organisation has confirmed its rates include VAT. The
   * listing may only say "incl. VAT" when this is true.
   */
  rates_confirmed: boolean;
}

/**
 * The single definition of the listing hero query.
 *
 * It lives here, rather than beside either caller, because there used to be two
 * near-copies — one in the page, one in /api/query/pr — and they disagreed:
 * the route's gallery filter excluded only 'logo', so it returned the hero
 * image inside the gallery while the page did not. One definition is the only
 * durable fix for that class of bug.
 *
 * `property_content`, `billing_profiles` and `org_profile` are LEFT JOINed
 * and the highlights are a correlated aggregate, so this is still one round
 * trip.
 *
 * Demo hotels (`is_demo`) are found only when `testing` is on.
 */
export function buildHeroQuery(slug: string, testing: boolean) {
  return sql`
  SELECT
    p.id,
    p.name,
    p.subtitle,
    ST_Y(p.location::geometry) AS lat,
    ST_X(p.location::geometry) AS lon,
    p.address_line_1, p.address_line_2, p.postal_code, p.city, p.country,
    EXISTS (
      SELECT 1 FROM org_consent oc
      WHERE oc.organization_id = p.organization_id AND oc.doc_id = ${RATES_TAX_INCLUSIVE_DOC_ID}
    ) AS rates_confirmed,
    to_char(p.check_in_time,  'HH24:MI') AS check_in_time,
    to_char(p.check_in_until, 'HH24:MI') AS check_in_until,
    to_char(p.check_out_time, 'HH24:MI') AS check_out_time,
    p.timezone,
    p.cancellation_tier,
    c.overview_headline, c.overview_description, c.location_about,
    c.cta_headline, c.cta_body, c.fine_print,
    c.reception_24h, c.prepayment_required,
    c.children_welcome, c.min_check_in_age, c.pets_allowed,
    -- The operator's legal details live in Billing, once per organisation.
    -- Each falls back to the old per-hotel copy so nothing goes blank.
    COALESCE(NULLIF(btrim(bp.legal_name), ''), NULLIF(btrim(c.legal_company_name), ''), p.name) AS legal_company_name,
    COALESCE(NULLIF(btrim(bp.vat_id), ''), NULLIF(btrim(c.vat_number), '')) AS vat_number,
    COALESCE(NULLIF(btrim(bp.kvk_number), ''), NULLIF(btrim(c.company_registration), '')) AS company_registration,
    NULLIF(btrim(op.registration_court), '') AS registration_court,
    CASE WHEN NULLIF(btrim(bp.address_line1), '') IS NOT NULL THEN json_build_object(
      'line_1', btrim(bp.address_line1),
      'line_2', NULLIF(btrim(bp.address_line2), ''),
      'postal_code', NULLIF(btrim(bp.postal_code), ''),
      'city', NULLIF(btrim(bp.city), ''),
      'country', NULLIF(btrim(bp.country_code), '')
    ) END AS registered_address,
    c.contact_email, c.contact_phone,
    (
      SELECT COALESCE(json_agg(json_build_object(
        'label', h.label, 'icon', h.icon, 'distance', h.distance
      ) ORDER BY h.sort_order), '[]'::json)
      FROM property_highlights h WHERE h.property_id = p.id
    ) AS highlights,
    -- The host stores codes; the page needs artwork and names. Resolving here
    -- keeps that a catalogue row rather than a map in the component. A code
    -- with no active catalogue row simply drops out, and a property with no
    -- content row at all yields '[]' (= ANY(NULL) matches nothing).
    (
      SELECT COALESCE(json_agg(json_build_object(
        'code', pm.code, 'label', pm.label,
        'artwork_url', pm.artwork_url, 'note', pm.note
      ) ORDER BY pm.sort_order, pm.label), '[]'::json)
      FROM payment_methods pm
      WHERE pm.is_active AND pm.code = ANY(c.payment_methods)
    ) AS payment_methods,
    (
      SELECT pi.url
      FROM property_images pi
      WHERE pi.property_id = p.id
      ORDER BY (CASE WHEN pi."group" = 'hero-image' THEN 0 ELSE 1 END) ASC, pi.sort_order ASC, pi.created_at ASC
      LIMIT 1
    ) AS hero_image_url,
    (
      SELECT pi.url
      FROM property_images pi
      WHERE pi.property_id = p.id AND pi."group" = 'logo'
      LIMIT 1
    ) AS logo_image_url,
    (
      SELECT COALESCE(json_agg(json_build_object('url', pi.url, 'alt_text', pi.alt_text) ORDER BY pi.sort_order ASC, pi.created_at ASC), '[]'::json)
      FROM (
        SELECT pi2.url, pi2.alt_text, pi2.sort_order, pi2.created_at
        FROM property_images pi2
        WHERE pi2.property_id = p.id AND pi2."group" = 'gallery'
        ORDER BY pi2.sort_order ASC, pi2.created_at ASC
        LIMIT 20
      ) pi
    ) AS gallery_images
  FROM properties p
  LEFT JOIN property_content c ON c.property_id = p.id
  LEFT JOIN billing_profiles bp ON bp.organization_id = p.organization_id
  LEFT JOIN org_profile op ON op.organization_id = p.organization_id
  WHERE p.slug = ${slug} AND p.is_active
    AND (NOT p.is_demo OR ${testing})
  LIMIT 1
`;
}
