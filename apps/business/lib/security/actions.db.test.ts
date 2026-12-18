import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { Client } from "pg";
import { DEMO_ORG_ID } from "@openbookings/mode";
import { applyPendingMigrations, connectionString, describeWithDb } from "@openbookings/db/testing";
import { MAX_FACTOR_FAILURES } from "@openbookings/auth/step-up-hooks";
import { consumeBackupCode, replaceBackupCodes, type Transact, unusedBackupCodeCount } from "./backup-codes";
import { requireFreshFactor } from "./factor-check";
import {
  confirmBackupCodesSavedFor,
  confirmWithBackupCodeFor,
  issueFirstBackupCodesFor,
  regenerateBackupCodesFor,
  resetMemberPasskeysFor,
  setTeamPasskeyRequirementFor,
  skipPasskeySetupFor,
  teamPasskeyChoiceFor,
} from "./actions-core";

describeWithDb("host security actions against Postgres", () => {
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
    await applyPendingMigrations(db);
  });
  afterEach(async () => {
    await db.query("ROLLBACK");
  });
  /** The transaction of the success path, as a savepoint inside the test's own transaction. */
  const savepoint: Transact = async (fn) => {
    await db.query("SAVEPOINT tx");
    try {
      const result = await fn(db);
      await db.query("RELEASE SAVEPOINT tx");
      return result;
    } catch (error) {
      await db.query("ROLLBACK TO SAVEPOINT tx");
      throw error;
    }
  };

  const user = async (tag = "u") => {
    const id = `sec-${tag}-${crypto.randomUUID()}`;
    await db.query(
      `INSERT INTO "user" (id, name, email, "emailVerified", account_type) VALUES ($1, 'U', $2, true, 'business')`,
      [id, `${id}@example.test`],
    );
    return id;
  };
  /** A session; `factorAgoMinutes` null = never verified. */
  const session = async (userId: string, factorAgoMinutes: number | null = 1) => {
    const id = crypto.randomUUID();
    await db.query(
      `INSERT INTO "session" (id, "userId", token, "expiresAt", "createdAt", "updatedAt", "lastFactorVerifiedAt")
       VALUES ($1, $2, $1, NOW() + interval '1 day', NOW(), NOW(),
               CASE WHEN $3::int IS NULL THEN NULL ELSE NOW() - ($3::int * interval '1 minute') END)`,
      [id, userId, factorAgoMinutes],
    );
    return id;
  };
  const org = async (id: string = crypto.randomUUID()) => {
    await db.query(
      `INSERT INTO "organization" (id, name, slug, "createdAt") VALUES ($1, 'O', $1, NOW()) ON CONFLICT (id) DO NOTHING`,
      [id],
    );
    await db.query(
      `INSERT INTO org_profile (organization_id, legal_entity_name, onboarding_completed_at, auth_policy)
       VALUES ($1, 'Legal', NOW(), NULL) ON CONFLICT (organization_id) DO NOTHING`,
      [id],
    );
    return id;
  };
  const join = async (orgId: string, userId: string, role: string) => {
    const id = crypto.randomUUID();
    await db.query(
      `INSERT INTO "member" (id, "organizationId", "userId", role, "createdAt") VALUES ($1, $2, $3, $4, NOW())`,
      [id, orgId, userId, role],
    );
    return id;
  };
  const passkey = (userId: string) =>
    db.query(
      `INSERT INTO "passkey" (id, "userId", "publicKey", "credentialID", counter, "deviceType", "backedUp", "createdAt")
       VALUES (gen_random_uuid()::text, $1, 'pk', $2, 0, 'singleDevice', false, NOW())`,
      [userId, crypto.randomUUID()],
    );
  const n = async (sql: string, values: unknown[]) =>
    Number(((await db.query(sql, values)).rows[0] as { n: string }).n);
  const audits = (action: string) =>
    n(`SELECT count(*)::text AS n FROM audit_log WHERE action = $1`, [action]);

  /** An owner with a passkey, a fresh factor, in a new org. */
  const ownerSetup = async (opts: { factorAgoMinutes?: number | null; withPasskey?: boolean } = {}) => {
    const userId = await user("owner");
    const sessionId = await session(userId, opts.factorAgoMinutes === undefined ? 1 : opts.factorAgoMinutes);
    if (opts.withPasskey !== false) await passkey(userId);
    const orgId = await org();
    const memberId = await join(orgId, userId, "owner");
    return { userId, sessionId, orgId, memberId };
  };

  test("requireFreshFactor: fresh ok, stale STEP_UP_REQUIRED, no factor PASSKEY_FIRST, TOTP counts as a factor", async () => {
    const a = await ownerSetup();
    expect(await requireFreshFactor(a.sessionId, db)).toEqual({ ok: true });

    const stale = await ownerSetup({ factorAgoMinutes: 20 });
    expect(await requireFreshFactor(stale.sessionId, db)).toEqual({ ok: false, code: "STEP_UP_REQUIRED" });

    const never = await ownerSetup({ factorAgoMinutes: null });
    expect(await requireFreshFactor(never.sessionId, db)).toEqual({ ok: false, code: "STEP_UP_REQUIRED" });

    const none = await ownerSetup({ withPasskey: false });
    expect(await requireFreshFactor(none.sessionId, db)).toEqual({ ok: false, code: "PASSKEY_FIRST" });

    await db.query(`UPDATE "user" SET "twoFactorEnabled" = true WHERE id = $1`, [none.userId]);
    expect(await requireFreshFactor(none.sessionId, db)).toEqual({ ok: true });

    expect(await requireFreshFactor("no-such-session", db)).toEqual({ ok: false, code: "STEP_UP_REQUIRED" });
  });

  test("issueFirstBackupCodes: a passkey holder with no codes gets ten; again is refused", async () => {
    const a = await ownerSetup();
    const first = await issueFirstBackupCodesFor(db, { userId: a.userId, sessionId: a.sessionId });
    expect(first.ok).toBe(true);
    if (first.ok) expect(first.codes).toHaveLength(10);
    const again = await issueFirstBackupCodesFor(db, { userId: a.userId, sessionId: a.sessionId });
    expect(again).toMatchObject({ error: expect.any(String), code: "CODES_EXIST" });
    expect(await unusedBackupCodeCount(a.userId, db)).toBe(10);
  });

  test("issueFirstBackupCodes: refused without a passkey, and when every code was used", async () => {
    const a = await ownerSetup({ withPasskey: false });
    expect(await issueFirstBackupCodesFor(db, { userId: a.userId, sessionId: a.sessionId })).toMatchObject({
      code: "PASSKEY_FIRST",
    });
    await passkey(a.userId);
    await replaceBackupCodes(a.userId, db);
    await db.query(`UPDATE host_backup_codes SET used_at = now() WHERE user_id = $1`, [a.userId]);
    expect(await issueFirstBackupCodesFor(db, { userId: a.userId, sessionId: a.sessionId })).toMatchObject({
      code: "CODES_EXIST",
    });
  });

  test("issueFirstBackupCodes: a passkey holder gated at confirm (no factor stamp) is refused and nothing is written", async () => {
    const a = await ownerSetup({ factorAgoMinutes: null });
    expect(await issueFirstBackupCodesFor(db, { userId: a.userId, sessionId: a.sessionId })).toMatchObject({
      code: "STEP_UP_REQUIRED",
    });
    expect(await n(`SELECT count(*)::text AS n FROM host_backup_codes WHERE user_id = $1`, [a.userId])).toBe(0);
  });

  test("issueFirstBackupCodes: refused while impersonating, nothing written", async () => {
    const a = await ownerSetup();
    expect(
      await issueFirstBackupCodesFor(db, { userId: a.userId, sessionId: a.sessionId, impersonating: true }),
    ).toMatchObject({ code: "IMPERSONATING" });
    expect(await n(`SELECT count(*)::text AS n FROM host_backup_codes WHERE user_id = $1`, [a.userId])).toBe(0);
  });

  test("issueFirstBackupCodes: two parallel calls, one set, one CODES_EXIST", async () => {
    const a = await ownerSetup();
    const actor = { userId: a.userId, sessionId: a.sessionId };
    const results = await Promise.all([issueFirstBackupCodesFor(db, actor), issueFirstBackupCodesFor(db, actor)]);
    const wins = results.filter((r) => r.ok);
    const losses = results.filter((r) => !r.ok);
    expect(wins).toHaveLength(1);
    expect(losses[0]).toMatchObject({ code: "CODES_EXIST" });
    expect(await n(`SELECT count(*)::text AS n FROM host_backup_codes WHERE user_id = $1`, [a.userId])).toBe(10);
    const won = wins[0]!;
    if (won.ok) {
      for (const code of won.codes) {
        expect(await confirmWithBackupCodeFor(db, { userId: a.userId, sessionId: a.sessionId }, code, savepoint)).toEqual({ ok: true });
      }
    }
  });

  test("regenerateBackupCodes: replaces the set, audits; stale and no-factor are refused", async () => {
    const a = await ownerSetup();
    const [old] = await replaceBackupCodes(a.userId, db);
    const res = await regenerateBackupCodesFor(db, { userId: a.userId, sessionId: a.sessionId });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.codes).toHaveLength(10);
      expect(res.codes).not.toContain(old!);
    }
    expect(await n(`SELECT count(*)::text AS n FROM host_backup_codes WHERE user_id = $1`, [a.userId])).toBe(10);
    expect(await audits("security.backup-codes-regenerated")).toBe(1);

    const stale = await ownerSetup({ factorAgoMinutes: 30 });
    expect(await regenerateBackupCodesFor(db, { userId: stale.userId, sessionId: stale.sessionId })).toMatchObject({
      code: "STEP_UP_REQUIRED",
    });
    const none = await ownerSetup({ withPasskey: false });
    expect(await regenerateBackupCodesFor(db, { userId: none.userId, sessionId: none.sessionId })).toMatchObject({
      code: "PASSKEY_FIRST",
    });
  });

  test("regenerateBackupCodes: an authenticator app alone is not enough, and impersonation is refused; nothing written", async () => {
    const totp = await ownerSetup({ withPasskey: false });
    await db.query(`UPDATE "user" SET "twoFactorEnabled" = true WHERE id = $1`, [totp.userId]);
    expect(await regenerateBackupCodesFor(db, { userId: totp.userId, sessionId: totp.sessionId })).toMatchObject({
      code: "PASSKEY_FIRST",
    });
    expect(await n(`SELECT count(*)::text AS n FROM host_backup_codes WHERE user_id = $1`, [totp.userId])).toBe(0);

    const host = await ownerSetup();
    expect(
      await regenerateBackupCodesFor(db, { userId: host.userId, sessionId: host.sessionId, impersonating: true }),
    ).toMatchObject({ code: "IMPERSONATING" });
    expect(await n(`SELECT count(*)::text AS n FROM host_backup_codes WHERE user_id = $1`, [host.userId])).toBe(0);
    expect(await audits("security.backup-codes-regenerated")).toBe(0);
  });

  test("confirmWithBackupCode: right code stamps the session; wrong and locked are refused", async () => {
    const u = await user();
    await passkey(u);
    const s = await session(u, null);
    const [code] = await replaceBackupCodes(u, db);

    expect(await confirmWithBackupCodeFor(db, { userId: u, sessionId: s }, "aaaa-aaaa-aaaa-aaaa", savepoint)).toMatchObject({
      code: "WRONG_CODE",
    });
    expect(await confirmWithBackupCodeFor(db, { userId: u, sessionId: s }, code!, savepoint)).toEqual({ ok: true });
    expect(await requireFreshFactor(s, db)).toEqual({ ok: true });
    expect(await confirmWithBackupCodeFor(db, { userId: u, sessionId: s }, code!, savepoint)).toMatchObject({
      code: "WRONG_CODE",
    });

    const l = await user("locked");
    const ls = await session(l, null);
    const [good] = await replaceBackupCodes(l, db);
    for (let i = 0; i < MAX_FACTOR_FAILURES; i++) {
      await db.query(`INSERT INTO audit_log (action, actor_user_id) VALUES ('auth.factor-failed', $1)`, [l]);
    }
    expect(await confirmWithBackupCodeFor(db, { userId: l, sessionId: ls }, good!, savepoint)).toMatchObject({
      code: "LOCKED",
    });
  });

  test("confirmWithBackupCode: refused while impersonating; the code stays unused, nothing stamped or counted", async () => {
    const u = await user("imp");
    await passkey(u);
    const s = await session(u, null);
    const [code] = await replaceBackupCodes(u, db);

    expect(await confirmWithBackupCodeFor(db, { userId: u, sessionId: s, impersonating: true }, code!, savepoint)).toMatchObject({
      code: "IMPERSONATING",
    });
    expect(await confirmWithBackupCodeFor(db, { userId: u, sessionId: s, impersonating: true }, "aaaa-aaaa-aaaa-aaaa", savepoint)).toMatchObject({
      code: "IMPERSONATING",
    });
    expect(await unusedBackupCodeCount(u, db)).toBe(10);
    expect(await requireFreshFactor(s, db)).toMatchObject({ ok: false });
    expect(await n(`SELECT count(*)::text AS n FROM audit_log WHERE actor_user_id = $1`, [u])).toBe(0);
  });

  const savedAt = async (userId: string) =>
    ((await db.query(`SELECT backup_codes_saved_at FROM "user" WHERE id = $1`, [userId])).rows[0] as {
      backup_codes_saved_at: Date | null;
    }).backup_codes_saved_at;

  test("confirmBackupCodesSaved: right after the first set, the tick is recorded", async () => {
    const a = await ownerSetup();
    const issued = await issueFirstBackupCodesFor(db, { userId: a.userId, sessionId: a.sessionId });
    expect(issued.ok).toBe(true);
    if (!issued.ok) return;
    expect(await savedAt(a.userId)).toBeNull();
    expect(await confirmBackupCodesSavedFor(db, { userId: a.userId, sessionId: a.sessionId }, issued.codes[0]!)).toEqual({
      ok: true,
    });
    expect(await savedAt(a.userId)).toBeInstanceOf(Date);
  });

  test("confirmBackupCodesSaved: refused without unused codes, while impersonating, and for a session gated at confirm", async () => {
    const none = await ownerSetup();
    expect(await confirmBackupCodesSavedFor(db, { userId: none.userId, sessionId: none.sessionId }, "aaaa-aaaa-aaaa-aaaa")).toMatchObject({
      code: "NO_CODES",
    });

    const used = await ownerSetup();
    const [usedCode] = await replaceBackupCodes(used.userId, db);
    await db.query(`UPDATE host_backup_codes SET used_at = now() WHERE user_id = $1`, [used.userId]);
    expect(await confirmBackupCodesSavedFor(db, { userId: used.userId, sessionId: used.sessionId }, usedCode!)).toMatchObject({
      code: "NO_CODES",
    });

    const imp = await ownerSetup();
    const [impCode] = await replaceBackupCodes(imp.userId, db);
    expect(
      await confirmBackupCodesSavedFor(db, { userId: imp.userId, sessionId: imp.sessionId, impersonating: true }, impCode!),
    ).toMatchObject({ code: "IMPERSONATING" });
    expect(await savedAt(imp.userId)).toBeNull();

    // A passkey holder signed in with only an email link: not past the gate.
    const gated = await ownerSetup({ factorAgoMinutes: null });
    const [gatedCode] = await replaceBackupCodes(gated.userId, db);
    expect(await confirmBackupCodesSavedFor(db, { userId: gated.userId, sessionId: gated.sessionId }, gatedCode!)).toMatchObject({
      code: "CONFIRM_FIRST",
    });
    expect(await savedAt(gated.userId)).toBeNull();
  });

  test("confirmBackupCodesSaved: only the current set is marked saved; a replaced one is STALE_CODES", async () => {
    const a = await ownerSetup();
    const actor = { userId: a.userId, sessionId: a.sessionId };
    // Tab A shows set 1; tab B replaces it with set 2.
    const set1 = await replaceBackupCodes(a.userId, db);
    const set2 = await replaceBackupCodes(a.userId, db);

    // Tab A ticks "I've saved these codes": set 2 must not count as saved.
    expect(await confirmBackupCodesSavedFor(db, actor, set1[0]!)).toMatchObject({
      code: "STALE_CODES",
      error: "These codes were replaced. Get new codes.",
    });
    expect(await savedAt(a.userId)).toBeNull();

    // Tab B ticks with its own set, typed any way; a used code of the set still names it.
    expect(await consumeBackupCode(a.userId, set2[3]!, db)).toBe(true);
    expect(await confirmBackupCodesSavedFor(db, actor, set2[3]!.toUpperCase())).toEqual({ ok: true });
    expect(await savedAt(a.userId)).toBeInstanceOf(Date);
  });

  test("skipPasskeySetup: sets the stamp; refused when an org requires passkeys", async () => {
    const u = await user();
    const s = await session(u, null);
    const o = await org();
    await join(o, u, "frontdesk");
    expect(await skipPasskeySetupFor(db, { userId: u, sessionId: s })).toEqual({ ok: true });
    expect(
      await n(`SELECT count(*)::text AS n FROM "user" WHERE id = $1 AND passkey_setup_skipped_at IS NOT NULL`, [u]),
    ).toBe(1);

    const r = await user("req");
    const rs = await session(r, null);
    const ro = await org();
    await join(ro, r, "frontdesk");
    await db.query(`UPDATE org_profile SET auth_policy = '{"requirePasskey": true}' WHERE organization_id = $1`, [ro]);
    expect(await skipPasskeySetupFor(db, { userId: r, sessionId: rs })).toMatchObject({ code: "SETUP_REQUIRED" });
    expect(
      await n(`SELECT count(*)::text AS n FROM "user" WHERE id = $1 AND passkey_setup_skipped_at IS NOT NULL`, [r]),
    ).toBe(0);
  });

  test("skipPasskeySetup: refused for a passkey holder gated at confirm", async () => {
    const u = await user();
    await passkey(u);
    const s = await session(u, null);
    expect(await skipPasskeySetupFor(db, { userId: u, sessionId: s })).toMatchObject({ code: "NOT_OPTIONAL" });
    expect(
      await n(`SELECT count(*)::text AS n FROM "user" WHERE id = $1 AND passkey_setup_skipped_at IS NOT NULL`, [u]),
    ).toBe(0);
  });

  test("setTeamPasskeyRequirement: owner writes the policy and audits with { required }", async () => {
    const a = await ownerSetup();
    const ctx = { userId: a.userId, sessionId: a.sessionId, orgId: a.orgId };
    expect(await setTeamPasskeyRequirementFor(db, ctx, true)).toEqual({ ok: true });
    const policy = async () =>
      (await db.query(`SELECT auth_policy FROM org_profile WHERE organization_id = $1`, [a.orgId])).rows[0]
        .auth_policy;
    expect(await policy()).toEqual({ requirePasskey: true });
    expect(await setTeamPasskeyRequirementFor(db, ctx, false)).toEqual({ ok: true });
    expect(await policy()).toEqual({ requirePasskey: false });
    const rows = (
      await db.query(
        `SELECT detail, organization_id FROM audit_log WHERE action = 'security.passkey-requirement-changed' ORDER BY created_at, id`,
      )
    ).rows;
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.detail.required).sort()).toEqual([false, true]);
    expect(rows[0].organization_id).toBe(a.orgId);
  });

  test("setTeamPasskeyRequirement: keeps other policy keys; refused for non-managers, stale, no factor, demo org", async () => {
    const a = await ownerSetup();
    await db.query(`UPDATE org_profile SET auth_policy = '{"other": 1}' WHERE organization_id = $1`, [a.orgId]);
    await setTeamPasskeyRequirementFor(db, { userId: a.userId, sessionId: a.sessionId, orgId: a.orgId }, true);
    expect(
      (await db.query(`SELECT auth_policy FROM org_profile WHERE organization_id = $1`, [a.orgId])).rows[0]
        .auth_policy,
    ).toEqual({ other: 1, requirePasskey: true });

    const fd = await user("fd");
    await passkey(fd);
    const fds = await session(fd);
    await join(a.orgId, fd, "frontdesk");
    expect(
      await setTeamPasskeyRequirementFor(db, { userId: fd, sessionId: fds, orgId: a.orgId }, false),
    ).toMatchObject({ code: "NOT_ALLOWED" });

    const outsider = await user("out");
    await passkey(outsider);
    const outs = await session(outsider);
    expect(
      await setTeamPasskeyRequirementFor(db, { userId: outsider, sessionId: outs, orgId: a.orgId }, false),
    ).toMatchObject({ code: "NOT_ALLOWED" });

    const stale = await ownerSetup({ factorAgoMinutes: 30 });
    expect(
      await setTeamPasskeyRequirementFor(db, { userId: stale.userId, sessionId: stale.sessionId, orgId: stale.orgId }, true),
    ).toMatchObject({ code: "STEP_UP_REQUIRED" });

    const none = await ownerSetup({ withPasskey: false });
    expect(
      await setTeamPasskeyRequirementFor(db, { userId: none.userId, sessionId: none.sessionId, orgId: none.orgId }, true),
    ).toMatchObject({ code: "PASSKEY_FIRST" });

    const demoOwner = await user("demo");
    await passkey(demoOwner);
    const ds = await session(demoOwner);
    await org(DEMO_ORG_ID);
    await join(DEMO_ORG_ID, demoOwner, "owner");
    expect(
      await setTeamPasskeyRequirementFor(db, { userId: demoOwner, sessionId: ds, orgId: DEMO_ORG_ID }, true),
    ).toMatchObject({ code: "NOT_ALLOWED" });
  });

  /** Owner `a` plus a general manager `b` with a passkey, a backup code set and a session. */
  const teamWithGm = async () => {
    const a = await ownerSetup();
    const b = await user("gm");
    await passkey(b);
    const bs = await session(b);
    await replaceBackupCodes(b, db);
    const bMember = await join(a.orgId, b, "admin");
    return { a, b, bs, bMember };
  };

  test("resetMemberPasskeys: deletes passkeys, codes and sessions of the target and audits", async () => {
    const { a, b, bMember } = await teamWithGm();
    await db.query(`UPDATE "user" SET passkey_setup_skipped_at = now(), backup_codes_saved_at = now() WHERE id = $1`, [b]);
    const ctx = { userId: a.userId, sessionId: a.sessionId, orgId: a.orgId };
    expect(await resetMemberPasskeysFor(db, ctx, bMember)).toEqual({ ok: true });
    expect(
      await n(
        `SELECT count(*)::text AS n FROM "user" WHERE id = $1 AND passkey_setup_skipped_at IS NULL AND backup_codes_saved_at IS NULL`,
        [b],
      ),
    ).toBe(1);
    expect(await n(`SELECT count(*)::text AS n FROM "passkey" WHERE "userId" = $1`, [b])).toBe(0);
    expect(await n(`SELECT count(*)::text AS n FROM host_backup_codes WHERE user_id = $1`, [b])).toBe(0);
    expect(await n(`SELECT count(*)::text AS n FROM "session" WHERE "userId" = $1`, [b])).toBe(0);
    expect(await n(`SELECT count(*)::text AS n FROM "passkey" WHERE "userId" = $1`, [a.userId])).toBe(1);
    expect(await n(`SELECT count(*)::text AS n FROM "session" WHERE "userId" = $1`, [a.userId])).toBe(1);
    const row = (
      await db.query(
        `SELECT actor_user_id, target_user_id, organization_id FROM audit_log WHERE action = 'security.passkeys-reset'`,
      )
    ).rows;
    expect(row).toEqual([{ actor_user_id: a.userId, target_user_id: b, organization_id: a.orgId }]);
  });

  test("resetMemberPasskeys: not oneself, not another org's member, not a front desk actor, STEP_UP_REQUIRED", async () => {
    const { a, bMember } = await teamWithGm();
    const ctx = { userId: a.userId, sessionId: a.sessionId, orgId: a.orgId };
    expect(await resetMemberPasskeysFor(db, ctx, a.memberId)).toMatchObject({ code: "NOT_YOURSELF" });

    const other = await ownerSetup();
    expect(await resetMemberPasskeysFor(db, ctx, other.memberId)).toMatchObject({ code: "NOT_FOUND" });

    const fd = await user("fd");
    await passkey(fd);
    const fds = await session(fd);
    await join(a.orgId, fd, "frontdesk");
    expect(
      await resetMemberPasskeysFor(db, { userId: fd, sessionId: fds, orgId: a.orgId }, bMember),
    ).toMatchObject({ code: "NOT_ALLOWED" });

    const stale = await ownerSetup({ factorAgoMinutes: 30 });
    const target = await user("t");
    const tm = await join(stale.orgId, target, "frontdesk");
    expect(
      await resetMemberPasskeysFor(db, { userId: stale.userId, sessionId: stale.sessionId, orgId: stale.orgId }, tm),
    ).toMatchObject({ code: "STEP_UP_REQUIRED" });
  });

  test("resetMemberPasskeys: a general manager can't reset an owner", async () => {
    const { a, b, bs } = await teamWithGm();
    expect(
      await resetMemberPasskeysFor(db, { userId: b, sessionId: bs, orgId: a.orgId }, a.memberId),
    ).toMatchObject({ code: "NOT_ALLOWED" });
    expect(await n(`SELECT count(*)::text AS n FROM "passkey" WHERE "userId" = $1`, [a.userId])).toBe(1);
  });

  test("resetMemberPasskeys: LAST_PASSKEY_HOLDER when the target is the only owner/GM with a passkey", async () => {
    const a = await ownerSetup();
    // A second owner with an authenticator app but no passkey resets the only holder.
    const gm = await user("gm");
    await db.query(`UPDATE "user" SET "twoFactorEnabled" = true WHERE id = $1`, [gm]);
    const gms = await session(gm);
    await join(a.orgId, gm, "owner");
    const res = await resetMemberPasskeysFor(db, { userId: gm, sessionId: gms, orgId: a.orgId }, a.memberId);
    expect(res).toMatchObject({
      code: "LAST_PASSKEY_HOLDER",
      error: "This is the last owner or general manager with a passkey. Someone else in those roles needs a passkey first.",
    });
    expect(await n(`SELECT count(*)::text AS n FROM "passkey" WHERE "userId" = $1`, [a.userId])).toBe(1);
    expect(await audits("security.passkeys-reset")).toBe(0);
  });

  test("resetMemberPasskeys: LAST_PASSKEY_HOLDER counts a comma-joined 'admin,finance' role as a GM", async () => {
    const a = await ownerSetup();
    const gm = await user("gm");
    await passkey(gm);
    const gmMember = await join(a.orgId, gm, "admin,finance");
    // The owner has no passkey of their own any more: the GM is the only holder.
    await db.query(`DELETE FROM "passkey" WHERE "userId" = $1`, [a.userId]);
    await db.query(`UPDATE "user" SET "twoFactorEnabled" = true WHERE id = $1`, [a.userId]);
    const ctx = { userId: a.userId, sessionId: a.sessionId, orgId: a.orgId };
    expect(await resetMemberPasskeysFor(db, ctx, gmMember)).toMatchObject({ code: "LAST_PASSKEY_HOLDER" });

    // With the owner holding a passkey again, the 'admin,finance' GM counts as another holder.
    await passkey(a.userId);
    const owner2 = await user("o2");
    await passkey(owner2);
    const o2Member = await join(a.orgId, owner2, "owner");
    expect(await resetMemberPasskeysFor(db, { ...ctx }, o2Member)).toEqual({ ok: true });
  });

  test("resetMemberPasskeys: OTHER_HOTEL when the target also works at another hotel, before any step-up", async () => {
    // A stale actor: the refusal must come before the passkey prompt.
    const a = await ownerSetup({ factorAgoMinutes: 30 });
    const t = await user("t");
    await passkey(t);
    const tm = await join(a.orgId, t, "frontdesk");
    await join(await org(), t, "manager");
    const ctx = { userId: a.userId, sessionId: a.sessionId, orgId: a.orgId };
    expect(await resetMemberPasskeysFor(db, ctx, tm)).toEqual({
      code: "OTHER_HOTEL",
      error: "They also work at another hotel. Ask them to use a backup code, or contact support.",
    });
    expect(await n(`SELECT count(*)::text AS n FROM "passkey" WHERE "userId" = $1`, [t])).toBe(1);
    expect(await audits("security.passkeys-reset")).toBe(0);
  });

  test("resetMemberPasskeys: a demo-org membership is not another hotel", async () => {
    const a = await ownerSetup();
    const t = await user("t");
    await passkey(t);
    const tm = await join(a.orgId, t, "frontdesk");
    await org(DEMO_ORG_ID);
    await join(DEMO_ORG_ID, t, "owner");
    expect(
      await resetMemberPasskeysFor(db, { userId: a.userId, sessionId: a.sessionId, orgId: a.orgId }, tm),
    ).toEqual({ ok: true });
    expect(await n(`SELECT count(*)::text AS n FROM "passkey" WHERE "userId" = $1`, [t])).toBe(0);
  });

  test("resetMemberPasskeys: LAST_PASSKEY_HOLDER comes before the step-up", async () => {
    const a = await ownerSetup();
    const gm = await user("gm");
    await db.query(`UPDATE "user" SET "twoFactorEnabled" = true WHERE id = $1`, [gm]);
    const gms = await session(gm, 30);
    await join(a.orgId, gm, "owner");
    expect(
      await resetMemberPasskeysFor(db, { userId: gm, sessionId: gms, orgId: a.orgId }, a.memberId),
    ).toMatchObject({ code: "LAST_PASSKEY_HOLDER" });
  });

  test("resetMemberPasskeys: a front-desk target with a passkey is not a holder and can be reset", async () => {
    const a = await ownerSetup();
    const fd = await user("fd");
    await passkey(fd);
    const fm = await join(a.orgId, fd, "frontdesk");
    expect(
      await resetMemberPasskeysFor(db, { userId: a.userId, sessionId: a.sessionId, orgId: a.orgId }, fm),
    ).toEqual({ ok: true });
    expect(await n(`SELECT count(*)::text AS n FROM "passkey" WHERE "userId" = $1`, [fd])).toBe(0);
  });

  test("teamPasskeyChoice: not decided, then the choice; null for a front desk member and the demo org", async () => {
    const a = await ownerSetup();
    const ctx = { userId: a.userId, sessionId: a.sessionId, orgId: a.orgId };
    expect(await teamPasskeyChoiceFor(db, ctx)).toEqual({ decided: false, required: false });
    await setTeamPasskeyRequirementFor(db, ctx, true);
    expect(await teamPasskeyChoiceFor(db, ctx)).toEqual({ decided: true, required: true });
    await setTeamPasskeyRequirementFor(db, ctx, false);
    expect(await teamPasskeyChoiceFor(db, ctx)).toEqual({ decided: true, required: false });

    const fd = await user("fd");
    await join(a.orgId, fd, "frontdesk");
    expect(await teamPasskeyChoiceFor(db, { userId: fd, sessionId: a.sessionId, orgId: a.orgId })).toBeNull();

    await org(DEMO_ORG_ID);
    await join(DEMO_ORG_ID, a.userId, "owner");
    expect(await teamPasskeyChoiceFor(db, { ...ctx, orgId: DEMO_ORG_ID })).toBeNull();
  });
});
