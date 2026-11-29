import { query as dbQuery, queryOne as dbQueryOne } from "@openbookings/db";
import { DEMO_ORG_ID, isTestingMode } from "@openbookings/mode";
import { propertyReadAccessSql, type AuthzDeps } from "./index";

/**
 * The current hotel: which property a business-console session is "on".
 *
 * A user can belong to several hotels across organizations. The session row
 * stores the pointers (`activePropertyId`, `activeOrganizationId`), and the
 * user row remembers the hotel last worked in (`lastPropertyId`, for a new
 * session that stores nothing yet); this module is the one place that reads
 * them, checks them against what the user can reach right now, and falls back
 * when they are stale. Stale or forged values never error: they fall through
 * to another hotel the user can read, or null.
 */

/** A hotel the user can switch to, with what the switcher and menu need. */
export type SwitchableProperty = {
  propertyId: string;
  propertyName: string;
  logoUrl: string | null;
  organizationId: string;
  organizationName: string;
  /** member.role as stored (may be comma-separated). */
  role: string;
  /** A property_access row exists for this member and property. */
  hasPropertyAccess: boolean;
};

export type CurrentProperty = SwitchableProperty;

/** Who is asking, by verified session — never client input. */
export type SessionPointer = { userId: string; sessionId: string };

/**
 * What is stored: the session's pointers, and the hotel the user was last on
 * (on the user row, so it outlives the session). Any of them may be stale.
 */
export type StoredPointers = {
  activePropertyId: string | null;
  activeOrganizationId: string | null;
  lastPropertyId: string | null;
};

type SwitchableRow = {
  property_id: string;
  property_name: string;
  logo_url: string | null;
  organization_id: string;
  organization_name: string;
  role: string;
  has_property_access: boolean;
};

/**
 * Every hotel the user can read, in switcher order: their own organizations
 * first, the demo organization last (it only appears in testing mode), then by
 * organization name and hotel name.
 *
 * Access is decided in SQL by propertyReadAccessSql, exactly as everywhere
 * else in authz. Only properties that belong to an organization are listed:
 * a legacy pre-org property has no org to switch to. One row per property even
 * if the user somehow holds two member rows in the same org (the lateral join
 * takes one, preferring the row with a property_access grant).
 */
export async function listSwitchableProperties(userId: string, deps: AuthzDeps = {}): Promise<SwitchableProperty[]> {
  if (!userId) return [];
  const testing = deps.testing ?? isTestingMode();
  const query = deps.query ?? dbQuery;
  // Same fixed-literal approach as propertyAccessSql: our own constant, never
  // input, and no extra bind parameter.
  const demoExclusion = testing ? "" : `\n         AND m."organizationId" <> '${DEMO_ORG_ID}'`;
  const rows = await query<SwitchableRow>(
    `SELECT p.id AS property_id,
            p.name AS property_name,
            (SELECT i.url FROM property_images i
              WHERE i.property_id = p.id AND i."group" = 'logo'
              ORDER BY i.sort_order, i.created_at, i.id
              LIMIT 1) AS logo_url,
            o.id AS organization_id,
            o.name AS organization_name,
            mm.role,
            mm.has_property_access
     FROM properties p
     JOIN "organization" o ON o.id = p.organization_id
     JOIN LATERAL (
       SELECT m.role,
              EXISTS (
                SELECT 1 FROM property_access pa
                WHERE pa.member_id = m.id AND pa.property_id = p.id
              ) AS has_property_access
       FROM "member" m
       WHERE m."organizationId" = p.organization_id
         AND m."userId" = $1${demoExclusion}
       ORDER BY has_property_access DESC, m.id
       LIMIT 1
     ) mm ON TRUE
     WHERE p.organization_id IS NOT NULL
       AND ${propertyReadAccessSql("$1", testing)}
     ORDER BY (o.id = '${DEMO_ORG_ID}'), o.name, p.name, p.id`,
    [userId],
  );
  return rows.map((r) => ({
    propertyId: r.property_id,
    propertyName: r.property_name,
    logoUrl: r.logo_url,
    organizationId: r.organization_id,
    organizationName: r.organization_name,
    role: r.role,
    hasPropertyAccess: r.has_property_access === true,
  }));
}

/**
 * Which hotel of `list` the session is on, given what is stored:
 * (1) the session's property, if still reachable and in the session's org;
 * (2) a reachable hotel of the session's org: the user's last hotel if it is
 *     in that org, else the org's first;
 * (3) the user's last hotel, if still reachable (a new session stores nothing);
 * (4) the first reachable hotel overall (own orgs sort before the demo org);
 * (5) null — the user can reach no hotel.
 * Only ever returns an entry of `list`, so a stored value never grants access.
 */
export function pickCurrentProperty(
  list: SwitchableProperty[],
  stored: Pick<StoredPointers, "activePropertyId" | "activeOrganizationId"> & Partial<Pick<StoredPointers, "lastPropertyId">>,
): CurrentProperty | null {
  const { activePropertyId, activeOrganizationId } = stored;
  const lastPropertyId = stored.lastPropertyId ?? null;
  if (activePropertyId && activeOrganizationId) {
    const exact = list.find((h) => h.propertyId === activePropertyId && h.organizationId === activeOrganizationId);
    if (exact) return exact;
  }
  const last = lastPropertyId ? list.find((h) => h.propertyId === lastPropertyId) : undefined;
  if (activeOrganizationId) {
    if (last?.organizationId === activeOrganizationId) return last;
    const sameOrg = list.find((h) => h.organizationId === activeOrganizationId);
    if (sameOrg) return sameOrg;
  }
  if (last) return last;
  return list[0] ?? null;
}

/**
 * The session's current hotel. The stored pointers come from the database (not
 * the cookie cache, which can be up to a minute stale) in one query: the user
 * row by user id, and the session row bound to both the session id and that
 * user id; a missing row means nothing stored. Also returns the stored
 * pointers so callers can tell when the resolved hotel differs from what the
 * session row (or the user's last hotel) says.
 *
 * `known.list` is this user's listSwitchableProperties, when the caller has
 * already asked for it in the same request; it is used instead of listing
 * again.
 */
export async function resolveCurrentProperty(
  ptr: SessionPointer,
  deps: AuthzDeps = {},
  known: { list?: Promise<SwitchableProperty[]> | SwitchableProperty[] } = {},
): Promise<{ current: CurrentProperty | null; stored: StoredPointers }> {
  const queryOne = deps.queryOne ?? dbQueryOne;
  const [list, row] = await Promise.all([
    known.list ?? listSwitchableProperties(ptr.userId, deps),
    queryOne<Partial<StoredPointers>>(
      `SELECT s."activePropertyId", s."activeOrganizationId", u."lastPropertyId"
       FROM "user" u
       LEFT JOIN "session" s ON s.id = $1 AND s."userId" = u.id
       WHERE u.id = $2`,
      [ptr.sessionId, ptr.userId],
    ),
  ]);
  const stored: StoredPointers = {
    activePropertyId: row?.activePropertyId ?? null,
    activeOrganizationId: row?.activeOrganizationId ?? null,
    lastPropertyId: row?.lastPropertyId ?? null,
  };
  return { current: pickCurrentProperty(list, stored), stored };
}

/**
 * Switch the session to `propertyId`. The property must be one the user can
 * read right now (listSwitchableProperties); its org is taken from that list,
 * never from input. Both session pointers, and the user's last hotel, are
 * written in one statement, bound to the session id and the user id (the user
 * row only when the session row is theirs, and only if it changes). Returns
 * the hotel written, or null when the user cannot read it or the session row
 * is not theirs — nothing is written then.
 */
export async function setCurrentProperty(
  ptr: SessionPointer,
  propertyId: string,
  deps: AuthzDeps = {},
): Promise<CurrentProperty | null> {
  if (!propertyId) return null;
  const list = await listSwitchableProperties(ptr.userId, deps);
  const target = list.find((h) => h.propertyId === propertyId);
  if (!target) return null;
  const queryOne = deps.queryOne ?? dbQueryOne;
  const updated = await queryOne<{ id: string }>(
    `WITH s AS (
       UPDATE "session"
       SET "activePropertyId" = $1, "activeOrganizationId" = $2
       WHERE id = $3 AND "userId" = $4
       RETURNING id
     ), u AS (
       UPDATE "user"
       SET "lastPropertyId" = $1
       WHERE id = $4 AND EXISTS (SELECT 1 FROM s)
         AND "lastPropertyId" IS DISTINCT FROM $1
     )
     SELECT id FROM s`,
    [target.propertyId, target.organizationId, ptr.sessionId, ptr.userId],
  );
  return updated ? target : null;
}
