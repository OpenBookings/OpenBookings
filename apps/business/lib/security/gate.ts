import { cache } from "react";
import { getPool, type Queryable } from "@openbookings/db";
import {
  passkeyGateDecision,
  readPasskeyGateFacts,
  type PasskeyGateDecision,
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
 * readPasskeyGateFacts trusts the ids, and unknown ids read as "allow".
 */
export async function readGateDecision(session: GateSession, db: Queryable = getPool()): Promise<PasskeyGateDecision> {
  const facts = await readPasskeyGateFacts(
    async <T>(text: string, values: unknown[]) => (await db.query(text, values)).rows as T[],
    { userId: session.user.id, sessionId: session.session.id, impersonating: impersonating(session) },
  );
  return passkeyGateDecision(facts);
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
export function gateFor(session: GateSession, db: Queryable = getPool()): Promise<PasskeyGateDecision> {
  const by = impersonating(session) ? String(session.session.impersonatedBy) : "";
  return cachedDecision(session.user.id, session.session.id, by, db);
}
