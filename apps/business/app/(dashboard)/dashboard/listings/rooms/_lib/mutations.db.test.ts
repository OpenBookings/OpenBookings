/**
 * The Rooms editor's writes and reads against a real Postgres.
 *
 * mutations.test.ts proves every mutation asks authz first. This proves the
 * SQL behind the rules: the units floor computed from future nights, the
 * archive guards, the activation rules, org-membership access through the
 * real PROPERTY_EDIT_ACCESS_SQL, and the loaders. None of that is in
 * TypeScript, so a fake database could only echo it back.
 *
 * Same harness as the R&A suites: a throwaway Neon branch in CI, every test
 * inside a transaction that is rolled back, skipped locally without
 * DATABASE_URL. Fixture dates sit in 2031 so "future" never depends on today.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { Client } from "pg";
import type { SessionLike } from "@openbookings/authz";
import { connectApp } from "@openbookings/db/apps";
import { applyPendingMigrations } from "../../_lib/pending-migrations";
import * as m from "./mutations";
import { loadRoomEditor, loadRoomsIndex } from "./query";

const connectionString = process.env.DATABASE_URL;

if (!connectionString && process.env.CI) {
  throw new Error(
    "DATABASE_URL is not set but CI is. The Verify job must provide a database for this suite.",
  );
}

const describeWithDb = connectionString ? describe : describe.skip;

const session = (id: string): SessionLike => ({ user: { id, account_type: "business" } });

function form(fields: Record<string, string | string[]>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    for (const value of Array.isArray(v) ? v : [v]) fd.append(k, value);
  }
  return fd;
}

describeWithDb("Rooms editor against Postgres", () => {
  let db: Client;
  let deps: m.MutationDeps;

  let owner: string;
  let stranger: string;
  let orgAdmin: string;
  let ownerMemberId: string;
  let guest: string;
  let propertyId: string;
  let roomId: string;
  /** Priced (bar > 0) and active. */
  let pricedRate: string;
  /** Unpriced (bar = 0) and inactive, as the Rooms editor creates them. */
  let unpricedRate: string;

  const one = async <T,>(sql: string, values: unknown[] = []) =>
    ((await db.query(sql, values)).rows[0] ?? null) as T | null;
  const many = async <T,>(sql: string, values: unknown[] = []) =>
    (await db.query(sql, values)).rows as T[];

  /** getPropertyScopedDb's shape, bound to this transaction and the test property. */
  const propertyDb = (s: SessionLike) => ({
    query: <T,>(sql: string, values: unknown[] = []) => many<T>(sql, [s.user.id, propertyId, ...values]),
    queryOne: <T,>(sql: string, values: unknown[] = []) => one<T>(sql, [s.user.id, propertyId, ...values]),
  });

  beforeAll(async () => {
    db = new Client({ connectionString });
    await db.connect();
    deps = {
      query: many,
      queryOne: one,
      // Nested inside the test's own transaction, so a savepoint stands in.
      transaction: async (fn) => {
        await db.query("SAVEPOINT mutation");
        try {
          const result = await fn({ query: many, queryOne: one });
          await db.query("RELEASE SAVEPOINT mutation");
          return result;
        } catch (error) {
          await db.query("ROLLBACK TO SAVEPOINT mutation");
          throw error;
        }
      },
      purge: async () => {},
      loadRoom: (s, id) => loadRoomEditor(s, propertyId, id, propertyDb(s)),
      // Read at call time: each test makes its own property, current in this "tab".
      pin: async () => ({ currentPropertyId: propertyId }),
    };
  });

  afterAll(async () => {
    await db.end();
  });

  async function createUser(accountType: "private" | "business"): Promise<string> {
    const id = `test-${accountType}-${crypto.randomUUID()}`;
    await db.query(
      `INSERT INTO "user" (id, name, email, "emailVerified", account_type)
       VALUES ($1, $2, $3, true, $4::account_type)`,
      [id, `Test ${accountType}`, `${id}@example.test`, accountType],
    );
    return id;
  }

  beforeEach(async () => {
    await db.query("BEGIN");
    await applyPendingMigrations(db);

    owner = await createUser("business");
    stranger = await createUser("business");
    orgAdmin = await createUser("business");
    guest = await createUser("private");

    const orgId = `test-org-${crypto.randomUUID()}`;
    await db.query(
      `INSERT INTO organization (id, name, slug, "createdAt") VALUES ($1, 'Test Org', $1, NOW())`,
      [orgId],
    );
    await db.query(
      `INSERT INTO member (id, "organizationId", "userId", role, "createdAt")
       VALUES ($1, $2, $3, 'admin', NOW())`,
      [`test-member-${crypto.randomUUID()}`, orgId, orgAdmin],
    );
    // The founder is an owner member of the organisation, as every real founder
    // is. owner_user_id alone no longer grants access once a property has an
    // organisation, so without this row the property would belong to nobody.
    ownerMemberId = `test-member-${crypto.randomUUID()}`;
    await db.query(
      `INSERT INTO member (id, "organizationId", "userId", role, "createdAt")
       VALUES ($1, $2, $3, 'owner', NOW())`,
      [ownerMemberId, orgId, owner],
    );

    propertyId = (await one<{ id: string }>(
      `INSERT INTO properties
         (name, slug, address_line_1, city, country, timezone, location,
          check_in_time, check_out_time, owner_user_id, organization_id, is_active)
       VALUES ('Test Property', $1, '1 Test Street', 'Amsterdam', 'NL', 'Europe/Amsterdam',
               ST_SetSRID(ST_MakePoint(4.9041, 52.3676), 4326),
               '15:00', '11:00', $2, $3, true)
       RETURNING id`,
      [`test-property-${crypto.randomUUID()}`, owner, orgId],
    ))!.id;

    roomId = (await one<{ id: string }>(
      `INSERT INTO rooms
         (property_id, name, base_occupancy, max_adults, total_units, is_active, amenity_keys)
       VALUES ($1, 'Deluxe King', 2, 2, 3, false, '{}')
       RETURNING id`,
      [propertyId],
    ))!.id;

    pricedRate = (await one<{ id: string }>(
      `INSERT INTO rate_plans (room_id, name, bar_cents, is_refundable, is_active, currency, extras)
       VALUES ($1, 'Standard', 12000, true, true, 'EUR', '{parking}')
       RETURNING id`,
      [roomId],
    ))!.id;

    unpricedRate = (await one<{ id: string }>(
      `INSERT INTO rate_plans (room_id, name, bar_cents, is_refundable, is_active)
       VALUES ($1, 'New', 0, false, false)
       RETURNING id`,
      [roomId],
    ))!.id;
  });

  afterEach(async () => {
    await db.query("ROLLBACK");
  });

  async function book(
    status: "pending" | "confirmed" | "cancelled",
    checkIn: string,
    checkOut: string,
    units = 1,
    ratePlanId = pricedRate,
  ) {
    const booking = await one<{ id: string }>(
      `INSERT INTO bookings (hotel_id, user_id, check_in_date, check_out_date, status, rooms_total_cents, total_cents)
       VALUES ($1, $2, $3, $4, $5::booking_status, 10000, 10000)
       RETURNING id`,
      [propertyId, guest, checkIn, checkOut, status],
    );
    for (let i = 0; i < units; i += 1) {
      await db.query(
        `INSERT INTO reservations
           (booking_id, room_id, rate_plan_id, total_nights, price_per_night_cents, total_cents)
         VALUES ($1, $2, $3, 1, 10000, 10000)`,
        [booking!.id, roomId, ratePlanId],
      );
    }
    return booking!.id;
  }

  const spaceForm = (units: string) =>
    form({ roomId, sizeM2: "35", maxAdults: "2", maxChildren: "1", baseOccupancy: "2", units, bed_king: "1", bed_sofa_bed: "1" });

  // ── Access ──────────────────────────────────────────────────────────

  test("an org admin who is not the legacy owner can edit", async () => {
    const state = await m.saveRoomIdentity(
      session(orgAdmin),
      form({ roomId, name: "Garden Suite", description: "x".repeat(50) }),
      deps,
    );
    expect(state.success).toBe(true);
    expect((await one<{ name: string }>(`SELECT name FROM rooms WHERE id = $1`, [roomId]))!.name).toBe(
      "Garden Suite",
    );
  });

  test("a host from outside the organisation cannot, and nothing changes", async () => {
    await expect(
      m.saveRoomIdentity(session(stranger), form({ roomId, name: "Mine now", description: "x".repeat(50) }), deps),
    ).rejects.toBeInstanceOf(m.NotFoundError);
    expect((await m.setRateActive(session(stranger), pricedRate, false, deps)).ok).toBe(false);
    expect((await one<{ name: string }>(`SELECT name FROM rooms WHERE id = $1`, [roomId]))!.name).toBe(
      "Deluxe King",
    );
  });

  test("an org admin who is not the legacy owner sees the property in the dashboard loaders", async () => {
    // These used to filter on owner_user_id, so only the founder saw anything.
    expect((await loadRoomsIndex(session(orgAdmin), propertyId, propertyDb(session(orgAdmin))))?.property.id).toBe(propertyId);
    expect((await loadRoomEditor(session(orgAdmin), propertyId, roomId, propertyDb(session(orgAdmin))))?.room.id).toBe(roomId);
  });

  test("a founder removed from the organisation keeps nothing, though owner_user_id still names them", async () => {
    await db.query(`DELETE FROM member WHERE id = $1`, [ownerMemberId]);
    expect((await one<{ owner_user_id: string }>(`SELECT owner_user_id FROM properties WHERE id = $1`, [propertyId]))!.owner_user_id).toBe(owner);

    await expect(
      m.saveRoomIdentity(session(owner), form({ roomId, name: "Still mine", description: "x".repeat(50) }), deps),
    ).rejects.toBeInstanceOf(m.NotFoundError);
    expect((await m.setRateActive(session(owner), pricedRate, false, deps)).ok).toBe(false);
    expect(await loadRoomEditor(session(owner), propertyId, roomId, propertyDb(session(owner)))).toBeNull();
    expect(await loadRoomsIndex(session(owner), propertyId, propertyDb(session(owner)))).toBeNull();
    expect((await one<{ name: string }>(`SELECT name FROM rooms WHERE id = $1`, [roomId]))!.name).toBe("Deluxe King");
  });

  test("the loaders return nothing for another host's room", async () => {
    expect(await loadRoomEditor(session(stranger), propertyId, roomId, propertyDb(session(stranger)))).toBeNull();
    expect(await loadRoomsIndex(session(stranger), propertyId, propertyDb(session(stranger)))).toBeNull();
  });

  // ── Space and the units floor ───────────────────────────────────────

  test("writes the bed counts and the label guests read", async () => {
    expect((await m.saveRoomSpace(session(owner), spaceForm("3"), deps)).success).toBe(true);
    const row = await one<{ bed_config: object; bed_type: string; size_sqm: string; total_units: number }>(
      `SELECT bed_config, bed_type, size_sqm, total_units FROM rooms WHERE id = $1`,
      [roomId],
    );
    expect(row!.bed_config).toEqual({ king: 1, sofa_bed: 1 });
    expect(row!.bed_type).toBe("1 King · 1 Sofa bed");
    expect(Number(row!.size_sqm)).toBe(35);
  });

  test("an extra adult fee of \"17.5\" stores 1750 cents, and the editor shows it back as typed", async () => {
    const state = await m.saveRoomSpace(
      session(owner),
      form({ roomId, sizeM2: "35", maxAdults: "3", maxChildren: "1", baseOccupancy: "2", units: "3", bed_king: "1", extraAdultFee: "17.5", extraChildFee: "8,25" }),
      deps,
    );
    expect(state.success).toBe(true);
    const row = await one<{ extra_adult_fee_cents: string; extra_child_fee_cents: string }>(
      `SELECT extra_adult_fee_cents, extra_child_fee_cents FROM rooms WHERE id = $1`,
      [roomId],
    );
    expect(row).toEqual({ extra_adult_fee_cents: "1750", extra_child_fee_cents: "825" });
    const editor = await loadRoomEditor(session(owner), propertyId, roomId, propertyDb(session(owner)));
    expect(editor?.room).toMatchObject({ extraAdultFeeCents: 1750, extraChildFeeCents: 825 });
  });

  test("a fee with three decimals is refused under its field, and nothing is written", async () => {
    const state = await m.saveRoomSpace(
      session(owner),
      form({ roomId, sizeM2: "35", maxAdults: "3", maxChildren: "0", baseOccupancy: "2", units: "3", bed_king: "1", extraAdultFee: "17.555" }),
      deps,
    );
    expect(state.success).toBe(false);
    expect(state.errors?.extraAdultFee?.[0]).toBe("Use at most two decimals, without a thousands separator");
  });

  test("on a property a connected app manages, the stored extra fees stay while the rest of the form saves", async () => {
    const feeForm = (extraAdultFee: string, units: string) =>
      form({ roomId, sizeM2: "40", maxAdults: "3", maxChildren: "1", baseOccupancy: "2", units, bed_king: "1", extraAdultFee, extraChildFee: "8,25" });
    expect((await m.saveRoomSpace(session(owner), feeForm("17.5", "3"), deps)).success).toBe(true);

    await connectApp(db, { propertyId, appKey: "siteminder", userId: owner, sendUpcoming: true, now: new Date("2031-03-01T12:00:00Z") });

    // The form posts different fees (or none at all, as a read-only field would); they are ignored.
    expect((await m.saveRoomSpace(session(owner), feeForm("99", "4"), deps)).success).toBe(true);
    expect(
      (await m.saveRoomSpace(session(owner), form({ roomId, sizeM2: "41", maxAdults: "3", maxChildren: "1", baseOccupancy: "2", units: "4", bed_king: "1" }), deps)).success,
    ).toBe(true);
    const row = await one<{ extra_adult_fee_cents: string; extra_child_fee_cents: string; total_units: number; size_sqm: string }>(
      `SELECT extra_adult_fee_cents, extra_child_fee_cents, total_units, size_sqm FROM rooms WHERE id = $1`,
      [roomId],
    );
    expect(row).toMatchObject({ extra_adult_fee_cents: "1750", extra_child_fee_cents: "825", total_units: 4 });
    expect(Number(row!.size_sqm)).toBe(41);
  });

  test("units cannot drop below the busiest future night, which the error names", async () => {
    await book("confirmed", "2031-03-10", "2031-03-12", 1);
    await book("pending", "2031-03-11", "2031-03-12", 1);
    await book("cancelled", "2031-03-11", "2031-03-12", 5);

    const refused = await m.saveRoomSpace(session(owner), spaceForm("1"), deps);
    expect(refused.success).toBe(false);
    expect(refused.errors?.units?.[0]).toBe(
      "2 units are already booked on 11 March 2031. Set at least 2.",
    );
    expect((await one<{ total_units: number }>(`SELECT total_units FROM rooms WHERE id = $1`, [roomId]))!.total_units).toBe(3);

    expect((await m.saveRoomSpace(session(owner), spaceForm("2"), deps)).success).toBe(true);
  });

  test("past bookings do not hold units", async () => {
    await book("confirmed", "2020-03-10", "2020-03-12", 3);
    expect((await m.saveRoomSpace(session(owner), spaceForm("1"), deps)).success).toBe(true);
  });

  // ── Archive guards ──────────────────────────────────────────────────

  test("a room with an upcoming booking cannot be archived", async () => {
    const bookingId = await book("confirmed", "2031-05-01", "2031-05-03");
    const refused = await m.archiveRoom(session(owner), roomId, deps);
    expect(refused).toMatchObject({ ok: false, code: "future_bookings" });

    await db.query(`UPDATE bookings SET status = 'cancelled' WHERE id = $1`, [bookingId]);
    expect((await m.archiveRoom(session(owner), roomId, deps)).ok).toBe(true);

    const row = await one<{ archived_at: string | null; is_active: boolean }>(
      `SELECT archived_at, is_active FROM rooms WHERE id = $1`,
      [roomId],
    );
    expect(row!.archived_at).not.toBeNull();
    expect(row!.is_active).toBe(false);
    // Archived rooms leave the editor and the index.
    expect(await loadRoomEditor(session(owner), propertyId, roomId, propertyDb(session(owner)))).toBeNull();
    expect((await loadRoomsIndex(session(owner), propertyId, propertyDb(session(owner))))!.rooms).toHaveLength(0);
  });

  test("a rate with an upcoming booking cannot be archived", async () => {
    await book("pending", "2031-05-01", "2031-05-03", 1, pricedRate);
    expect(await m.archiveRate(session(owner), pricedRate, deps)).toMatchObject({
      ok: false,
      code: "future_bookings",
    });
    expect((await m.archiveRate(session(owner), unpricedRate, deps)).ok).toBe(true);
  });

  // ── Rate status ─────────────────────────────────────────────────────

  test("an unpriced rate cannot be switched on; a priced one can", async () => {
    const refused = await m.setRateActive(session(owner), unpricedRate, true, deps);
    expect(refused.ok).toBe(false);

    await db.query(`UPDATE rate_plans SET bar_cents = 9000 WHERE id = $1`, [unpricedRate]);
    expect((await m.setRateActive(session(owner), unpricedRate, true, deps)).ok).toBe(true);
  });

  test("a published room keeps its last active rate", async () => {
    await db.query(`UPDATE rooms SET is_active = true WHERE id = $1`, [roomId]);

    expect(await m.setRateActive(session(owner), pricedRate, false, deps)).toMatchObject({
      ok: false,
      code: "last_active_rate",
    });
    expect(await m.archiveRate(session(owner), pricedRate, deps)).toMatchObject({
      ok: false,
      code: "last_active_rate",
    });

    // A draft room has no such floor.
    await db.query(`UPDATE rooms SET is_active = false WHERE id = $1`, [roomId]);
    expect((await m.setRateActive(session(owner), pricedRate, false, deps)).ok).toBe(true);
  });

  // ── Rate create, edit, duplicate ────────────────────────────────────

  test("a new rate is unpriced, inactive and last, with the refund type chosen", async () => {
    const state = await m.saveRate(
      session(owner),
      form({
        roomId,
        ratePlanId: "",
        name: "Half Board",
        breakfast: "on",
        dinner: "on",
        extras: ["spa_access"],
        minAdvanceDays: "3",
        maxAdvanceDays: "180",
        refundable: "true",
      }),
      deps,
    );
    expect(state.success).toBe(true);

    const row = await one<Record<string, unknown>>(
      `SELECT * FROM rate_plans WHERE room_id = $1 AND name = 'Half Board'`,
      [roomId],
    );
    expect(row).toMatchObject({
      bar_cents: "0",
      is_refundable: true,
      is_active: false,
      currency: "EUR",
      includes_breakfast: true,
      includes_lunch: false,
      includes_dinner: true,
      extras: ["spa_access"],
      min_advance_booking: 3,
      max_advance_booking: 180,
      sort_order: 1,
    });
  });

  test("editing a rate never touches its price", async () => {
    const state = await m.saveRate(
      session(owner),
      form({ roomId, ratePlanId: pricedRate, name: "Standard", active: "on", refundable: "true" }),
      deps,
    );
    expect(state.success).toBe(true);
    const row = await one<{ bar_cents: string; is_refundable: boolean }>(
      `SELECT bar_cents, is_refundable FROM rate_plans WHERE id = $1`,
      [pricedRate],
    );
    expect(row).toEqual({ bar_cents: "12000", is_refundable: true });
  });

  // ── Non-refundable rates (Annex B B.4) ──────────────────────────────

  async function nonRefundableRate(barCents: number, active: boolean) {
    return (await one<{ id: string }>(
      `INSERT INTO rate_plans (room_id, name, bar_cents, is_refundable, is_active)
       VALUES ($1, 'Saver', $2, false, $3)
       RETURNING id`,
      [roomId, barCents, active],
    ))!.id;
  }

  test("a non-refundable rate can go on sale as the room's only rate", async () => {
    await db.query(`UPDATE rate_plans SET is_active = false WHERE id = $1`, [pricedRate]);
    const nr = await nonRefundableRate(9000, false);
    expect((await m.setRateActive(session(owner), nr, true, deps)).ok).toBe(true);
  });

  test("below the refundable rate goes on sale, even short of 10%; the same price is asked about first", async () => {
    const fivePercent = await nonRefundableRate(11400, false);
    expect((await m.setRateActive(session(owner), fivePercent, true, deps)).ok).toBe(true);

    const same = await nonRefundableRate(12000, false);
    expect(await m.setRateActive(session(owner), same, true, deps)).toMatchObject({
      ok: false,
      code: "non_refundable",
      warnings: [{ rateId: same, comparableId: pricedRate, comparableCents: 12000, moreCents: 0, recommendedMaxCents: 10800 }],
    });
    const before = await one<{ is_active: boolean }>(`SELECT is_active FROM rate_plans WHERE id = $1`, [same]);
    expect(before?.is_active).toBe(false);

    // "Save anyway": nothing is refused.
    expect((await m.setRateActive(session(owner), same, true, deps, { confirmed: true })).ok).toBe(true);
    const after = await one<{ is_active: boolean }>(`SELECT is_active FROM rate_plans WHERE id = $1`, [same]);
    expect(after?.is_active).toBe(true);
  });

  test("switching a rate to non-refundable in the Sheet asks when a cheaper refundable rate has the same meals", async () => {
    await db.query(
      `INSERT INTO rate_plans (room_id, name, bar_cents, is_refundable, is_active) VALUES ($1, 'Flexible', 11000, true, true)`,
      [roomId],
    );
    const fields = { roomId, ratePlanId: pricedRate, name: "Standard", active: "on", refundable: "false" };
    const state = await m.saveRate(session(owner), form(fields), deps);
    expect(state.success).toBe(false);
    expect(state.errors).toBeNull();
    expect(state.nonRefundable).toMatchObject([{ rateId: pricedRate, comparableName: "Flexible", moreCents: 1000 }]);
    const unchanged = await one<{ is_refundable: boolean }>(`SELECT is_refundable FROM rate_plans WHERE id = $1`, [pricedRate]);
    expect(unchanged?.is_refundable).toBe(true);

    const confirmed = await m.saveRate(session(owner), form({ ...fields, confirmNonRefundable: "true" }), deps);
    expect(confirmed.success).toBe(true);
    const saved = await one<{ is_refundable: boolean }>(`SELECT is_refundable FROM rate_plans WHERE id = $1`, [pricedRate]);
    expect(saved?.is_refundable).toBe(false);
  });

  test("a refundable rate without the non-refundable rate's breakfast isn't compared", async () => {
    await db.query(
      `INSERT INTO rate_plans (room_id, name, bar_cents, is_refundable, is_active) VALUES ($1, 'Flexible', 11000, true, true)`,
      [roomId],
    );
    const state = await m.saveRate(
      session(owner),
      form({ roomId, ratePlanId: pricedRate, name: "Standard", active: "on", refundable: "false", breakfast: "on" }),
      deps,
    );
    expect(state.success).toBe(true);
  });

  test("the refundable rate beside a non-refundable one can be archived or switched off", async () => {
    await nonRefundableRate(10000, true);
    expect((await m.setRateActive(session(owner), pricedRate, false, deps)).ok).toBe(true);
    expect((await m.archiveRate(session(owner), pricedRate, deps)).ok).toBe(true);
  });

  test("a refundable rate that would undercut a selling non-refundable one is asked about", async () => {
    await db.query(`UPDATE rate_plans SET is_active = false WHERE id = $1`, [pricedRate]);
    const nr = await nonRefundableRate(12500, true);
    expect(await m.setRateActive(session(owner), pricedRate, true, deps)).toMatchObject({
      ok: false,
      code: "non_refundable",
      warnings: [{ rateId: nr, comparableId: pricedRate }],
    });
    expect((await m.setRateActive(session(owner), pricedRate, true, deps, { confirmed: true })).ok).toBe(true);
  });

  test("duplicate copies the terms and base rate, inactive, with (copy)", async () => {
    const result = await m.duplicateRate(session(owner), pricedRate, deps);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const copy = await one<Record<string, unknown>>(`SELECT * FROM rate_plans WHERE id = $1`, [
      result.ratePlanId,
    ]);
    expect(copy).toMatchObject({
      name: "Standard (copy)",
      bar_cents: "12000",
      is_active: false,
      extras: ["parking"],
      room_id: roomId,
    });
  });

  // ── Featured rate (0074) ────────────────────────────────────────────

  const featuredOf = async (id = roomId) =>
    (await one<{ id: string | null }>(`SELECT featured_rate_plan_id AS id FROM rooms WHERE id = $1`, [id]))!.id;

  test("one featured rate per room: starring another moves it, null clears it", async () => {
    expect((await m.setFeaturedRate(session(owner), roomId, pricedRate, deps)).ok).toBe(true);
    expect(await featuredOf()).toBe(pricedRate);
    // A switched-off rate may take the star; the hotel page shows it once it is on sale.
    expect((await m.setFeaturedRate(session(owner), roomId, unpricedRate, deps)).ok).toBe(true);
    expect(await featuredOf()).toBe(unpricedRate);
    expect((await m.setFeaturedRate(session(owner), roomId, null, deps)).ok).toBe(true);
    expect(await featuredOf()).toBeNull();
  });

  test("a rate of another room, or a stranger, can't take the star", async () => {
    const otherRoom = (await one<{ id: string }>(
      `INSERT INTO rooms (property_id, name, base_occupancy, max_adults) VALUES ($1, 'Twin', 2, 2) RETURNING id`,
      [propertyId],
    ))!.id;
    expect(await m.setFeaturedRate(session(owner), otherRoom, pricedRate, deps)).toEqual({
      ok: false,
      error: "Rate not found",
    });
    expect((await m.setFeaturedRate(session(stranger), roomId, pricedRate, deps)).ok).toBe(false);
    expect(await featuredOf(otherRoom)).toBeNull();
    expect(await featuredOf()).toBeNull();
  });

  test("archiving the featured rate clears the star; archiving another leaves it", async () => {
    await m.setFeaturedRate(session(owner), roomId, pricedRate, deps);
    expect((await m.archiveRate(session(owner), unpricedRate, deps)).ok).toBe(true);
    expect(await featuredOf()).toBe(pricedRate);
    expect((await m.archiveRate(session(owner), pricedRate, deps)).ok).toBe(true);
    expect(await featuredOf()).toBeNull();
  });

  test("a duplicate never inherits the star", async () => {
    await m.setFeaturedRate(session(owner), roomId, pricedRate, deps);
    const copy = await m.duplicateRate(session(owner), pricedRate, deps);
    expect(copy.ok).toBe(true);
    expect(await featuredOf()).toBe(pricedRate);
  });

  test("the Sheet features the rate it saves, and stops only if it still holds the star", async () => {
    const sheet = (ratePlanId: string, featured?: "on" | "off") =>
      form({
        ratePlanId,
        roomId,
        name: "Standard",
        minAdvanceDays: "0",
        maxAdvanceDays: "none",
        refundable: "true",
        active: "on",
        ...(featured ? { featured } : {}),
      });
    expect((await m.saveRate(session(owner), sheet(pricedRate, "on"), deps)).success).toBe(true);
    expect(await featuredOf()).toBe(pricedRate);
    // Saved without touching the switch: the star stays.
    expect((await m.saveRate(session(owner), sheet(pricedRate), deps)).success).toBe(true);
    expect(await featuredOf()).toBe(pricedRate);
    // "off" from a rate that no longer holds the star changes nothing.
    await m.setFeaturedRate(session(owner), roomId, unpricedRate, deps);
    expect((await m.saveRate(session(owner), sheet(pricedRate, "off"), deps)).success).toBe(true);
    expect(await featuredOf()).toBe(unpricedRate);
  });

  test("a new rate can be featured as it is added", async () => {
    const state = await m.saveRate(
      session(owner),
      form({ roomId, name: "Christmas Special", minAdvanceDays: "0", maxAdvanceDays: "none", refundable: "true", featured: "on" }),
      deps,
    );
    expect(state.success).toBe(true);
    const created = await one<{ id: string }>(`SELECT id FROM rate_plans WHERE room_id = $1 AND name = 'Christmas Special'`, [roomId]);
    expect(await featuredOf()).toBe(created!.id);
  });

  test("the editor reads the star, today where the hotel is, and each rate's open nights", async () => {
    await m.setFeaturedRate(session(owner), roomId, pricedRate, deps);
    await db.query(
      `INSERT INTO rate_plan_restrictions (rate_plan_id, start_date, end_date, is_closed)
       VALUES ($1, (now() AT TIME ZONE 'Europe/Amsterdam')::date + 5, (now() AT TIME ZONE 'Europe/Amsterdam')::date + 400, true)`,
      [pricedRate],
    );
    const editor = await loadRoomEditor(session(owner), propertyId, roomId, propertyDb(session(owner)));
    const today = editor!.property.today;
    expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(editor!.room.featuredRateId).toBe(pricedRate);
    const priced = editor!.rates.find((r) => r.id === pricedRate)!;
    const day = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
    expect(priced.openRuns).toEqual([[today, day(4)]]);
    // No closures: open over the whole coming year.
    expect(editor!.rates.find((r) => r.id === unpricedRate)!.openRuns).toEqual([[today, day(364)]]);
  });

  // ── Room order ──────────────────────────────────────────────────────

  test("reorder writes the order, and refuses ids from another property", async () => {
    const second = (await one<{ id: string }>(
      `INSERT INTO rooms (property_id, name, base_occupancy, max_adults, sort_order)
       VALUES ($1, 'Twin', 2, 2, 1) RETURNING id`,
      [propertyId],
    ))!.id;

    expect((await m.reorderRooms(session(owner), propertyId, [second, roomId], deps)).ok).toBe(true);
    const order = await many<{ id: string }>(
      `SELECT id FROM rooms WHERE property_id = $1 ORDER BY sort_order`,
      [propertyId],
    );
    expect(order.map((r) => r.id)).toEqual([second, roomId]);

    const elsewhere = (await one<{ id: string }>(
      `INSERT INTO rooms (property_id, name, base_occupancy, max_adults)
       SELECT id, 'Not yours', 2, 2 FROM properties WHERE id <> $1 LIMIT 1
       RETURNING id`,
      [propertyId],
    ))?.id ?? crypto.randomUUID();
    const refused = await m.reorderRooms(session(owner), propertyId, [roomId, second, elsewhere], deps);
    expect(refused.ok).toBe(false);
    // Refused as a whole: the earlier order is intact.
    const after = await many<{ id: string }>(
      `SELECT id FROM rooms WHERE property_id = $1 ORDER BY sort_order`,
      [propertyId],
    );
    expect(after.map((r) => r.id)).toEqual([second, roomId]);
  });

  test("a new room is a draft at the end of the list", async () => {
    const result = await m.createRoom(session(owner), propertyId, deps);
    expect(result.ok).toBe(true);
    const index = await loadRoomsIndex(session(owner), propertyId, propertyDb(session(owner)));
    expect(index!.rooms.map((r) => r.status)).toEqual(["draft", "draft"]);
    expect(index!.rooms.at(-1)!.name).toBe("New room type");
  });

  // ── Amenities ───────────────────────────────────────────────────────

  test("featured keys mirror into room_amenities for the guest card", async () => {
    await db.query(
      `INSERT INTO amenities (label, icon, category) VALUES
         ('Free Wi-Fi', 'Wifi', 'Room & Comfort'), ('Mini Bar', 'Wine', 'Room & Comfort')
       ON CONFLICT (label) DO NOTHING`,
    );
    const state = await m.saveRoomAmenities(
      session(owner),
      form({ roomId, amenityKeys: ["wifi", "minibar", "toiletries"], featuredAmenityKeys: ["wifi", "toiletries"] }),
      deps,
    );
    expect(state.success).toBe(true);

    const mirrored = await many<{ label: string }>(
      `SELECT a.label FROM room_amenities ra JOIN amenities a ON a.id = ra.amenity_id
       WHERE ra.room_id = $1 ORDER BY a.label`,
      [roomId],
    );
    // Featured and in the catalogue only: not the unfeatured minibar, and not
    // toiletries, which the catalogue has no row for.
    expect(mirrored.map((r) => r.label)).toEqual(["Free Wi-Fi"]);
  });

  test("a room never saved here reads its amenities from the legacy rows", async () => {
    await db.query(`UPDATE rooms SET amenity_keys = NULL WHERE id = $1`, [roomId]);
    await db.query(
      `INSERT INTO amenities (label, icon, category) VALUES ('Bathtub', 'Bath', 'Room & Comfort')
       ON CONFLICT (label) DO NOTHING`,
    );
    await db.query(
      `INSERT INTO room_amenities (room_id, amenity_id) SELECT $1, id FROM amenities WHERE label = 'Bathtub'`,
      [roomId],
    );
    const data = await loadRoomEditor(session(owner), propertyId, roomId, propertyDb(session(owner)));
    expect(data!.room.amenityKeys).toEqual(["bathtub"]);
    expect(data!.room.featuredAmenityKeys).toEqual(["bathtub"]);
  });

  // ── Publishing ──────────────────────────────────────────────────────

  test("publishing is refused until every section is done", async () => {
    expect((await m.setRoomPublished(session(owner), roomId, true, deps)).ok).toBe(false);

    await db.query(
      `UPDATE rooms SET description = $2, size_sqm = 30, bed_config = '{"queen":1}',
                        amenity_keys = '{wifi}'
       WHERE id = $1`,
      [roomId, "x".repeat(60)],
    );
    for (let i = 0; i < 3; i += 1) {
      await db.query(
        `INSERT INTO room_images (room_id, url, sort_order, alt_text) VALUES ($1, $2, $3, 'A photo')`,
        [roomId, `https://img.test/${i}.jpg`, i],
      );
    }

    expect((await m.setRoomPublished(session(owner), roomId, true, deps)).ok).toBe(true);
    expect((await one<{ is_active: boolean }>(`SELECT is_active FROM rooms WHERE id = $1`, [roomId]))!.is_active).toBe(true);

    // Unpublishing is never gated.
    expect((await m.setRoomPublished(session(owner), roomId, false, deps)).ok).toBe(true);
  });
});
