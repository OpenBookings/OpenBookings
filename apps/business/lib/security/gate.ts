import { cache } from "react";
import { getAuthPool, type Queryable } from "@openbookings/db";
import { DEMO_ORG_ID } from "@openbookings/mode";
import {
  passkeyGateDecision,
  readPasskeyGateFacts,
  type PasskeyGateDecision,
  type PasskeyGateFacts,
} from "@openbookings/auth/passkey-gate";

/** The parts of a verified session the gate reads. */
export type GateSession = {
  user: { id: string };
  session: { id: string; impersonatedBy?: unknown };
};

const impersonating = (session: GateSession) => {
  const by = session.session.impersonatedBy;
  return typeof by === "string" && by !== "";
};

/**
 * The passkey gate's decision for a session, read from the database now (one
 * statement, never the cookie cache): a factor check that just stamped the
 * session counts on the very next request.
 *
 * Pass only a session Better Auth has verified (getSession, sessionForApp):
 * readPasskeyGateFacts trusts the ids. A session whose row is gone (or
 * expired, or another user's) reads as "signed-out".
 */
export async function readGateDecision(session: GateSession, db: Queryable = getAuthPool()): Promise<PasskeyGateDecision> {
  return (await readGateState(session, db)).decision;
}

/** The decision and the facts it was made from: the setup page says why it asks. */
export async function readGateState(
  session: GateSession,
  db: Queryable = getAuthPool(),
): Promise<{ decision: PasskeyGateDecision; facts: PasskeyGateFacts }> {
  const facts = await readPasskeyGateFacts(
    async <T>(text: string, values: unknown[]) => (await db.query(text, values)).rows as T[],
    { userId: session.user.id, sessionId: session.session.id, impersonating: impersonating(session) },
  );
  return { decision: passkeyGateDecision(facts), facts };
}

// Keyed on primitives (and the pool): React's cache compares arguments by identity.
const cachedDecision = cache((userId: string, sessionId: string, impersonatedBy: string, db: Queryable) =>
  readGateDecision({ user: { id: userId }, session: { id: sessionId, impersonatedBy } }, db),
);

/**
 * readGateDecision, cached for the rest of the request (server components and
 * actions). The proxy runs outside React's request scope and calls
 * readGateDecision itself.
 */
export function gateFor(session: GateSession, db: Queryable = getAuthPool()): Promise<PasskeyGateDecision> {
  const by = impersonating(session) ? String(session.session.impersonatedBy) : "";
  return cachedDecision(session.user.id, session.session.id, by, db);
}

/**
 * The name of an organisation of the user's (never the demo one) that
 * requires passkeys, for the setup page's "… asks everyone for a passkey".
 * Null when there is none.
 */
export async function orgNameRequiringPasskey(userId: string, db: Queryable = getAuthPool()): Promise<string | null> {
  const { rows } = await db.query(
    `SELECT o.name FROM "member" m
       JOIN "organization" o ON o.id = m."organizationId"
       JOIN org_profile op ON op.organization_id = m."organizationId"
      WHERE m."userId" = $1 AND m."organizationId" <> $2 AND op.auth_policy->>'requirePasskey' = 'true'
      ORDER BY m."createdAt"
      LIMIT 1`,
    [userId, DEMO_ORG_ID],
  );
  return (rows[0] as { name: string } | undefined)?.name ?? null;
}
