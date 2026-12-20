/**
 * The host-account retention job (host-retention.ts): expired sessions,
 * invitations 30 days after they were accepted or expired, and the security
 * log and price history after 2 years, each as the Privacy notice for hosts
 * states. Also the invitation status trigger and backfill of 0070.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { Client } from "pg";
import {
  ENQUIRY_NOTE_RETENTION_YEARS,
  INVITATION_RETENTION_DAYS,
  PRICE_HISTORY_RETENTION_YEARS,
  SMALL_HOTEL_ENQUIRY_ACTION,
  SECURITY_LOG_ACTIONS,
  SECURITY_LOG_RETENTION_YEARS,
  purgeHostAccountData,
} from "./host-retention";
import {
  applyPendingMigrations,
  applyPendingMigrationsBefore,
  canReplayPendingMigrations,
  connectionString,
  describeWithDb,
  seedProperty,
} from "./testing/db-harness";
import { pendingMigrationSql } from "./testing/pending-migrations";

const MIGRATION = "0070_invitation_status_changed_at.sql";

async function fixtures(db: Client) {
  const userId = `test-hr-${crypto.randomUUID()}`;
  const orgId = `test-hr-org-${crypto.randomUUID()}`;
  await db.query(
    `INSERT INTO "user" (id, name, email, "emailVerified", account_type) VALUES ($1, 'Host', $2, true, 'business')`,
    [userId, `${userId}@example.test`],
  );
  await db.query(`INSERT INTO "organization" (id, name, slug, "createdAt") VALUES ($1, 'Org', $1, now())`, [orgId]);
  return { userId, orgId };
}

describeWithDb("purgeHostAccountData", () => {
  let db: Client;
  let userId: string;
  let orgId: string;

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
    ({ userId, orgId } = await fixtures(db));
  });
  afterEach(async () => {
    await db.query("ROLLBACK");
  });

  const purge = () => purgeHostAccountData({ query: (text, values) => db.query(text, values).then((r) => r.rows) });

  const session = async (expiresInMinutes: number) => {
    const id = `test-hr-s-${crypto.randomUUID()}`;
    await db.query(
      `INSERT INTO "session" (id, "expiresAt", token, "updatedAt", "userId", "ipAddress", "userAgent")
       VALUES ($1, now() + make_interval(mins => $2), $1, now(), $3, '203.0.113.7', 'UA')`,
      [id, expiresInMinutes, userId],
    );
    return id;
  };
  const exists = async (table: string, id: string) =>
    (await db.query(`SELECT 1 FROM "${table}" WHERE id = $1`, [id])).rowCount === 1;

  const invitation = async (status: string, expiresDaysAgo: number) => {
    const id = `test-hr-i-${crypto.randomUUID()}`;
    await db.query(
      `INSERT INTO "invitation" (id, "organizationId", email, role, status, "expiresAt", "createdAt", "inviterId")
       VALUES ($1, $2, $3, 'manager', 'pending', now() - make_interval(days => $4),
               now() - make_interval(days => $4 + 7), $5)`,
      [id, orgId, `${id}@example.test`, expiresDaysAgo, userId],
    );
    if (status !== "pending") await db.query(`UPDATE "invitation" SET status = $2 WHERE id = $1`, [id, status]);
    return id;
  };
  const statusChangedDaysAgo = (id: string, days: number) =>
    db.query(`UPDATE "invitation" SET status_changed_at = now() - make_interval(days => $2) WHERE id = $1`, [id, days]);

  const audit = async (action: string, ageDays: number) => {
    const rows = await db.query<{ id: string }>(
      `INSERT INTO audit_log (action, actor_user_id, ip, user_agent, created_at)
       VALUES ($1, $2, '203.0.113.7', 'UA', now() - make_interval(days => $3)) RETURNING id`,
      [action, userId, ageDays],
    );
    return rows.rows[0]!.id;
  };

  test("deletes sessions once they have expired, and only those", async () => {
    const expired = await session(-1);
    const live = await session(60);
    const result = await purge();
    expect(await exists("session", expired)).toBe(false);
    expect(await exists("session", live)).toBe(true);
    expect(result.sessions).toBeGreaterThanOrEqual(1);
  });

  test(`deletes invitations ${INVITATION_RETENTION_DAYS} days after they expired or were answered`, async () => {
    const days = INVITATION_RETENTION_DAYS;
    const expiredLongAgo = await invitation("pending", days + 1);
    const expiredRecently = await invitation("pending", days - 1);
    const open = await invitation("pending", -3);

    const acceptedLongAgo = await invitation("accepted", days + 5);
    await statusChangedDaysAgo(acceptedLongAgo, days + 1);
    // Expired long ago by date, but accepted recently: the acceptance counts.
    const acceptedRecently = await invitation("accepted", days + 5);
    await statusChangedDaysAgo(acceptedRecently, days - 1);
    const cancelledLongAgo = await invitation("canceled", days + 5);
    await statusChangedDaysAgo(cancelledLongAgo, days + 1);

    const result = await purge();
    expect(await exists("invitation", expiredLongAgo)).toBe(false);
    expect(await exists("invitation", acceptedLongAgo)).toBe(false);
    expect(await exists("invitation", cancelledLongAgo)).toBe(false);
    expect(await exists("invitation", expiredRecently)).toBe(true);
    expect(await exists("invitation", acceptedRecently)).toBe(true);
    expect(await exists("invitation", open)).toBe(true);
    expect(result.invitations).toBeGreaterThanOrEqual(3);
  });

  test(`deletes security-log rows after ${SECURITY_LOG_RETENTION_YEARS} years and keeps agreement evidence`, async () => {
    const old = 365 * SECURITY_LOG_RETENTION_YEARS + 2;
    const purged: string[] = [];
    for (const action of ["auth.sign-in", "auth.factor-failed", "member.invited", "member.removed",
      "member.invitation-accepted", "payout.external-account-changed", "payout.onboarding-link-created",
      "security.backup-codes-regenerated", "security.passkeys-reset", "security.passkey-requirement-changed",
      "booking.glass-broken"]) {
      purged.push(await audit(action, old));
    }
    const recent = await audit("auth.sign-in", 365 * SECURITY_LOG_RETENTION_YEARS - 2);
    const kept: string[] = [];
    for (const action of ["org.provisioned", "rates.inclusive-confirmed", "payment.dispute-lost", "admin.review.keep"]) {
      kept.push(await audit(action, old));
    }

    const result = await purge();
    for (const id of purged) expect(await exists("audit_log", id)).toBe(false);
    expect(await exists("audit_log", recent)).toBe(true);
    for (const id of kept) expect(await exists("audit_log", id)).toBe(true);
    expect(result.securityLog).toBeGreaterThanOrEqual(purged.length);
  });

  test(`deletes the note that a small hotel asked ${ENQUIRY_NOTE_RETENTION_YEARS} years after the enquiry`, async () => {
    const old = await audit(SMALL_HOTEL_ENQUIRY_ACTION, 365 * ENQUIRY_NOTE_RETENTION_YEARS + 2);
    const recent = await audit(SMALL_HOTEL_ENQUIRY_ACTION, 365 * ENQUIRY_NOTE_RETENTION_YEARS - 2);
    // Old-wizard acceptance clicks archived at completion are agreement
    // evidence, kept with the acceptance.
    const archived = await audit("onboarding.scratchpad-archived", 365 * ENQUIRY_NOTE_RETENTION_YEARS + 2);
    const result = await purge();
    expect(await exists("audit_log", old)).toBe(false);
    expect(await exists("audit_log", recent)).toBe(true);
    expect(await exists("audit_log", archived)).toBe(true);
    expect(result.enquiryNotes).toBeGreaterThanOrEqual(1);
  });

  test(`deletes price changes after ${PRICE_HISTORY_RETENTION_YEARS} years`, async () => {
    const { propertyId, roomId } = await seedProperty(db);
    const change = async (ageDays: number) =>
      (
        await db.query<{ id: string }>(
          `INSERT INTO price_changes (change_set_id, property_id, room_id, kind, after_cents, changed_by, created_at)
           VALUES (gen_random_uuid(), $1, $2, 'lowest_price', 9000, $3, now() - make_interval(days => $4)) RETURNING id`,
          [propertyId, roomId, userId, ageDays],
        )
      ).rows[0]!.id;
    const old = await change(365 * PRICE_HISTORY_RETENTION_YEARS + 2);
    const recent = await change(365 * PRICE_HISTORY_RETENTION_YEARS - 2);
    const result = await purge();
    expect(await exists("price_changes", old)).toBe(false);
    expect(await exists("price_changes", recent)).toBe(true);
    expect(result.priceChanges).toBeGreaterThanOrEqual(1);
  });

  test("the security log is the actions the notice names, and never the agreement's", () => {
    expect([...SECURITY_LOG_ACTIONS]).toEqual(["auth.%", "member.%", "payout.%", "security.%", "booking.glass-broken"]);
  });
});

const describeBackfill = connectionString && canReplayPendingMigrations ? describe : describe.skip;

describeBackfill("0070 stamps invitation status changes", () => {
  let db: Client;

  beforeAll(async () => {
    db = new Client({ connectionString });
    await db.connect();
  });
  afterAll(async () => {
    await db.end();
  });
  beforeEach(async () => {
    await db.query("BEGIN");
    await applyPendingMigrationsBefore(db, MIGRATION);
  });
  afterEach(async () => {
    await db.query("ROLLBACK");
  });

  test("backfills accepted invitations with the member's join time, others with now; the trigger stamps changes", async () => {
    const { userId, orgId } = await fixtures(db);
    const invitee = `test-hr-invitee-${crypto.randomUUID()}`;
    await db.query(
      `INSERT INTO "user" (id, name, email, "emailVerified", account_type) VALUES ($1, 'New', $2, true, 'business')`,
      [invitee, `${invitee}@example.test`],
    );
    const insert = (id: string, email: string, status: string) =>
      db.query(
        `INSERT INTO "invitation" (id, "organizationId", email, role, status, "expiresAt", "createdAt", "inviterId")
         VALUES ($1, $2, $3, 'manager', $4, now() - interval '40 days', now() - interval '47 days', $5)`,
        [id, orgId, email, status, userId],
      );
    await insert("inv-accepted", `${invitee.toUpperCase()}@EXAMPLE.TEST`, "accepted");
    await insert("inv-cancelled", "gone@example.test", "canceled");
    await insert("inv-pending", "waiting@example.test", "pending");
    await db.query(
      `INSERT INTO "member" (id, "organizationId", "userId", role, "createdAt")
       VALUES (gen_random_uuid()::text, $1, $2, 'manager', now() - interval '45 days')`,
      [orgId, invitee],
    );

    await db.query(pendingMigrationSql(MIGRATION));

    const stamps = async () =>
      Object.fromEntries(
        (
          await db.query<{ id: string; days: number | null }>(
            `SELECT id, round(extract(epoch FROM now() - status_changed_at) / 86400)::int AS days
               FROM "invitation" WHERE "organizationId" = $1`,
            [orgId],
          )
        ).rows.map((r) => [r.id, r.days]),
      );
    expect(await stamps()).toEqual({ "inv-accepted": 45, "inv-cancelled": 0, "inv-pending": null });

    await db.query(`UPDATE "invitation" SET "expiresAt" = now() WHERE id = 'inv-pending'`);
    expect((await stamps())["inv-pending"]).toBeNull();
    await db.query(`UPDATE "invitation" SET status = 'rejected' WHERE id = 'inv-pending'`);
    expect((await stamps())["inv-pending"]).toBe(0);

    // Replaying keeps the backfilled stamps.
    await db.query(pendingMigrationSql(MIGRATION));
    expect((await stamps())["inv-accepted"]).toBe(45);
  });
});
