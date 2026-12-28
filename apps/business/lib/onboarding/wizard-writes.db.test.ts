import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { Client } from "pg";
import type { Queryable } from "@openbookings/db";
import { HOST_AGREEMENT_DOC_ID, HOST_AGREEMENT_VERSION } from "@openbookings/authz/host-agreement";
import { applyPendingMigrations } from "@openbookings/db/testing";
import { LOCKED_MESSAGE, writeCompanyStep } from "./wizard-writes";

const connectionString = process.env.DATABASE_URL;
const describeWithDb = connectionString ? describe : describe.skip;

const company = {
  legalName: "Lock Test Hotels BV",
  vatNumber: "NL859371246B01",
  fullName: "Gina Manager",
  roleTitle: "General manager",
};
const acceptance = {
  signedAt: "2026-12-11T10:00:00.000Z",
  signerIp: "198.51.100.9",
  docId: HOST_AGREEMENT_DOC_ID,
  version: HOST_AGREEMENT_VERSION,
  documentUrl: "/legal/host-agreement/v/x",
  signerName: "Dirk Director",
  signerRole: "Director",
  signerEmail: "dirk@example.test",
  signedVia: "link",
  legalCompanyName: "Lock Test Hotels BV",
};

describeWithDb("writeCompanyStep against Postgres", () => {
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
  afterEach(() => db.query("ROLLBACK"));

  /** Every statement the write runs, in order, on the transaction it was given. */
  let statements: string[];
  const transaction = async <T>(fn: (tx: Queryable) => Promise<T>): Promise<T> => {
    statements = [];
    await db.query("SAVEPOINT write");
    const tx: Queryable = {
      query: async (text: string, values?: unknown[]) => {
        statements.push(text.replace(/\s+/g, " ").trim());
        return db.query(text, values);
      },
    } as Queryable;
    const result = await fn(tx);
    await db.query("RELEASE SAVEPOINT write");
    return result;
  };

  const host = async (stepData: object) => {
    const id = `lock-${crypto.randomUUID()}`;
    await db.query(
      `INSERT INTO "user" (id, name, email, "emailVerified", account_type) VALUES ($1, 'Gina', $2, true, 'business')`,
      [id, `${id}@example.test`],
    );
    await db.query(`INSERT INTO host_onboarding (user_id, completed_steps, step_data) VALUES ($1, $2, $3)`, [
      id,
      ["company"],
      JSON.stringify(stepData),
    ]);
    return id;
  };
  const companyOf = async (userId: string) =>
    (await db.query(`SELECT step_data->'company' AS company FROM host_onboarding WHERE user_id = $1`, [userId])).rows[0]
      .company;

  test("an acceptance in the row refuses a rename, however late it landed", async () => {
    // The caller read nothing first: the acceptance a signer wrote a moment
    // ago is in the row the write locks, and that is what decides.
    const userId = await host({ company, "legal-n-boring": { hostAgreement: acceptance } });
    const result = await writeCompanyStep(transaction, userId, { legalName: "Renamed BV" }, false);
    expect(result).toEqual({ ok: false, locked: { legalName: LOCKED_MESSAGE } });
    expect((await companyOf(userId)).legalName).toBe("Lock Test Hotels BV");
  });

  test("the check reads the row under its lock, in the same transaction as the write", async () => {
    const userId = await host({ company });
    expect(await writeCompanyStep(transaction, userId, { legalName: "Renamed BV" }, false)).toEqual({ ok: true });
    expect(statements[0]).toMatch(/^SELECT step_data FROM host_onboarding WHERE user_id = \$1 FOR UPDATE$/);
    expect(statements[1]).toStartWith("INSERT INTO host_onboarding");
    expect((await companyOf(userId)).legalName).toBe("Renamed BV");
  });

  test("fields the agreement doesn't name still save after acceptance", async () => {
    const userId = await host({ company, "legal-n-boring": { hostAgreement: acceptance } });
    expect(await writeCompanyStep(transaction, userId, { vatNumber: "NL000099998B57" }, false)).toEqual({ ok: true });
    expect((await companyOf(userId)).vatNumber).toBe("NL000099998B57");
  });

  test("a first save creates the row", async () => {
    const id = `lock-${crypto.randomUUID()}`;
    await db.query(
      `INSERT INTO "user" (id, name, email, "emailVerified", account_type) VALUES ($1, 'Gina', $2, true, 'business')`,
      [id, `${id}@example.test`],
    );
    expect(await writeCompanyStep(transaction, id, {}, false)).toEqual({ ok: true });
    expect(await companyOf(id)).toEqual({});
  });
});
