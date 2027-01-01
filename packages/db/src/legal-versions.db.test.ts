/**
 * drizzle/0088_legal_versions.sql and 0089_legal_editor.sql: a published legal text is what someone
 * agreed to, so the database itself keeps it as it was, whoever asks.
 */
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { Client } from "pg";
import { applyPendingMigrations, connectionString, describeWithDb, restoreDatabaseRoles } from "./testing/db-harness";

const HASH = `v1:${"0".repeat(64)}`;
const REFUSED = "P0001";
const CHECK = "23514";

// Far ahead, so these stay in the future. Amsterdam midnight in winter time and in summer time.
const WINTER = "2100-01-31T23:00:00Z";
const SUMMER = "2100-06-30T22:00:00Z";
const PAST = "2026-11-30T23:00:00Z";

type Type = "material" | "editorial" | "urgent" | null;

async function draft(db: Client, document: string, version = `t-${crypto.randomUUID()}`, opts: { authoritative?: boolean } = {}): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO legal_versions (document, version, content_hash) VALUES ($1, $2, $3) RETURNING id`,
    [document, version.replaceAll("-", "."), HASH],
  );
  await db.query(
    `INSERT INTO legal_texts (version_id, locale, title, markdown, is_authoritative, translation_status)
     VALUES ($1, 'en', 'Terms', 'Text', $2, 'translated')`,
    [rows[0]!.id, opts.authoritative ?? true],
  );
  return rows[0]!.id;
}

async function release(db: Client, versionIds: string[], opts: { effectiveAt?: string; changeType?: Type; createdAt?: string } = {}): Promise<string> {
  const { effectiveAt = WINTER, changeType = "material", createdAt } = opts;
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO legal_releases (status, change_type, effective_at, announced_at, created_at)
     VALUES ('announced', $1, $2::timestamptz, LEAST(now(), $2::timestamptz - interval '1 hour'), COALESCE($3::timestamptz, now())) RETURNING id`,
    [changeType, effectiveAt, createdAt ?? null],
  );
  for (const id of versionIds) await db.query(`UPDATE legal_versions SET release_id = $1 WHERE id = $2`, [rows[0]!.id, id]);
  return rows[0]!.id;
}

describeWithDb("published legal texts", () => {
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
    // The suites that publish texts take turns: they lock the same documents.
    await db.query("SELECT pg_advisory_xact_lock(hashtext('legal-tests'))");
  });
  afterEach(async () => {
    await db.query("ROLLBACK");
  });

  /** The roles as production has them; the schema snapshot lacks their right to use the schema. */
  async function roles(): Promise<void> {
    await restoreDatabaseRoles(db);
    await db.query("GRANT USAGE ON SCHEMA public TO ob_app, ob_system, ob_admin_read, ob_admin_write");
  }

  /** The error code `fn` is refused with, or null when it goes through. Leaves no trace. */
  async function codeOf(fn: () => Promise<unknown>): Promise<string | null> {
    await db.query("SAVEPOINT attempt");
    try {
      await fn();
      return null;
    } catch (error) {
      return (error as { code?: string }).code ?? String(error);
    } finally {
      await db.query("ROLLBACK TO SAVEPOINT attempt");
    }
  }
  const refusal = (sql: string, values: unknown[] = []) => codeOf(() => db.query(sql, values));

  test.each(["the owner", "ob_system", "ob_admin_write"])("a released text, its facts and its hash cannot change, for %s", async (role) => {
    await roles();
    const version = await draft(db, "terms");
    const releaseId = await release(db, [version]);
    await db.query(
      `INSERT INTO legal_events (release_id, event, actor, reason, new_effective_at) VALUES ($1, 'announced', 'staff', 'test', $2)`,
      [releaseId, WINTER],
    );
    const as = (sql: string, values: unknown[] = []) =>
      codeOf(async () => {
        if (role !== "the owner") {
          // Every right there is, so it is the lock that refuses and not a missing grant.
          await db.query(`GRANT ALL ON legal_releases, legal_versions, legal_texts, legal_events, legal_notices TO ${role}`);
          await db.query(`SET LOCAL ROLE ${role}`);
        }
        await db.query(sql, values);
      });

    for (const [sql, values] of [
      [`UPDATE legal_texts SET markdown = 'x' WHERE version_id = $1`, [version]],
      [`INSERT INTO legal_texts (version_id, locale, title, markdown, is_authoritative, translation_status) VALUES ($1, 'fr', 't', 'm', false, 'draft')`, [version]],
      [`DELETE FROM legal_texts WHERE version_id = $1`, [version]],
      [`UPDATE legal_versions SET facts = '{"a":1}' WHERE id = $1`, [version]],
      [`UPDATE legal_versions SET content_hash = $2 WHERE id = $1`, [version, `v1:${"1".repeat(64)}`]],
      [`UPDATE legal_versions SET summary = 'x' WHERE id = $1`, [version]],
      [`UPDATE legal_versions SET release_id = NULL WHERE id = $1`, [version]],
      [`DELETE FROM legal_versions WHERE id = $1`, [version]],
      [`DELETE FROM legal_releases WHERE id = $1`, [releaseId]],
      [`UPDATE legal_events SET reason = 'x' WHERE release_id = $1`, [releaseId]],
      [`DELETE FROM legal_events WHERE release_id = $1`, [releaseId]],
      [`TRUNCATE legal_texts`, []],
      [`TRUNCATE legal_versions CASCADE`, []],
      [`TRUNCATE legal_releases CASCADE`, []],
    ] as [string, unknown[]][]) {
      expect({ sql, code: await as(sql, values) }).toEqual({ sql, code: REFUSED });
    }
  });

  test("a text cannot move from a draft into a released version", async () => {
    const released = await draft(db, "terms");
    await db.query(`UPDATE legal_texts SET locale = 'nl', is_authoritative = true WHERE version_id = $1`, [released]);
    await release(db, [released]);
    const other = await draft(db, "terms");
    expect(await refusal(`UPDATE legal_texts SET version_id = $1, is_authoritative = false WHERE version_id = $2`, [released, other])).toBe(REFUSED);
  });

  test("a draft can still change and go", async () => {
    const version = await draft(db, "terms");
    expect(await refusal(`UPDATE legal_texts SET markdown = 'x' WHERE version_id = $1`, [version])).toBeNull();
    expect(await refusal(`UPDATE legal_versions SET summary = 'x' WHERE id = $1`, [version])).toBeNull();
    expect(await refusal(`DELETE FROM legal_versions WHERE id = $1`, [version])).toBeNull();
  });

  test("an announced date only moves to a later midnight, and on its own", async () => {
    const id = await release(db, [await draft(db, "terms")]);
    const move = (set: string) => refusal(`UPDATE legal_releases SET ${set} WHERE id = $1`, [id]);
    expect(await move(`effective_at = '${SUMMER}'`)).toBeNull();
    expect(await move(`effective_at = '2100-01-30T23:00:00Z'`)).toBe(REFUSED);
    expect(await move(`effective_at = effective_at`)).toBe(REFUSED);
    expect(await move(`effective_at = '${SUMMER}', status = 'withdrawn'`)).toBe(REFUSED);
    expect(await move(`effective_at = '${SUMMER}', change_type = 'editorial'`)).toBe(REFUSED);
    expect(await move(`change_type = 'editorial'`)).toBe(REFUSED);
  });

  test("nothing about a release changes once it is in force", async () => {
    const id = await release(db, [await draft(db, "terms")], { effectiveAt: PAST, changeType: null });
    expect(await refusal(`UPDATE legal_releases SET effective_at = $2 WHERE id = $1`, [id, WINTER])).toBe(REFUSED);
    expect(await refusal(`UPDATE legal_releases SET status = 'withdrawn' WHERE id = $1`, [id])).toBe(REFUSED);
  });

  test("a withdrawn release stays readable and cannot come back", async () => {
    const version = await draft(db, "terms");
    const id = await release(db, [version]);
    await db.query(`UPDATE legal_releases SET status = 'withdrawn' WHERE id = $1`, [id]);
    const { rows } = await db.query(`SELECT status FROM legal_published_versions WHERE version_id = $1`, [version]);
    expect(rows).toEqual([{ status: "withdrawn" }]);
    expect(await refusal(`UPDATE legal_releases SET status = 'announced' WHERE id = $1`, [id])).toBe(REFUSED);
    expect(await refusal(`UPDATE legal_releases SET effective_at = $2 WHERE id = $1`, [id, SUMMER])).toBe(REFUSED);
    expect(await refusal(`UPDATE legal_texts SET markdown = 'x' WHERE version_id = $1`, [version])).toBe(REFUSED);
  });

  test("a document has at most one upcoming version", async () => {
    const first = await release(db, [await draft(db, "host-agreement"), await draft(db, "terms")]);
    const second = await draft(db, "terms");
    const other = await draft(db, "privacy");
    expect(await codeOf(() => release(db, [second], { effectiveAt: SUMMER }))).toBe(REFUSED);
    expect(await codeOf(() => release(db, [other], { effectiveAt: SUMMER }))).toBeNull();
    await db.query(`UPDATE legal_releases SET status = 'withdrawn' WHERE id = $1`, [first]);
    expect(await codeOf(() => release(db, [second], { effectiveAt: SUMMER }))).toBeNull();
  });

  // Needs 0088 on the database itself: two connections cannot share a replayed migration.
  test.skipIf(process.env.PENDING_MIGRATIONS_APPLIED !== "1")("announcing waits for another announcement of the same document", async () => {
    await release(db, [await draft(db, "host-privacy")]);
    const other = new Client({ connectionString });
    await other.connect();
    try {
      await other.query("BEGIN");
      await other.query("SET LOCAL lock_timeout = '300ms'");
      const version = await draft(other, "host-privacy");
      await expect(release(other, [version])).rejects.toMatchObject({ code: "55P03" });
    } finally {
      await other.query("ROLLBACK");
      await other.end();
    }
  });

  // Both connections have to see the draft, so it is committed, and removed again at the end.
  test.skipIf(process.env.PENDING_MIGRATIONS_APPLIED !== "1")("a text cannot change while its version is being released, nor the other way round", async () => {
    const [editor, cleaner] = [new Client({ connectionString }), new Client({ connectionString })];
    await Promise.all([editor.connect(), cleaner.connect()]);
    const version = await draft(cleaner, "terms");
    const edit = () => editor.query(`UPDATE legal_texts SET markdown = 'x' WHERE version_id = $1`, [version]);
    try {
      await editor.query("SET lock_timeout = '300ms'");
      await db.query("SET LOCAL lock_timeout = '300ms'");
      await db.query("SAVEPOINT unreleased");
      await release(db, [version]);
      await expect(edit()).rejects.toMatchObject({ code: "55P03" });
      await expect(editor.query(`DELETE FROM legal_texts WHERE version_id = $1`, [version])).rejects.toMatchObject({ code: "55P03" });
      await db.query("ROLLBACK TO SAVEPOINT unreleased");

      await editor.query("BEGIN");
      await edit();
      expect(await codeOf(() => release(db, [version]))).toBe("55P03");
    } finally {
      await editor.query("ROLLBACK");
      await db.query("ROLLBACK");
      await db.query("BEGIN");
      await cleaner.query(`DELETE FROM legal_versions WHERE id = $1`, [version]);
      await Promise.all([editor.end(), cleaner.end()]);
    }
  });

  test("a temporary table with the same name does not switch the locks off", async () => {
    const version = await draft(db, "terms");
    await release(db, [version]);
    const waiting = await draft(db, "terms");
    await db.query("CREATE TEMP TABLE legal_versions (id uuid, release_id uuid, document text) ON COMMIT DROP");
    await db.query("CREATE TEMP TABLE legal_releases (LIKE public.legal_releases) ON COMMIT DROP");
    expect(await refusal(`UPDATE public.legal_texts SET markdown = 'x' WHERE version_id = $1`, [version])).toBe(REFUSED);
    const second = async () => {
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO public.legal_releases (status, change_type, effective_at, announced_at) VALUES ('announced', 'material', $1, now()) RETURNING id`,
        [SUMMER],
      );
      await db.query(`INSERT INTO pg_temp.legal_releases SELECT * FROM public.legal_releases WHERE id = $1`, [rows[0]!.id]);
      await db.query(`UPDATE public.legal_versions SET release_id = $1 WHERE id = $2`, [rows[0]!.id, waiting]);
    };
    expect(await codeOf(second)).toBe(REFUSED);
  });

  test("a new release is announced now, not on a date someone fills in", async () => {
    const announce = (at: string) =>
      refusal(`INSERT INTO legal_releases (status, change_type, effective_at, announced_at) VALUES ('announced', 'material', $1, $2::timestamptz)`, [WINTER, at]);
    expect(await announce("2020-01-01T00:00:00Z")).toBe(REFUSED);
    expect(await announce("2099-01-01T00:00:00Z")).toBe(REFUSED);
  });

  test("a version joins a release only when that release is created", async () => {
    const version = await draft(db, "terms");
    expect(await codeOf(() => release(db, [version], { createdAt: "2026-12-31T12:00:00Z" }))).toBe(REFUSED);
    const id = await release(db, []);
    expect(await refusal(`INSERT INTO legal_versions (document, version, content_hash, release_id) VALUES ('terms', 'direct', $1, $2)`, [HASH, id])).toBe(REFUSED);
  });

  test("a version without an authoritative text, or without a hash, cannot be released", async () => {
    const translation = await draft(db, "terms", undefined, { authoritative: false });
    expect(await codeOf(() => release(db, [translation]))).toBe(REFUSED);
    const unhashed = await draft(db, "terms");
    await db.query(`UPDATE legal_versions SET content_hash = NULL WHERE id = $1`, [unhashed]);
    expect(await codeOf(() => release(db, [unhashed]))).toBe(CHECK);
  });

  test("a release starts at midnight in Amsterdam, in winter and in summer", async () => {
    expect(await codeOf(() => release(db, [], { effectiveAt: WINTER }))).toBeNull();
    expect(await codeOf(() => release(db, [], { effectiveAt: SUMMER }))).toBeNull();
    expect(await codeOf(() => release(db, [], { effectiveAt: "2100-06-30T23:00:00Z" }))).toBe(CHECK);
    expect(await codeOf(() => release(db, [], { effectiveAt: "2100-01-31T12:00:00Z" }))).toBe(CHECK);
  });

  test("a typed release cannot be dated in the past, an untyped one cannot be dated in the future", async () => {
    expect(await codeOf(() => release(db, [], { effectiveAt: PAST, changeType: "material" }))).toBe(REFUSED);
    expect(await codeOf(() => release(db, [], { effectiveAt: PAST, changeType: "editorial" }))).toBe(REFUSED);
    expect(await codeOf(() => release(db, [], { effectiveAt: PAST, changeType: null }))).toBeNull();
    expect(await codeOf(() => release(db, [], { effectiveAt: WINTER, changeType: null }))).toBe(REFUSED);
  });

  test("only an urgent release names a legal ground, and explains itself", async () => {
    const insert = (type: string, ground: string | null, explanation: string | null) =>
      refusal(
        `INSERT INTO legal_releases (status, change_type, urgent_ground, explanation, effective_at, announced_at) VALUES ('announced', $1, $2, $3, $4, now())`,
        [type, ground, explanation, WINTER],
      );
    expect(await insert("urgent", "legal_duty", "A new law.")).toBeNull();
    expect(await insert("urgent", null, "A new law.")).toBe(CHECK);
    expect(await insert("urgent", "legal_duty", null)).toBe(CHECK);
    expect(await insert("material", "sudden_danger", null)).toBe(CHECK);
    expect(await insert("material", null, "A new law.")).toBe(CHECK);
  });

  test("the views never show a draft", async () => {
    const version = await draft(db, "terms");
    const count = async (view: string) => (await db.query(`SELECT 1 FROM ${view} WHERE version_id = $1`, [version])).rows.length;
    expect(await count("legal_published_versions")).toBe(0);
    expect(await count("legal_published_texts")).toBe(0);
    await release(db, [version]);
    expect(await count("legal_published_versions")).toBe(1);
    expect(await count("legal_published_texts")).toBe(1);
  });

  test.each(["ob_system", "ob_web", "ob_business"])("%s reads the views, not the tables", async (role) => {
    await roles();
    const as = (sql: string) =>
      codeOf(async () => {
        await db.query(`SET LOCAL ROLE ${role}`);
        await db.query(sql);
      });
    expect(await as(`SELECT 1 FROM legal_published_versions`)).toBeNull();
    expect(await as(`SELECT 1 FROM legal_published_texts`)).toBeNull();
    expect(await as(`SELECT 1 FROM legal_versions`)).toBe("42501");
    expect(await as(`SELECT 1 FROM legal_texts`)).toBe("42501");
  });

  test("the admin console can write, announce, postpone and withdraw, and never touch what is published", async () => {
    await roles();
    await db.query("SET LOCAL ROLE ob_admin_write");
    const gone = await draft(db, "terms");
    await db.query(`DELETE FROM legal_versions WHERE id = $1`, [gone]);
    const version = await draft(db, "terms");
    await db.query(`UPDATE legal_texts SET markdown = 'Edited' WHERE version_id = $1`, [version]);
    await db.query(`SELECT 1 FROM legal_versions WHERE id = $1 FOR UPDATE`, [version]);
    const id = await release(db, [version]);
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO legal_events (release_id, event, actor, reason, new_effective_at) VALUES ($1, 'announced', 'staff', 'test', $2) RETURNING id`,
      [id, WINTER],
    );
    await db.query(`INSERT INTO legal_notices (event_id, email, documents) VALUES ($1, 'guest@example.test', '{terms}')`, [rows[0]!.id]);
    await db.query(`UPDATE legal_releases SET effective_at = $2 WHERE id = $1`, [id, SUMMER]);

    expect(await refusal(`UPDATE legal_texts SET markdown = 'x' WHERE version_id = $1`, [version])).toBe(REFUSED);
    expect(await refusal(`UPDATE legal_events SET reason = 'x'`)).toBe("42501");
    expect(await refusal(`DELETE FROM legal_notices`)).toBe("42501");
    expect(await refusal(`UPDATE legal_notices SET status = 'sent'`)).toBe("42501");
    expect(await refusal(`UPDATE legal_releases SET change_type = 'editorial' WHERE id = $1`, [id])).toBe("42501");
    await db.query(`UPDATE legal_releases SET status = 'withdrawn' WHERE id = $1`, [id]);
  });

  test("the admin console cannot backdate: only the import publishes without a type of change", async () => {
    await roles();
    const version = await draft(db, "terms");
    await db.query("SET LOCAL ROLE ob_admin_write");
    expect(await codeOf(() => release(db, [version], { effectiveAt: PAST, changeType: null }))).toBe(REFUSED);
  });

  test("the job sends and clears notices, and can't add any", async () => {
    await roles();
    const id = await release(db, [await draft(db, "terms")]);
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO legal_events (release_id, event, actor, reason) VALUES ($1, 'withdrawn', 'staff', 'test') RETURNING id`,
      [id],
    );
    await db.query(`INSERT INTO legal_notices (event_id, email, user_id, documents) VALUES ($1, 'a@example.test', 'u', '{terms}'), ($1, 'b@example.test', 'v', '{terms}')`, [rows[0]!.id]);
    await db.query("SET LOCAL ROLE ob_system");
    await db.query(`UPDATE legal_notices SET status = 'sent', attempted_at = now(), sent_at = now(), message_id = 'm' WHERE event_id = $1`, [rows[0]!.id]);
    await db.query(`UPDATE legal_notices SET email = NULL, user_id = NULL WHERE event_id = $1`, [rows[0]!.id]);
    expect((await db.query(`SELECT document FROM legal_event_versions WHERE event_id = $1`, [rows[0]!.id])).rows).toEqual([{ document: "terms" }]);
    expect(await refusal(`INSERT INTO legal_notices (event_id, email, documents) VALUES ($1, 'c@example.test', '{terms}')`, [rows[0]!.id])).toBe("42501");
  });

  // Needs 0089 on the database itself, like the one for announcing.
  test.skipIf(process.env.PENDING_MIGRATIONS_APPLIED !== "1")("announcing waits for a postponement of the same document", async () => {
    // Without triggers, so that only the postponement can hold the document's lock.
    await db.query("SET LOCAL session_replication_role = replica");
    const id = await release(db, [await draft(db, "privacy")]);
    await db.query("SET LOCAL session_replication_role = origin");
    const other = new Client({ connectionString });
    await other.connect();
    const free = async () => (await other.query(`SELECT pg_try_advisory_xact_lock(hashtext('legal:privacy')) AS free`)).rows[0].free;
    try {
      expect(await free()).toBe(true);
      await db.query(`UPDATE legal_releases SET effective_at = $2 WHERE id = $1`, [id, SUMMER]);
      expect(await free()).toBe(false);
    } finally {
      await other.end();
    }
  });

  test("the same notice is queued once per address", async () => {
    const id = await release(db, [await draft(db, "terms")]);
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO legal_events (release_id, event, actor, reason, new_effective_at) VALUES ($1, 'announced', 'staff', 'test', $2) RETURNING id`,
      [id, WINTER],
    );
    const queue = `INSERT INTO legal_notices (event_id, email, documents) VALUES ($1, 'guest@example.test', '{terms}')`;
    await db.query(queue, [rows[0]!.id]);
    expect(await refusal(queue, [rows[0]!.id])).toBe("23505");
  });

  test("an acceptance cannot be changed or deleted, and keeps its organisation", async () => {
    const org = `test-0088-${crypto.randomUUID()}`;
    await db.query(`INSERT INTO "organization" (id, name, slug, "createdAt") VALUES ($1, 'Org', $1, now())`, [org]);
    await db.query(
      `INSERT INTO org_consent (organization_id, doc_id, signed_by_user_id, signer_full_name, signed_at, content_hash, acceptance_kind)
       VALUES ($1, 'host-agreement@1.12', 'u1', 'Signer', now(), $2, 'signup')`,
      [org, HASH],
    );
    expect(await refusal(`UPDATE org_consent SET signer_full_name = 'x' WHERE organization_id = $1`, [org])).toBe(REFUSED);
    expect(await refusal(`DELETE FROM org_consent WHERE organization_id = $1`, [org])).toBe(REFUSED);
    expect(await refusal(`TRUNCATE org_consent`)).toBe(REFUSED);
    expect(await refusal(`DELETE FROM "organization" WHERE id = $1`, [org])).toBe("23503");
  });
});
