import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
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

const connectionType = process.env.ENV_TYPE;

const connectionString =
  connectionType === "dev"
    ? process.env.DEV_DATABASE_URL
    : process.env.DATABASE_URL;

declare global {
  // eslint-disable-next-line no-var
  var __pgPool: Pool | null | undefined;
}

/**
 * Per-process connection ceiling. Every Next.js server instance and every
 * support-bot container opens its own pool of this size, *plus* a second pool
 * of Better Auth's own (see packages/auth/src/server.ts), so the number
 * Postgres sees is `instances × (this + betterAuthMax)`. Tunable without a
 * code change so the ceiling can be lowered when instance count goes up.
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

function createPool(): Pool | null {
  if (!connectionString) return null;

  // TLS is the connection string's business (Neon puts `sslmode=require` in
  // the URL it issues), but a production URL without it is a silent downgrade
  // to plaintext across the public internet, so say so loudly at boot.
  if (
    process.env.NODE_ENV === "production" &&
    !/[?&]sslmode=/.test(connectionString) &&
    !/[?&]ssl=true/.test(connectionString)
  ) {
    console.error(
      "[db] DATABASE_URL specifies no sslmode — the connection may be unencrypted. Append `?sslmode=require`.",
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

const pool: Pool | null = globalThis.__pgPool ?? createPool();
if (process.env.NODE_ENV !== "production") {
  globalThis.__pgPool = pool;
}

/** Get the shared Postgres pool. Throws if DATABASE_URL is not set. */
export function getPool(): Pool {
  if (!pool) {
    throw new Error("Postgres not configured: set DATABASE_URL");
  }
  return pool;
}

/**
 * Run `fn` inside a single BEGIN/COMMIT transaction on one connection.
 * Rolls back on any throw. Neon's pooler runs in transaction mode, so all
 * statements inside see one consistent connection.
 */
export async function withTransaction<T>(
  fn: (client: import("pg").PoolClient) => Promise<T>
): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // surface the original error, not the rollback failure
    }
    throw err;
  } finally {
    client.release();
  }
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
