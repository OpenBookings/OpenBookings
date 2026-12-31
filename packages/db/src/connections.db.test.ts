/**
 * The three connections and who a query runs as. Each script runs in its own
 * process, since the URLs are read once, with a pool of one connection:
 * whatever a transaction leaves behind, the next one would see.
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { Client } from "pg";
import { connectionString, describeWithDb } from "./testing/db-harness";

/** The test database, acting as `role`: the app roles have no login there. */
const as = (role: string) => {
  const url = new URL(connectionString!);
  url.searchParams.set("options", `-c role=${role}`);
  return url.toString();
};

function run(script: string, env: Record<string, string> = {}): { out: unknown; err: string } {
  const child = Bun.spawnSync(["bun", "-e", `const db = await import("./src/index.ts"); const out = await (async () => { ${script} })(); console.log(JSON.stringify(out)); process.exit(0);`], {
    cwd: `${import.meta.dir}/..`,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, PGPOOL_MAX: "1", DATABASE_URL: connectionString!, ...env },
  });
  const err = child.stderr.toString();
  if (!child.success) throw new Error(err);
  return { out: JSON.parse(child.stdout.toString()), err };
}

const WHO = `SELECT current_user::text AS role, app.user_id() AS "user", current_setting('app.testing', true) AS testing`;

test("a connection whose rollback fails is dropped, and the first error is the one reported", () => {
  const { out } = run(
    `let released;
     db.getPool().connect = async () => ({
       query: async (sql) => { if (sql === "ROLLBACK") throw new Error("connection lost"); },
       release: (error) => { released = error?.message; },
     });
     const thrown = await db.withTransaction(async () => { throw new Error("first"); }).catch((error) => error.message);
     return { thrown, released };`,
    { DATABASE_URL: "postgres://nobody@127.0.0.1:1/none" },
  );
  expect(out).toEqual({ thrown: "first", released: "connection lost" });
});

describeWithDb("database connections", () => {
  let admin: Client;
  beforeAll(async () => {
    admin = new Client({ connectionString });
    await admin.connect();
  });
  afterAll(async () => {
    await admin.end();
  });

  test("each connection logs in with its own URL", () => {
    const { out } = run(
      `const role = async (pool) => (await pool.query("SELECT current_user::text AS r")).rows[0].r;
       return [await role(db.getPool()), await role(db.getAuthPool()), await role(db.getSystemPool())];`,
      { DATABASE_URL: as("ob_app"), AUTH_DATABASE_URL: as("ob_auth"), SYSTEM_DATABASE_URL: as("ob_system") },
    );
    expect(out).toEqual(["ob_app", "ob_auth", "ob_system"]);
  });

  test("without their own URL, sign-in and system work share the app's pool, and production says so once", () => {
    const script = `return [db.getAuthPool() === db.getPool(), db.getSystemPool() === db.getPool(), db.getSystemPool() === db.getPool()];`;
    const production = run(script, { NODE_ENV: "production" });
    expect(production.out).toEqual([true, true, true]);
    expect(production.err.match(/SYSTEM_DATABASE_URL is not set/g)).toHaveLength(1);
    expect(production.err.match(/AUTH_DATABASE_URL is not set/g)).toHaveLength(1);
    expect(run(script, { NODE_ENV: "development" }).err).not.toContain("is not set");
  });

  test("a user's identity ends with their transaction, also when it fails", () => {
    const { out } = run(
      `const who = async (tx) => (await tx.query(${JSON.stringify(WHO)})).rows[0].user;
       const seen = [await db.withUser("guest-a", who), await who(db.getPool()), await db.withUser("guest-b", who)];
       await db.withUser("guest-a", async (tx) => { await tx.query("SELECT 1/0"); }).catch(() => {});
       seen.push(await who(db.getPool()), await db.withUser(null, who));
       seen.push(await who(db.userDb("guest-b")), await who(db.getPool()));
       return seen;`,
    );
    expect(out).toEqual(["guest-a", null, "guest-b", null, null, "guest-b", null]);
  });

  test("withUser passes testing mode on", () => {
    const script = `return (await db.withUser("a", (tx) => tx.query(${JSON.stringify(WHO)}))).rows[0].testing;`;
    expect(run(script).out).toBe("off");
    expect(run(script, { TESTING: "true", STRIPE_SECRET_KEY: "sk_test_x" }).out).toBe("on");
  });
});
