import { isTestingMode } from "@openbookings/mode";
import { Pool, type PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Queryable } from "./reservation-policy";
import * as schema from "./schema";

export { schema };
export * from "./schema";
export * from "./support";
export * from "./support-bot-turns";
export * from "./support-tickets";
export * from "./consent";
export * from "./host-retention";
export * from "./booking-events";
export * from "./outside-refunds";
export * from "./booking-reference";
export * from "./deleted-users";
export * from "./rate-open-nights";
export type { VatTreatment } from "./billing-types";
export { sql } from "drizzle-orm";

const connectionString =
  process.env.ENV_TYPE === "dev" ? process.env.DEV_DATABASE_URL : process.env.DATABASE_URL;

declare global {
  // eslint-disable-next-line no-var
  var __pgPools: Map<string, Pool> | undefined;
}

/**
 * Connection ceiling of one pool. A process has one pool per database URL it
 * uses (see `poolFor`), *plus* Better Auth's own (packages/auth/src/shared.ts);
 * packages/db/README.md adds them up. Tunable without a code change so the
 * ceiling can be lowered when instance count goes up.
 */
const POOL_MAX = Number(process.env.PGPOOL_MAX) || 10;

/**
 * Server-side caps, applied to every session the pool hands out.
 *
 * Without `statement_timeout` a single pathological query (an unbounded
 * ST_DWithin sweep, a lock wait) holds its connection until the client gives
 * up, and ten of them exhaust the pool for the whole instance.
 * `idle_in_transaction_session_timeout` covers the other direction: a request
 * that throws between BEGIN and COMMIT would otherwise pin a connection *and*
 * hold its locks indefinitely.
 */
const STATEMENT_TIMEOUT_MS = Number(process.env.PG_STATEMENT_TIMEOUT_MS) || 15_000;
const IDLE_TX_TIMEOUT_MS = Number(process.env.PG_IDLE_TX_TIMEOUT_MS) || 15_000;

/**
 * How long an unused connection stays in the pool before it is closed.
 *
 * A fresh connection to Neon is not cheap from here: TLS and SCRAM through
 * Neon's proxy, often a new server backend behind the pooler, and PostGIS
 * loading into that backend on first use (~80ms on its own). Production traces put it at 100–900ms when
 * the compute is already awake. At pg's default of 10s, a low-traffic site
 * reaps every connection between page views, so nearly every request pays that
 * again — Sentry flagged it as an N+1 on `pg-pool.connect`
 * (OPENBOOKINGS-GUESTS-A).
 *
 * Four minutes keeps a browsing session on warm connections while still
 * closing them before Neon's 5-minute scale-to-zero, so an idle pool never
 * outlives the compute it points at. Holding idle clients is cheap on the
 * `-pooler` endpoint, which accepts thousands of client connections and does
 * not tie a Postgres backend to an idle one.
 *
 * Deliberately no `min`: a pool that never drains would hold connections
 * forever, which on the Free plan risks keeping the compute from ever scaling
 * to zero.
 */
const IDLE_TIMEOUT_MS = Number(process.env.PGPOOL_IDLE_TIMEOUT_MS) || 240_000;

function createPool(connectionString: string): Pool {
  // TLS is the connection string's business (Neon puts `sslmode=require` in
  // the URL it issues), but a production URL without it is a silent downgrade
  // to plaintext across the public internet, so say so loudly at boot.
  if (
    process.env.NODE_ENV === "production" &&
    !/[?&]sslmode=/.test(connectionString) &&
    !/[?&]ssl=true/.test(connectionString)
  ) {
    console.error(
      "[db] a database URL specifies no sslmode — the connection may be unencrypted. Append `?sslmode=require`.",
    );
  }

  const pool = new Pool({
    connectionString,
    max: POOL_MAX,
    idleTimeoutMillis: IDLE_TIMEOUT_MS,
    connectionTimeoutMillis: 10000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10000,
    statement_timeout: STATEMENT_TIMEOUT_MS,
    idle_in_transaction_session_timeout: IDLE_TX_TIMEOUT_MS,
    // Shows up in pg_stat_activity, so a connection leak can be traced back
    // to the service that opened it rather than to "node".
    application_name: process.env.K_SERVICE ?? process.env.SERVICE_NAME ?? "openbookings",
  });

  // Mandatory, not defensive: `Pool` is an EventEmitter, and an idle client
  // dropped by the server (Neon scale-to-zero, a failover, an idle reap)
  // emits 'error'. An EventEmitter with no 'error' listener rethrows as an
  // uncaught exception, which takes the whole process down — a routine
  // backend blip becomes an outage. pg removes the broken client from the
  // pool itself; there is nothing to do here but record it.
  pool.on("error", (err) => {
    console.error("[db] idle client error (connection discarded):", err);
  });

  return pool;
}

const pools = globalThis.__pgPools ?? new Map<string, Pool>();
if (process.env.NODE_ENV !== "production") {
  globalThis.__pgPools = pools;
}

/** One pool per URL: connections with the same URL share it. */
function poolFor(url: string | undefined): Pool {
  if (!url) throw new Error("Postgres not configured: set DATABASE_URL");
  let pool = pools.get(url);
  if (!pool) pools.set(url, (pool = createPool(url)));
  return pool;
}

const warned = new Set<string>();

/** The URL of a connection of its own, or DATABASE_URL while it has none. */
function urlOrFallback(name: "AUTH_DATABASE_URL" | "SYSTEM_DATABASE_URL"): string | undefined {
  // ENV_TYPE=dev puts everything on the development database.
  if (process.env.ENV_TYPE === "dev") return connectionString;
  const url = process.env[name];
  if (url) return url;
  if (process.env.NODE_ENV === "production" && !warned.has(name)) {
    warned.add(name);
    console.warn(`[db] ${name} is not set: using DATABASE_URL.`);
  }
  return connectionString;
}

/** The app's own connection. Throws if DATABASE_URL is not set. */
export function getPool(): Pool {
  return poolFor(connectionString);
}

/** Reads the login tables (ob_auth), for what decides whether someone is signed in. */
export function getAuthPool(): Pool {
  return poolFor(urlOrFallback("AUTH_DATABASE_URL"));
}

/**
 * Bypasses row-level security (ob_system). For work with no signed-in user
 * (webhooks, crons, mail), or that must cross users: the check in the code is
 * then the only guard.
 */
export function getSystemPool(): Pool {
  return poolFor(urlOrFallback("SYSTEM_DATABASE_URL"));
}

/**
 * Run `fn` inside a single BEGIN/COMMIT transaction on one connection.
 * Rolls back on any throw. Neon's pooler runs in transaction mode, so all
 * statements inside see one consistent connection.
 */
async function transactionOn<T>(pool: Pool, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  let broken: Error | undefined;
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      // Surface the original error, but never hand on a connection that may
      // still be inside this transaction, with this user's identity.
      broken = rollbackError as Error;
    }
    throw err;
  } finally {
    client.release(broken);
  }
}

export function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  return transactionOn(getPool(), fn);
}

/** As withTransaction, on getSystemPool: bypasses row-level security. */
export function withSystemTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  return transactionOn(getSystemPool(), fn);
}

/**
 * One transaction as this user: row-level security shows it only their rows.
 * `null` is signed out: public rows only. The id comes from a verified
 * session, never from request input.
 *
 * It is one connection: no Promise.all over `tx`, and no Stripe, mail or
 * storage call inside (an idle transaction is killed after 15 seconds).
 */
export function withUser<T>(userId: string | null, fn: (tx: PoolClient) => Promise<T>): Promise<T> {
  return transactionOn(getPool(), async (tx) => {
    // `true`: for this transaction only. The Neon pooler shares connections,
    // so a session-wide setting would reach another visitor's request.
    await tx.query(`SELECT set_config('app.user_id', $1, true), set_config('app.testing', $2, true)`, [
      userId ?? "",
      isTestingMode() ? "on" : "off",
    ]);
    return fn(tx);
  });
}

/** Runs each query in its own withUser transaction. Group a page's reads in one withUser where that is easy. */
export function userDb(userId: string | null): Queryable {
  return { query: (text, values) => withUser(userId, (tx) => tx.query(text, values)) };
}

/** Run a query on getAuthPool and return rows. */
export async function authQuery<T = unknown>(text: string, values?: unknown[]): Promise<T[]> {
  return (await getAuthPool().query(text, values)).rows as T[];
}

/** Run a query on getSystemPool and return rows. */
export async function systemQuery<T = unknown>(text: string, values?: unknown[]): Promise<T[]> {
  return (await getSystemPool().query(text, values)).rows as T[];
}

/** Run a parameterized query and return rows. */
export async function query<T = unknown>(
  text: string,
  values?: unknown[]
): Promise<T[]> {
  const client = getPool();
  const result = await client.query(text, values);
  return (result.rows ?? []) as T[];
}

/** Run a query and return the first row, or null. */
export async function queryOne<T = unknown>(
  text: string,
  values?: unknown[]
): Promise<T | null> {
  const rows = await query<T>(text, values);
  return rows[0] ?? null;
}

declare global {
  // eslint-disable-next-line no-var
  var __drizzleDb: ReturnType<typeof drizzle> | null | undefined;
}

/** Module-level cache, so production gets one instance too (see getDb). */
let drizzleDb: ReturnType<typeof drizzle> | null = null;

/**
 * Get the shared Drizzle client. Throws if DATABASE_URL is not set.
 *
 * Memoized in every environment. It used to be cached only outside
 * production, so each call on a live server built a fresh wrapper — same
 * underlying pool, so never a connection leak, but a per-request allocation
 * that bought nothing.
 */
export function getDb() {
  if (globalThis.__drizzleDb) return globalThis.__drizzleDb;
  if (drizzleDb) return drizzleDb;
  const instance = drizzle({ client: getPool() });
  drizzleDb = instance;
  if (process.env.NODE_ENV !== "production") {
    globalThis.__drizzleDb = instance;
  }
  return instance;
}
export * from "./reservation-policy";
export * from "./availability";
export * from "./booking-intents";
export * from "./stripe-ledger";
// The Privacy Policy states it, so the guest app's legal test reads it here.
export { APP_GUEST_NAME_RETENTION_DAYS } from "@openbookings/apps-contract";
