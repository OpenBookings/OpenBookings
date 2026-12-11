/** The sidebar's hotel state over a real database. Rolled back; skipped without DATABASE_URL. */
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { Client } from "pg";
import { applyPendingMigrations, connectionString, describeWithDb, seedBooking, seedProperty } from "@openbookings/db/testing";
import { loadHotelState } from "./hotel-state";

describeWithDb("hotel state against Postgres", () => {
  let db: Client;
  const queryOne = async <T,>(text: string, values?: unknown[]) => ((await db.query(text, values)).rows[0] ?? null) as T | null;

  beforeAll(async () => {
    db = new Client({ connectionString });
    await db.connect();
  });
  afterAll(async () => {
    await db.end();
  });
  beforeEach(async () => {
    await db.query("BEGIN");
    await applyPendingMigrations(db);
  });
  afterEach(() => db.query("ROLLBACK"));

  test("the organisation's first booking, at any of its hotels, ends the muted pages", async () => {
    const org = crypto.randomUUID();
    await db.query(`INSERT INTO "organization" (id, name, slug, "createdAt") VALUES ($1, 'Org', $1, NOW())`, [org]);
    const a = await seedProperty(db);
    const b = await seedProperty(db);
    await db.query(`UPDATE properties SET organization_id = $1, is_active = false WHERE id = ANY($2::uuid[])`, [
      org,
      [a.propertyId, b.propertyId],
    ]);
    const current = { propertyId: a.propertyId, organizationId: org };

    expect(await loadHotelState(current, queryOne)).toEqual({ live: false, hasBookings: false });

    // A checkout that never got paid is not a booking.
    const { bookingId } = await seedBooking(db, b, { checkIn: "2031-03-10", nights: 2 });
    expect((await loadHotelState(current, queryOne)).hasBookings).toBe(false);

    await db.query(`UPDATE bookings SET status = 'confirmed' WHERE id = $1`, [bookingId]);
    expect((await loadHotelState(current, queryOne)).hasBookings).toBe(true);
  });

  test("a hotel of another organisation than the one given reads as nothing to flag", async () => {
    const { propertyId } = await seedProperty(db);
    expect(await loadHotelState({ propertyId, organizationId: "other" }, queryOne)).toEqual({ live: true, hasBookings: true });
  });
});
