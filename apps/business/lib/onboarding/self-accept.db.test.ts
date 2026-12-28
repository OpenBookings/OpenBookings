import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { Client } from "pg";
import type { Queryable } from "@openbookings/db";
import { AGREEMENT, NEWER_AGREEMENT } from "@/lib/onboarding/example-agreement";
import { applyPendingMigrations } from "@openbookings/db/testing";
import { recordSelfAcceptance } from "./self-accept";

const connectionString = process.env.DATABASE_URL;
const describeWithDb = connectionString ? describe : describe.skip;

const company = {
  legalName: "Self Accept Hotels B.V.",
  vatNumber: "NL859371246B01",
  registrationNumber: "71920384",
  tin: "123456782",
  registeredAddress: { line1: "Herengracht 214", postalCode: "1016 BS", city: "Amsterdam", countryCode: "NL" },
  fullName: "Jane de Vries",
  roleTitle: "General manager",
};
const input = (userId: string) => ({
  userId,
  email: `${userId}@example.test`,
  ip: "203.0.113.7",
  now: new Date("2026-12-12T09:00:00.000Z"),
  agreement: AGREEMENT,
  version: AGREEMENT.version,
});

describeWithDb("recordSelfAcceptance against Postgres", () => {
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

  let statements: string[];
  const transaction = async <T>(fn: (tx: Queryable) => Promise<T>): Promise<T> => {
    statements = [];
    await db.query("SAVEPOINT accept");
    const tx: Queryable = {
      query: async (text: string, values?: unknown[]) => {
        statements.push(text.replace(/\s+/g, " ").trim());
        return db.query(text, values);
      },
    } as Queryable;
    const result = await fn(tx);
    await db.query("RELEASE SAVEPOINT accept");
    return result;
  };

  const host = async (stepData: object, completed = ["company"]) => {
    const id = `self-${crypto.randomUUID()}`;
    await db.query(
      `INSERT INTO "user" (id, name, email, "emailVerified", account_type) VALUES ($1, 'Jane', $2, true, 'business')`,
      [id, `${id}@example.test`],
    );
    await db.query(`INSERT INTO host_onboarding (user_id, completed_steps, step_data) VALUES ($1, $2, $3)`, [
      id,
      completed,
      JSON.stringify(stepData),
    ]);
    return id;
  };
  const acceptanceOf = async (userId: string) =>
    (await db.query(`SELECT step_data #> '{legal-n-boring,hostAgreement}' AS a FROM host_onboarding WHERE user_id = $1`, [userId]))
      .rows[0].a;

  test("reads the row under its lock first, then records the acceptance naming the company it read", async () => {
    const userId = await host({ company });
    const outcome = await recordSelfAcceptance(transaction, input(userId));
    expect(outcome.kind).toBe("signed");
    expect(statements[0]).toMatch(/^SELECT step_data, completed_steps FROM host_onboarding WHERE user_id = \$1 FOR UPDATE$/);
    const a = await acceptanceOf(userId);
    expect(a.docId).toBe(AGREEMENT.docId);
    expect(a.version).toBe(AGREEMENT.version);
    expect(a.legalCompanyName).toBe("Self Accept Hotels B.V.");
    expect(a.signerIp).toBe("203.0.113.7");
  });

  test("a second acceptance of the same version changes nothing", async () => {
    const userId = await host({ company });
    const first = await recordSelfAcceptance(transaction, input(userId));
    const again = await recordSelfAcceptance(transaction, { ...input(userId), ip: "198.51.100.1", now: new Date("2026-12-13T09:00:00.000Z") });
    expect(again).toEqual({ kind: "already-signed", signedAt: first.kind === "signed" ? first.record.signedAt : "" });
    expect((await acceptanceOf(userId)).signerIp).toBe("203.0.113.7");
  });

  test("refuses until the company step is done, and records nothing", async () => {
    const userId = await host({ company: { legalName: "Half BV" } }, []);
    expect(await recordSelfAcceptance(transaction, input(userId))).toEqual({ kind: "company-incomplete" });
    expect(await acceptanceOf(userId)).toBeNull();
  });

  test("refuses when there is no agreement text to link", async () => {
    const userId = await host({ company });
    expect(await recordSelfAcceptance(transaction, { ...input(userId), agreement: null })).toEqual({ kind: "unavailable" });
    expect(await acceptanceOf(userId)).toBeNull();
  });

  test("a version that is no longer in force is refused, and nothing is recorded", async () => {
    const userId = await host({ company });
    expect(await recordSelfAcceptance(transaction, { ...input(userId), agreement: NEWER_AGREEMENT })).toEqual({ kind: "outdated" });
    expect(await acceptanceOf(userId)).toBeNull();
  });
});
