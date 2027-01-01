import { getOrgScopedDb, propertyReadAccessSql } from "@openbookings/authz";
import { guestNameSql } from "@openbookings/db/deleted-users";
import { activeOrgId } from "@/lib/active-org";
import { cachedCurrentPropertyFor } from "@/lib/current-property";
import type { LinkedKind } from "../categories";
import type { LastMessageSender } from "../copy";
import { isUuid, shortBookingRef } from "../references";
import type { TicketStatus } from "../status";
import type { LinkOption, TicketDetail, TicketSummary } from "../types";

/**
 * Org-scoped reads for host support. Every query runs through
 * getOrgScopedDb, which takes the org from the session (never from input)
 * and re-checks membership on each call; the org id is always `$1`.
 *
 * Visibility: members see the tickets they opened; owners and admins see
 * every ticket of the org, read-only when someone else opened it.
 */

export type SupportScope = {
  userId: string;
  userName: string;
  userEmail: string;
  orgId: string;
  canSeeAll: boolean;
  /** The current hotel, when it belongs to this org; null otherwise. */
  currentPropertyId: string | null;
  db: NonNullable<Awaited<ReturnType<typeof getOrgScopedDb>>>;
};

type SessionWithUser = {
  user: { id: string; name?: string | null; email: string; account_type?: string | null };
  session: Record<string, unknown>;
};

export async function supportScope(session: SessionWithUser | null | undefined): Promise<SupportScope | null> {
  if (!session) return null;
  // The current hotel's org, as activeOrgId would pick it; activeOrgId only
  // for its fallbacks (no reachable hotel yet). Both read the request's one
  // cached resolve.
  const current = await cachedCurrentPropertyFor(session);
  const orgId = current?.organizationId ?? (await activeOrgId(session));
  const db = await getOrgScopedDb({ user: session.user, session: { activeOrganizationId: orgId } });
  if (!db) return null;
  return {
    userId: session.user.id,
    userName: session.user.name?.trim() || session.user.email,
    userEmail: session.user.email,
    orgId: db.organizationId,
    canSeeAll: db.memberRole === "owner" || db.memberRole === "admin",
    currentPropertyId: current?.organizationId === db.organizationId ? current.propertyId : null,
    db,
  };
}

/** Raw row; `opener_source_id` is server-only and never leaves this module's callers. */
type TicketRow = {
  id: string;
  reference: number;
  title: string;
  category: string;
  status: TicketStatus;
  linked_type: LinkedKind | null;
  linked_id: string | null;
  linked_listing_name: string | null;
  last_message_preview: string | null;
  last_message_sender: LastMessageSender | null;
  last_activity_at: string;
  opened_by_user_id: string | null;
  opened_by_name: string | null;
  unread: boolean;
  handed_off_at: string | null;
  resolved_at: string | null;
  follow_up_of: string | null;
};

// $1 org, $2 viewer user id.
const TICKET_COLUMNS = `
  t.id, t.chatwoot_conversation_id::int AS reference, t.title, t.category, t.status,
  t.linked_type, t.linked_id, lp.name AS linked_listing_name,
  t.last_message_preview, t.last_message_sender, t.last_activity_at::text AS last_activity_at,
  t.opened_by_user_id, COALESCE(NULLIF(trim(u.name), ''), u.email) AS opened_by_name,
  (
    t.opened_by_user_id = $2
    AND t.last_message_sender IN ('agent_bot', 'user')
    AND (r.last_seen_at IS NULL OR r.last_seen_at < t.last_message_at)
  ) AS unread,
  t.handed_off_at::text AS handed_off_at, t.resolved_at::text AS resolved_at, t.follow_up_of
`;

const TICKET_FROM = `
  FROM support_tickets t
  LEFT JOIN "user" u ON u.id = t.opened_by_user_id
  LEFT JOIN support_ticket_reads r ON r.ticket_id = t.id AND r.user_id = $2
  LEFT JOIN properties lp
    ON t.linked_type = 'listing' AND lp.id::text = t.linked_id AND lp.organization_id = t.organization_id
`;

function linkedOf(row: TicketRow): TicketSummary["linked"] {
  if (!row.linked_type || !row.linked_id) return null;
  if (row.linked_type === "booking") {
    return { type: "booking", id: row.linked_id, label: `Booking ${shortBookingRef(row.linked_id)}` };
  }
  return { type: "listing", id: row.linked_id, label: row.linked_listing_name ?? "Listing" };
}

function toSummary(row: TicketRow, viewerId: string): TicketSummary {
  return {
    id: row.id,
    reference: row.reference,
    title: row.title,
    category: row.category,
    status: row.status,
    linked: linkedOf(row),
    lastMessagePreview: row.last_message_preview,
    lastMessageSender: row.last_message_sender,
    lastActivityAt: new Date(row.last_activity_at).toISOString(),
    unread: row.unread === true,
    mine: row.opened_by_user_id === viewerId,
    openedBy: row.opened_by_user_id
      ? { id: row.opened_by_user_id, name: row.opened_by_name ?? "Former member" }
      : null,
  };
}

function toDetail(row: TicketRow, viewerId: string): TicketDetail {
  const iso = (v: string | null) => (v ? new Date(v).toISOString() : null);
  return {
    ...toSummary(row, viewerId),
    handedOffAt: iso(row.handed_off_at),
    resolvedAt: iso(row.resolved_at),
    followUpOf: row.follow_up_of,
    assignee: null,
    readOnly: row.opened_by_user_id !== viewerId,
  };
}

/** `($3::bool OR t.opened_by_user_id = $2)`: all tickets for owners/admins, else your own. */
const VISIBLE = `t.organization_id = $1 AND ($3::bool OR t.opened_by_user_id = $2)`;

/** How many tickets each of the panel's lists loads at once (it shows 5, then "Show more"). */
export const PANEL_LIST_LIMIT = 20;

/**
 * How many rows a list asks for: what the panel already loaded ("Show more"
 * asks for more each time), never fewer than one. No upper bound: every
 * ticket must stay reachable, and the rows are the org's own tickets.
 */
function listTake(limit: number | undefined): number {
  return Math.max(Math.trunc(limit ?? PANEL_LIST_LIMIT) || PANEL_LIST_LIMIT, 1);
}

/**
 * The panel's open list and your unread count. Open tickets are yours, or the
 * whole org's for owners and admins (someone else's open read-only). Yours
 * come first. `openLimit` grows with "Show more"; `openMore` says whether
 * more remain.
 */
export async function panelTickets(
  scope: SupportScope,
  openLimit?: number,
): Promise<{ openTickets: TicketSummary[]; openMore: boolean; unreadCount: number }> {
  const take = listTake(openLimit);
  const [rows, unread] = await Promise.all([
    scope.db.query<TicketRow>(
      `SELECT ${TICKET_COLUMNS} ${TICKET_FROM}
        WHERE ${VISIBLE} AND t.status <> 'resolved'
        ORDER BY (t.opened_by_user_id = $2) DESC, t.last_activity_at DESC, t.id
        LIMIT $4`,
      [scope.userId, scope.canSeeAll, take + 1],
    ),
    scope.db.queryOne<{ n: number }>(
      `SELECT count(*)::int AS n
         FROM support_tickets t
         LEFT JOIN support_ticket_reads r ON r.ticket_id = t.id AND r.user_id = $2
        WHERE t.organization_id = $1 AND t.opened_by_user_id = $2
          AND t.last_message_sender IN ('agent_bot', 'user')
          AND (r.last_seen_at IS NULL OR r.last_seen_at < t.last_message_at)`,
      [scope.userId],
    ),
  ]);
  return {
    openTickets: rows.slice(0, take).map((row) => toSummary(row, scope.userId)),
    openMore: rows.length > take,
    unreadCount: unread?.n ?? 0,
  };
}

/**
 * The panel's resolved list, newest first; same visibility as the open list.
 * `limit` grows with "Show more"; `more` says whether older ones remain.
 */
export async function resolvedTickets(
  scope: SupportScope,
  limit?: number,
): Promise<{ tickets: TicketSummary[]; more: boolean }> {
  const take = listTake(limit);
  const rows = await scope.db.query<TicketRow>(
    `SELECT ${TICKET_COLUMNS} ${TICKET_FROM}
      WHERE ${VISIBLE} AND t.status = 'resolved'
      ORDER BY t.last_activity_at DESC, t.id
      LIMIT $4`,
    [scope.userId, scope.canSeeAll, take + 1],
  );
  return { tickets: rows.slice(0, take).map((row) => toSummary(row, scope.userId)), more: rows.length > take };
}

export type TicketAccess = {
  ticket: TicketDetail;
  conversationId: number;
  /** The opener's Chatwoot source_id. Server-only. */
  openerSourceId: string | null;
  canWrite: boolean;
};

/**
 * Load a ticket the session may see, with what the server needs to talk to
 * Chatwoot about it. Null when it doesn't exist, is in another org, or is
 * someone else's and the viewer isn't an owner/admin — indistinguishably.
 */
export async function getTicketAccess(scope: SupportScope, ticketId: string): Promise<TicketAccess | null> {
  if (!isUuid(ticketId)) return null;
  const row = await scope.db.queryOne<TicketRow & { opener_source_id: string | null; conversation_id: number }>(
    `SELECT ${TICKET_COLUMNS}, sc.source_id AS opener_source_id,
            t.chatwoot_conversation_id::int AS conversation_id
       ${TICKET_FROM}
       LEFT JOIN support_contacts sc ON sc.user_id = t.opened_by_user_id
      WHERE ${VISIBLE} AND t.id = $4::uuid`,
    [scope.userId, scope.canSeeAll, ticketId],
  );
  if (!row) return null;
  const ticket = toDetail(row, scope.userId);
  return {
    ticket,
    conversationId: row.conversation_id,
    openerSourceId: row.opener_source_id,
    canWrite: !ticket.readOnly,
  };
}

/**
 * The bookings "Tag a booking" offers before the host types anything: the
 * ones a question is likely about. Typing searches every booking.
 */
export const USEFUL_BOOKINGS = {
  /** Arriving within this many days, or staying now. */
  arrivingWithinDays: 30,
  /** Left within this many days. */
  departedWithinDays: 14,
  /** Booked or cancelled within this many days, whenever the stay. */
  changedWithinDays: 7,
  limit: 8,
} as const;
const SEARCH_LIMIT = 20;

/**
 * The hex start of a booking reference or id as typed so far ("OB-9BF6-2",
 * "9bf6", or a whole pasted booking id), dashes taken out, for a prefix match
 * on the booking id without its dashes; null when it can't be one.
 */
export function bookingReferencePrefix(raw: string): string | null {
  const hex = raw.toLowerCase().replace(/^#/, "").replace(/[\s-]/g, "").replace(/^ob/, "");
  return /^[0-9a-f]{1,32}$/.test(hex) ? hex : null;
}

/** Linkable items for the intake picker, limited to properties the user can read. */
export async function searchLinkables(
  scope: SupportScope,
  kind: LinkedKind,
  search: string,
): Promise<LinkOption[]> {
  const q = search.trim().replace(/^#/, "").toLowerCase().slice(0, 60);
  if (kind === "listing") {
    const rows = await scope.db.query<{ id: string; name: string; city: string | null }>(
      `SELECT p.id::text AS id, p.name, p.city
         FROM properties p
        WHERE p.organization_id = $1 AND ${propertyReadAccessSql("$2")}
          AND ($3 = '' OR lower(p.name) LIKE '%' || $3 || '%')
        ORDER BY p.name
        LIMIT 20`,
      [scope.userId, q],
    );
    return rows.map((r) => ({ type: "listing", id: r.id, label: r.name, detail: r.city ?? "" }));
  }

  // Before the host types: only the bookings a question is likely about
  // (USEFUL_BOOKINGS). Typing searches all of them, by reference or guest name.
  const ref = q ? bookingReferencePrefix(q) : null;
  const rows = await scope.db.query<{
    id: string;
    guest_name: string | null;
    check_in_date: string;
    check_out_date: string;
    property_name: string;
  }>(
    `WITH b AS (
       SELECT b.*, p.name AS property_name, (now() AT TIME ZONE p.timezone)::date AS today
         FROM bookings b
         JOIN properties p ON p.id = b.hotel_id
        WHERE p.organization_id = $1 AND ${propertyReadAccessSql("$2")}
          AND b.status <> 'pending'
     )
     SELECT b.id::text AS id, ${guestNameSql("u")} AS guest_name, b.check_in_date::text AS check_in_date,
            b.check_out_date::text AS check_out_date, b.property_name
       FROM b
       LEFT JOIN "user" u ON u.id = b.user_id
      WHERE CASE WHEN $3 = '' THEN
              (b.check_in_date <= b.today + ${USEFUL_BOOKINGS.arrivingWithinDays}
                 AND b.check_out_date >= b.today - ${USEFUL_BOOKINGS.departedWithinDays})
              OR b.created_at >= now() - interval '${USEFUL_BOOKINGS.changedWithinDays} days'
              OR b.cancelled_at >= now() - interval '${USEFUL_BOOKINGS.changedWithinDays} days'
            ELSE
              ($4::text IS NOT NULL AND replace(b.id::text, '-', '') LIKE $4 || '%')
              OR lower(coalesce(u.name, '')) LIKE '%' || $3 || '%'
            END
      ORDER BY
        -- Staying now, then arriving soonest, then just left, then the rest
        -- (booked or cancelled lately, for a stay further off).
        CASE
          WHEN b.check_in_date <= b.today AND b.check_out_date > b.today THEN 0
          WHEN b.check_in_date > b.today AND b.check_in_date <= b.today + ${USEFUL_BOOKINGS.arrivingWithinDays} THEN 1
          WHEN b.check_out_date <= b.today AND b.check_out_date >= b.today - ${USEFUL_BOOKINGS.departedWithinDays} THEN 2
          ELSE 3
        END,
        CASE WHEN b.check_in_date > b.today THEN b.check_in_date - b.today ELSE b.today - b.check_out_date END,
        b.created_at DESC
      LIMIT $5`,
    [scope.userId, q, ref, q ? SEARCH_LIMIT : USEFUL_BOOKINGS.limit],
  );
  const dates = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
  return rows.map((r) => ({
    type: "booking",
    id: r.id,
    label: `Booking ${shortBookingRef(r.id)}`,
    detail: [
      r.guest_name,
      `${dates.format(new Date(r.check_in_date))} – ${dates.format(new Date(r.check_out_date))}`,
      r.property_name,
    ]
      .filter(Boolean)
      .join(" · "),
  }));
}

/**
 * Verify a linked item belongs to the org and the user can read it. Returns
 * its label, its property and how the support team reads it (`about`), or null. Every create re-checks, so a forged id
 * can't attach another org's booking to a ticket.
 */
export async function resolveLinked(
  scope: SupportScope,
  kind: LinkedKind,
  id: string,
): Promise<{ label: string; propertyId: string; about: string } | null> {
  if (!isUuid(id)) return null;
  if (kind === "listing") {
    const row = await scope.db.queryOne<{ id: string; name: string }>(
      `SELECT p.id::text AS id, p.name FROM properties p
        WHERE p.id = $3::uuid AND p.organization_id = $1 AND ${propertyReadAccessSql("$2")}`,
      [scope.userId, id],
    );
    return row ? { label: row.name, propertyId: row.id, about: row.name } : null;
  }
  const row = await scope.db.queryOne<{ id: string; property_id: string; property_name: string }>(
    `SELECT b.id::text AS id, p.id::text AS property_id, p.name AS property_name
       FROM bookings b JOIN properties p ON p.id = b.hotel_id
      WHERE b.id = $3::uuid AND p.organization_id = $1 AND ${propertyReadAccessSql("$2")}`,
    [scope.userId, id],
  );
  if (!row) return null;
  const reference = shortBookingRef(row.id);
  return { label: `Booking ${reference}`, propertyId: row.property_id, about: `${reference} · ${row.property_name}` };
}

/**
 * The property a ticket without a linked item is filed under: the current
 * hotel, re-checked against this org and the user's access. Never "the
 * user's first hotel by name": with several hotels that files the ticket
 * under one the host is not looking at. Null without a current hotel here.
 */
export async function defaultPropertyId(scope: SupportScope): Promise<string | null> {
  if (!scope.currentPropertyId) return null;
  const row = await scope.db.queryOne<{ id: string }>(
    `SELECT p.id::text AS id FROM properties p
      WHERE p.id = $3::uuid AND p.organization_id = $1 AND ${propertyReadAccessSql("$2")}`,
    [scope.userId, scope.currentPropertyId],
  );
  return row?.id ?? null;
}

/** A resolved ticket of yours in this org, as the parent of a follow-up. */
export async function resolveFollowUp(scope: SupportScope, ticketId: string): Promise<string | null> {
  if (!isUuid(ticketId)) return null;
  const row = await scope.db.queryOne<{ id: string }>(
    `SELECT id FROM support_tickets
      WHERE organization_id = $1 AND opened_by_user_id = $2 AND id = $3::uuid AND status = 'resolved'`,
    [scope.userId, ticketId],
  );
  return row?.id ?? null;
}
