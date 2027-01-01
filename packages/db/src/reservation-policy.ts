import { reservationPolicy, type NightPrice, type PropertyCancellationTier, type TouristTaxRule } from "@openbookings/pricing";
import { recordBookingEvent } from "./booking-events";

/** A pg Client, PoolClient or Pool: anything that runs a parameterised query. */
export type Queryable = {
  query: (text: string, values?: unknown[]) => Promise<{ rows: unknown[] }>;
};

/**
 * Scale the nights' tax to `totalCents`, keeping their proportions. Each night
 * is rounded down to the cent and the leftover goes on the first night (always
 * stayed, as in `touristTaxByNight`), so no night goes negative and the nights
 * add up to `totalCents` exactly. No tax on any night: all of it on the first.
 *
 * A night's `unstayedTaxCents` (the part the town charges even when the night
 * isn't stayed) scales with it, rounded down, and never exceeds the night's tax.
 */
function fitTouristTax<N extends { touristTaxCents: number; unstayedTaxCents?: number }>(
  nights: N[],
  totalCents: number,
): N[] {
  if (nights.length === 0) return nights;
  const cents = nights.map((n) => n.touristTaxCents);
  const ruledCents = cents.reduce((sum, c) => sum + c, 0);
  const fitted = ruledCents === 0 ? cents.map(() => 0) : cents.map((c) => Math.floor((c * totalCents) / ruledCents));
  fitted[0] += totalCents - fitted.reduce((sum, c) => sum + c, 0);
  return nights.map((n, i) => {
    if (!n.unstayedTaxCents) return { ...n, touristTaxCents: fitted[i] };
    const unstayed =
      n.touristTaxCents > 0
        ? Math.min(fitted[i], Math.floor((n.unstayedTaxCents * fitted[i]) / n.touristTaxCents))
        : 0;
    return { ...n, touristTaxCents: fitted[i], unstayedTaxCents: unstayed };
  });
}

type ReservationRow = {
  reservation_id: string;
  check_in_date: string;
  /** bigint, so pg hands it over as text. */
  price_per_night_cents: string;
  total_nights: number;
  adults: number;
  children: number;
  infants: number;
  is_refundable: boolean;
  cancellation_tier: PropertyCancellationTier;
  timezone: string;
  check_in_time: string | null;
  tourist_tax_rules: TouristTaxRule[];
};

const DAY = 86_400_000;

/**
 * Confirm a paid booking and fix the cancellation policy each room was booked
 * under (Annex B B.1.3: a later tier change never touches an existing booking).
 *
 * `convertIntentToBooking` calls this when a payment succeeds; so does the
 * seed. `nightPrices` is the price per night the guest was
 * charged, in cents, per reservation id; a reservation without an entry is
 * valued at its flat `price_per_night_cents`.
 *
 * `touristTaxCents` is the tax the guest was charged, per reservation id. Without
 * it the tax comes from the property's rules as they are now; with it the
 * reservation keeps the charged amount (the rules may have changed since the
 * guest paid), split over the nights as the rules would split it. Refunds read
 * that split, so they never return more or less tax than was paid.
 *
 * `policy` is the cancellation terms the guest was shown, per reservation id:
 * the property's tier and the rate's refundability when the rooms were held.
 * Those are what the guest agreed to, so they win over the live values, which
 * the host may have changed while the guest was paying. A field missing from
 * it (intents made before the tier was kept) falls back to the live value.
 *
 * `policyVersion` is the version of the rules the guest was shown. Left out:
 * the current one. Throws on one this release doesn't have.
 *
 * `perBookingChargesOn` is the reservation that carries the tourist tax owed
 * once per booking (the booking's first room, as checkout charged it). Every
 * other room leaves it out, so it is stored, and refunded, once. Left out: the
 * first reservation by id.
 *
 * Idempotent: a reservation that already has a snapshot is left alone, and
 * `confirmed_at` is only set once.
 */
export async function confirmBookingPolicy(
  db: Queryable,
  input: {
    bookingId: string;
    confirmedAt: Date;
    nightPrices?: Record<string, NightPrice[]>;
    touristTaxCents?: Record<string, number>;
    policy?: Record<string, { tier?: PropertyCancellationTier; isRefundable?: boolean }>;
    policyVersion?: string;
    perBookingChargesOn?: string;
  },
): Promise<void> {
  const { rows } = await db.query(
    `SELECT res.id AS reservation_id, b.check_in_date::text AS check_in_date,
            res.price_per_night_cents, res.total_nights, res.adults, res.children, res.infants,
            rp.is_refundable, p.cancellation_tier, p.timezone,
            to_char(p.check_in_time, 'HH24:MI') AS check_in_time,
            COALESCE((
              SELECT json_agg(json_build_object(
                'effectiveFrom', t.effective_from::text,
                'charges', t.charges,
                'childrenExempt', t.children_exempt,
                'infantsTaxed', t.infants_taxed,
                'taxesUnstayedNights', t.taxes_unstayed_nights,
                'maxNights', t.max_nights
              ) ORDER BY t.effective_from)
              FROM tourist_tax_rules t WHERE t.property_id = p.id
            ), '[]'::json) AS tourist_tax_rules
     FROM bookings b
     JOIN properties p     ON p.id = b.hotel_id
     JOIN reservations res ON res.booking_id = b.id
     JOIN rate_plans rp    ON rp.id = res.rate_plan_id
     WHERE b.id = $1 AND res.check_in_at IS NULL
     ORDER BY res.id`,
    [input.bookingId],
  );

  const carrier = input.perBookingChargesOn ?? (rows as ReservationRow[])[0]?.reservation_id;
  for (const row of rows as ReservationRow[]) {
    const start = Date.parse(`${row.check_in_date}T00:00:00Z`);
    const nightPrices =
      input.nightPrices?.[row.reservation_id] ??
      Array.from({ length: row.total_nights }, (_, i) => ({
        date: new Date(start + i * DAY).toISOString().slice(0, 10),
        priceCents: Number(row.price_per_night_cents),
      }));

    const shown = input.policy?.[row.reservation_id];
    const { snapshot, nights: ruled } = reservationPolicy({
      propertyTier: shown?.tier ?? row.cancellation_tier,
      isRefundable: shown?.isRefundable ?? row.is_refundable,
      timeZone: row.timezone,
      checkInTime: row.check_in_time,
      arrivalDate: row.check_in_date,
      confirmedAt: input.confirmedAt,
      policyVersion: input.policyVersion,
      nightPrices,
      touristTaxRules: row.tourist_tax_rules,
      adults: row.adults,
      children: row.children,
      infants: row.infants,
      perBookingCharges: row.reservation_id === carrier,
    });
    const charged = input.touristTaxCents?.[row.reservation_id];
    const nights = charged === undefined ? ruled : fitTouristTax(ruled, charged);
    const touristTaxCents = nights.reduce((sum, n) => sum + n.touristTaxCents, 0);

    await db.query(
      `UPDATE reservations
       SET cancellation_tier = $1::reservation_cancellation_tier, check_in_at = $2,
           full_refund_until = $3, nights = $4::jsonb, policy_version = $5, tourist_tax_cents = $6
       WHERE id = $7`,
      [
        snapshot.tier,
        snapshot.checkInAt,
        snapshot.fullRefundUntil,
        JSON.stringify(nights),
        snapshot.policyVersion,
        touristTaxCents,
        row.reservation_id,
      ],
    );
  }

  const { rows: confirmed } = await db.query(
    `UPDATE bookings
     SET status = 'confirmed', confirmed_at = COALESCE(confirmed_at, $2), updated_at = NOW()
     WHERE id = $1 AND status = 'pending'
     RETURNING id`,
    [input.bookingId, input.confirmedAt],
  );
  if (confirmed.length > 0) {
    await recordBookingEvent(db, { bookingId: input.bookingId, kind: "confirmed", actor: { kind: "system", id: null } });
  }
}
