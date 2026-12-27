import { BUSINESS_URL, hostOf, WEB_URL } from "@openbookings/site-config";
import { APIError, type User, type Session } from "better-auth";
import { Pool, type PoolClient } from "pg";
import { z } from "zod";
import { MAGIC_LINK_EXPIRES_IN_MINUTES } from "./magic-link-confirm";
import { MAX_NAME_LENGTH } from "./names";

/**
 * Shared building blocks for the two Better Auth instances. This module is
 * server-only in spirit; it is imported by `guest.ts` and `host.ts`, never
 * by client code. (A literal `import "server-only"` breaks bun test and the
 * middleware bundle, so the guard is a runtime check instead.)
 */
if (typeof window !== "undefined") {
  throw new Error("@openbookings/auth server modules must not be bundled for the browser");
}

/** Config both factories share. Cookie prefix is required — see env.ts. */
export type BaseAuthConfig = {
  baseURL: string;
  secret: string;
  databaseUrl: string;
  sendMagicLink: (email: string, url: string) => Promise<void>;
  /**
   * Cookie namespace for this instance ("ob-guest" / "ob-host"). Required and
   * sourced from validated env — a shared or defaulted prefix would put both
   * apps' sessions in the same cookies and collapse the host/guest boundary.
   */
  cookiePrefix: string;
  trustedOrigins?: string[];
};

/** Which portal a given account_type belongs to. */
export const PORTAL_BY_ACCOUNT_TYPE: Record<string, "guest" | "host"> = {
  private: "guest",
  business: "host",
};

export function portalForAccountType(
  accountType: string,
): "guest" | "host" | undefined {
  return PORTAL_BY_ACCOUNT_TYPE[accountType];
}

/**
 * True when a user with `actual` account_type may sign in on an app that
 * requires `required`. NULL/missing account_type is rejected — a missing
 * value means the row predates enforcement and needs manual review, not
 * silent access.
 */
export function isAccountTypeAllowed(
  required: string,
  actual: string | null | undefined,
): boolean {
  return actual === required;
}

/** Message shown when an account tries to sign in on the wrong app. */
export function accountTypeMismatchMessage(required: string): string {
  return required === "business"
    ? `This account is not a business account. Please sign in at ${hostOf(WEB_URL)} instead.`
    : `This is a business account. Please sign in at ${hostOf(BUSINESS_URL)} instead.`;
}

/**
 * Message shown when a signup collides with an existing account of the other
 * type. Unique email is load-bearing (one email = one account, host or
 * guest); surfacing which type exists leaks account existence — accepted
 * tradeoff for a marketplace, better than a raw Postgres error.
 */
export function emailCollisionMessage(required: string): string {
  return required === "business"
    ? "This email is already registered as a guest account. Please use a different address for your host account."
    : "This email is already registered as a host account. Please use a different address for your guest account.";
}

type SessionResult<
  U extends Record<string, unknown>,
  S extends Record<string, unknown>,
> = { user: U; session: S } | null | undefined;

/**
 * Per-request gate: the session-creation hook fires once, but an
 * already-issued cookie presented to the other app must be re-checked on
 * every read. Returns the session only when both the user's account_type and
 * the session's portal stamp match this app; anything else — including a
 * portal stamp from the other app on a session row — resolves to null so
 * callers treat the request as unauthenticated.
 *
 * A NULL portal is tolerated (sessions created before the portal column
 * existed); account_type remains the primary gate for those until they
 * expire.
 */
export function sessionForApp<
  U extends { account_type?: string | null },
  S extends { portal?: string | null },
>(
  result: SessionResult<U & Record<string, unknown>, S & Record<string, unknown>>,
  requiredAccountType: string,
): { user: U & Record<string, unknown>; session: S & Record<string, unknown> } | null {
  if (!result) return null;
  if (!isAccountTypeAllowed(requiredAccountType, result.user.account_type)) {
    return null;
  }
  const expectedPortal = portalForAccountType(requiredAccountType);
  const portal = result.session.portal;
  if (portal != null && portal !== expectedPortal) return null;
  return result;
}

/**
 * Full cookie names this instance sets, for middleware that needs to expire
 * them on an account-type mismatch. Mirrors better-auth's naming: in
 * production the four core cookies carry the browser-enforced __Host- prefix
 * (see `advancedConfig`), in dev they are `${prefix}.${name}`.
 */
export function sessionCookieNames(
  cookiePrefix: string,
  secure: boolean,
): string[] {
  const core = ["session_token", "session_data", "account_data", "dont_remember"];
  return core.map((name) =>
    secure ? `__Host-${cookiePrefix}.${name}` : `${cookiePrefix}.${name}`,
  );
}

/**
 * Headers Better Auth reads, in order, to resolve the client IP used for rate
 * limiting and session tracking. The first header that is present AND parses
 * to a single trustworthy address wins.
 *
 * `cf-connecting-ip` is a single address written by Cloudflare, so it resolves
 * without `advanced.ipAddress.trustedProxies`. The `x-forwarded-for` chain
 * behind Cloudflare -> Scaleway has 2+ hops, and Better Auth refuses to
 * resolve a multi-hop chain because its leftmost token is client-spoofable —
 * which is why IP resolution returned null and every request collapsed into
 * one shared per-path rate-limit bucket.
 *
 * `x-forwarded-for` is kept as a fallback so moving back to a platform whose
 * load balancer sets XFF but not `cf-connecting-ip` (e.g. a GCP LB in front of
 * Cloud Run) degrades to single-hop parsing instead of silently regressing to
 * the shared bucket.
 *
 * NOTE: this only tells Better Auth which header to believe; it does not make
 * the header trustworthy. It is sound only while the origin cannot be reached
 * except through Cloudflare. If the container URL is publicly reachable, any
 * client can set `cf-connecting-ip` per request and choose its own rate-limit
 * bucket, which is worse than no resolution at all.
 */
export const IP_ADDRESS_HEADERS: string[] = [
  "cf-connecting-ip",
  "x-forwarded-for",
];

/**
 * Better Auth's pool, separate from the one in @openbookings/db because Better
 * Auth wants to own its own client. That means each app process holds two
 * pools against the same database, so this one is capped and timed out the
 * same way — see packages/db/src/index.ts for the connection arithmetic.
 *
 * Both factories (guest and host) build their pool through here, so the two
 * instances in a process share these limits rather than each opening an
 * uncapped pool.
 */
export function createAuthPool(connectionString: string): Pool {
  const pool = new Pool({
    connectionString,
    max: Number(process.env.AUTH_PGPOOL_MAX) || 5,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
    statement_timeout: Number(process.env.PG_STATEMENT_TIMEOUT_MS) || 15_000,
    idle_in_transaction_session_timeout: Number(process.env.PG_IDLE_TX_TIMEOUT_MS) || 15_000,
    application_name: "openbookings-auth",
  });

  // Without this listener, an idle client dropped by the server (Neon
  // scale-to-zero, a failover) emits 'error' on an EventEmitter that has no
  // handler, which Node escalates to an uncaught exception and the process
  // dies. Signing in is not worth a restart loop.
  pool.on("error", (err) => {
    console.error("[auth] idle client error (connection discarded):", err);
  });

  retryTerminatedConnect(pool);
  return pool;
}

/**
 * Give a connection that the server drops mid-handshake one more attempt.
 *
 * The first request after both the container and Neon have scaled to zero
 * opens a fresh connection through the pooler while the compute is still
 * waking, and that socket is sometimes closed before the handshake finishes
 * (OPENBOOKINGS-BUSINESS-1Q, OPENBOOKINGS-GUESTS-16 — failed /login and
 * /api/auth hits seconds after a cold start). The second attempt finds the
 * compute up.
 *
 * Only `connect` is retried: no SQL has been sent at that point, so it is safe
 * for every caller. A query cut off mid-flight is not retried, because it may
 * already have committed. `pool.query` acquires its client through
 * `this.connect`, so patching the instance covers Better Auth's own queries
 * (Kysely calls `connect()`) and the raw `pool.query` calls in host.ts alike.
 */
function retryTerminatedConnect(pool: Pool): void {
  const connect = pool.connect.bind(pool) as () => Promise<PoolClient>;

  const connectWithRetry = async (): Promise<PoolClient> => {
    try {
      return await connect();
    } catch (err) {
      if (!(err instanceof Error) || err.message !== "Connection terminated unexpectedly") {
        throw err;
      }
      console.warn("[auth] connection terminated during connect; retrying once");
      return connect();
    }
  };

  pool.connect = ((
    callback?: (err: Error | undefined, client?: PoolClient, done?: (release?: Error | boolean) => void) => void,
  ) => {
    if (!callback) return connectWithRetry();
    connectWithRetry().then(
      (client) => callback(undefined, client, client.release),
      (err: Error) => callback(err),
    );
  }) as Pool["connect"];
}

/**
 * Cookie isolation between the guest and host apps, plus client-IP resolution.
 *
 * - Distinct `cookiePrefix` per instance, no default.
 * - `crossSubDomainCookies` disabled — a Domain=.openbookings.co cookie would
 *   be sent to both apps.
 * - In production the four core cookies are named with the __Host- prefix,
 *   which the browser only accepts with Secure, Path=/, and no Domain
 *   attribute (better-call enforces those at serialization). better-auth's
 *   automatic __Secure- prefix is turned off so names don't double-prefix;
 *   `defaultCookieAttributes.secure` keeps Secure on any non-core cookie a
 *   plugin creates (OAuth state etc.).
 * - `ipAddress.ipAddressHeaders` tells Better Auth which header to believe for
 *   the client IP (see IP_ADDRESS_HEADERS). Without it every request shares
 *   one rate-limit bucket, so it must be set on BOTH instances, not just one.
 */
export function advancedConfig(cookiePrefix: string, secure: boolean) {
  if (!secure) {
    return {
      cookiePrefix,
      crossSubDomainCookies: { enabled: false as const },
      ipAddress: { ipAddressHeaders: IP_ADDRESS_HEADERS },
    };
  }
  const hostNamed = (name: string) => ({
    name: `__Host-${cookiePrefix}.${name}`,
    attributes: { secure: true },
  });
  return {
    cookiePrefix,
    crossSubDomainCookies: { enabled: false as const },
    ipAddress: { ipAddressHeaders: IP_ADDRESS_HEADERS },
    useSecureCookies: false,
    defaultCookieAttributes: { secure: true },
    cookies: {
      session_token: hostNamed("session_token"),
      session_data: hostNamed("session_data"),
      account_data: hostNamed("account_data"),
      dont_remember: hostNamed("dont_remember"),
    },
  };
}

/**
 * Builds the databaseHooks that enforce account_type separation. Better Auth
 * runs `session.create.before` for every sign-in method — password, magic
 * link, and OAuth callbacks — so this is the single enforcement point at
 * session creation; `sessionForApp` re-checks on every read. The hook also
 * stamps the session row with the portal it was created for.
 * Exported (with an injectable lookup) so tests exercise the exact hooks the
 * apps run.
 */
export function buildAccountTypeHooks(
  accountType: string,
  getAccountType: (userId: string) => Promise<string | null | undefined>,
  /**
   * When provided, signup is rejected with a clear collision message if the
   * email already belongs to a user (of either type — same-type duplicates
   * are a sign-in, not a signup, so any hit here is a collision). The unique
   * constraint on user.email still backs this against races; the hook exists
   * so the failure surfaces as copy, not a raw Postgres error.
   */
  getUserIdByEmail?: (email: string) => Promise<string | null | undefined>,
) {
  return {
    user: {
      create: {
        before: async (user: User & Record<string, unknown>) => {
          if (getUserIdByEmail && typeof user.email === "string") {
            const existing = await getUserIdByEmail(user.email);
            if (existing) {
              throw new APIError("UNPROCESSABLE_ENTITY", {
                message: emailCollisionMessage(accountType),
              });
            }
          }
          return { data: { ...user, account_type: accountType } };
        },
      },
    },
    session: {
      create: {
        before: async (session: Session & Record<string, unknown>) => {
          const actual = await getAccountType(session.userId);
          if (!isAccountTypeAllowed(accountType, actual)) {
            throw new APIError("FORBIDDEN", {
              message: accountTypeMismatchMessage(accountType),
            });
          }
          return {
            data: { ...session, portal: portalForAccountType(accountType) },
          };
        },
      },
    },
  };
}

/** Refused at sign-in for a deleted account (see accountTypeHooksForPool). */
export const DELETED_ACCOUNT_MESSAGE = "This account has been deleted.";

/** account_type hooks wired to a live pg pool. */
export function accountTypeHooksForPool(pool: Pool, accountType: string) {
  return buildAccountTypeHooks(
    accountType,
    async (userId) => {
      const result = await pool.query<{ account_type: string | null; deleted: boolean }>(
        `SELECT account_type, deleted_at IS NOT NULL AS deleted FROM "user" WHERE id = $1`,
        [userId],
      );
      // A deleted guest's tombstone (0065) never gets a session. It has no
      // sign-in method and an undeliverable address; this is the backstop.
      if (result.rows[0]?.deleted) {
        throw new APIError("FORBIDDEN", { message: DELETED_ACCOUNT_MESSAGE });
      }
      return result.rows[0]?.account_type;
    },
    async (email) => {
      const result = await pool.query<{ id: string }>(
        `SELECT id FROM "user" WHERE email = $1`,
        [email],
      );
      return result.rows[0]?.id;
    },
  );
}

/**
 * Implicit (sign-in-time) account linking is off on the host instance: with
 * hard email exclusivity, an OAuth sign-in on the wrong portal must fail
 * outright instead of Better Auth quietly attaching the OAuth account row to
 * the existing user of the other type before the session hook rejects it —
 * that path leaves an orphan `account` row on a user who never consented to
 * it. Explicit linking via linkSocial() while signed in remains available.
 *
 * The guest instance links Google and Apple to an existing guest account
 * instead, and refuses a host account before any row is written
 * (social-linking.ts).
 */
export const accountLinkingOptions = {
  accountLinking: {
    enabled: true,
    disableImplicitLinking: true,
  },
} as const;

/** Better Auth runs this on every client-supplied name (sign-up, updateUser, profile mappers). */
export const nameInput = z.string().max(MAX_NAME_LENGTH);

/**
 * `user.additionalFields` both instances share. `account_type` is never
 * client-settable; `firstName`/`lastName` are (sign-up, updateUser, and the
 * social profile mappers), the `user_names_sync` trigger keeps `name` equal.
 */
export const userAdditionalFields = {
  account_type: {
    type: "string",
    required: false,
    input: false,
  },
  firstName: {
    type: "string",
    required: false,
    input: true,
    fieldName: "first_name",
    validator: { input: nameInput },
  },
  lastName: {
    type: "string",
    required: false,
    input: true,
    fieldName: "last_name",
    validator: { input: nameInput },
  },
} as const;

/**
 * `session` options both instances share (cookie cache + portal stamp).
 *
 * `freshAge: 0` turns off Better Auth's built-in freshness gate. Left at its
 * default (1 day since sign-in) it answers 403 SESSION_NOT_FRESH to
 * /list-sessions, so the security pages broke for anyone signed in for more
 * than a day. Recency is the step-up gate's job (`stepUpRequiredForRequest`),
 * which also covers /unlink-account, the other endpoint the gate guarded.
 */
export const sharedSessionOptions = {
  freshAge: 0,
  cookieCache: {
    enabled: true,
    maxAge: 5 * 60,
  },
  additionalFields: {
    portal: {
      type: "string",
      required: false,
      input: false,
    },
  },
} as const;

/**
 * Step-up (task 14): recency is the mechanism, not passkey presence — a
 * stolen session cookie must not pass sensitive gates. `lastVerifiedAt` is
 * stamped on the session row at sign-in and refreshed by a successful
 * passkey/TOTP/backup-code verification; sensitive actions require it to be
 * fresher than 15 minutes and read it from the database, never from the
 * cookie cache.
 */
export const STEP_UP_MAX_AGE_MS = 15 * 60 * 1000;

export function isStepUpFresh(
  lastVerifiedAt: Date | string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!lastVerifiedAt) return false;
  const at = new Date(lastVerifiedAt).getTime();
  if (Number.isNaN(at)) return false;
  return now.getTime() - at < STEP_UP_MAX_AGE_MS;
}

/**
 * The second clock. `lastVerifiedAt` is stamped at every sign-in, and hosts
 * sign in by magic link or OAuth — so on its own "recently verified" can mean
 * "clicked an email link". `lastFactorVerifiedAt` is stamped only when a
 * passkey, authenticator code or backup code is actually verified.
 */
export function isFactorStepUpFresh(
  lastFactorVerifiedAt: Date | string | null | undefined,
  now: Date = new Date(),
): boolean {
  return isStepUpFresh(lastFactorVerifiedAt, now);
}

/**
 * Whether a gated action may go ahead.
 *
 * A host who has a factor must have used it in the last 15 minutes: a fresh
 * sign-in does not count, so control of their mailbox alone is not enough.
 * A host with no factor has nothing to verify against, so a recent sign-in is
 * the bar — which keeps them able to enrol their first one.
 */
export function stepUpSatisfied(
  input: {
    hasFactor: boolean;
    lastVerifiedAt: Date | string | null | undefined;
    lastFactorVerifiedAt: Date | string | null | undefined;
  },
  now: Date = new Date(),
): boolean {
  return input.hasFactor
    ? isFactorStepUpFresh(input.lastFactorVerifiedAt, now)
    : isStepUpFresh(input.lastVerifiedAt, now);
}

/** Better Auth endpoints whose success re-verifies the current session. */
export const STEP_UP_REFRESH_PATHS = [
  "/passkey/verify-authentication",
  "/two-factor/verify-totp",
  "/two-factor/verify-backup-code",
] as const;

/**
 * Which auth-endpoint requests require a fresh step-up. The other gated
 * actions from the handoff — change Stripe payout destination and bulk
 * guest-data export — are app endpoints, not Better Auth ones; they call
 * `isStepUpFresh` themselves when they are built.
 *
 * Fail closed: an update-member-role request without a readable role (missing,
 * non-string, or empty after Better Auth's trim/comma-split) still requires
 * step-up.
 */
export function stepUpRequiredForRequest(
  path: string,
  body: unknown,
): boolean {
  switch (path) {
    case "/organization/delete":
    case "/organization/remove-member":
    case "/change-email":
    case "/delete-user":
    // Was behind Better Auth's freshness gate, which is off (freshAge: 0).
    case "/unlink-account":
    // A stolen session must not be able to add itself a way back in: invite
    // an accomplice, enrol its own passkey or authenticator, or strip the
    // real owner's factors.
    case "/organization/invite-member":
    case "/passkey/verify-registration":
    case "/passkey/delete-passkey":
    case "/two-factor/enable":
    case "/two-factor/disable":
    case "/two-factor/generate-backup-codes":
      return true;
    case "/organization/update-member-role": {
      // Normalise exactly like Better Auth's parseRoleList: a string or array
      // of strings, each possibly comma-separated and padded.
      const raw = (body as { role?: unknown } | null | undefined)?.role;
      const list = typeof raw === "string" ? [raw] : raw;
      if (!Array.isArray(list) || !list.every((r) => typeof r === "string")) {
        return true;
      }
      const roles = (list as string[])
        .flatMap((r) => r.split(","))
        .map((r) => r.trim())
        .filter(Boolean);
      return roles.length === 0 || roles.includes("owner") || roles.includes("admin");
    }
    // Staff endpoints (ban, set-role, set-user-password, remove-user, ...).
    // An admin's cookie alone must not be enough. The one exception is
    // leaving an impersonation: that session is the target's, which has no
    // step-up of its own (see sessionVerificationStamp), and ending it only
    // gives power back.
    case "/admin/stop-impersonating":
      return false;
    default:
      return path.startsWith("/admin/");
  }
}

/**
 * What a new session's `lastVerifiedAt` starts as. Signing in is a
 * verification, so a normal session starts the step-up clock now.
 *
 * An impersonation session (admin plugin: `impersonatedBy` set) is NOT a
 * sign-in by the user it acts as. Stamping it would hand staff a session that
 * passes the target's step-up gates — payout changes, member removal — with
 * no passkey or code from the target. It starts unverified instead.
 */
export function sessionVerificationStamp(
  session: { impersonatedBy?: unknown } & Record<string, unknown>,
  now: Date = new Date(),
): Record<string, unknown> {
  return session.impersonatedBy ? session : { ...session, lastVerifiedAt: now };
}

/**
 * The magic-link plugin's "send me a link" route. Both instances disable it
 * over HTTP (disabledPaths): the apps' login-link routes are the only way in,
 * and they call `auth.api.signInMagicLink`, which does not go through the
 * router and so is not affected.
 */
export const MAGIC_LINK_SEND_PATH = "/sign-in/magic-link";

export function magicLinkOptions(config: BaseAuthConfig) {
  return {
    sendMagicLink: async ({ email, url }: { email: string; url: string }) => {
      await config.sendMagicLink(email, url);
    },
    expiresIn: 60 * MAGIC_LINK_EXPIRES_IN_MINUTES,
  };
}
