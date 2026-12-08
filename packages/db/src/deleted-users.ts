/**
 * Deleted guests (0065). A guest who deletes their account but leaves records
 * that must be kept (bookings, payments, message threads) is replaced on those
 * records by a tombstone: a "user" row with `deleted_at` set, no name, a
 * non-routable `deleted+<id>@invalid` address and no way to sign in. The
 * guest's own row is gone.
 *
 * These fragments are how code that shows or emails a guest treats such a
 * row: it is shown as "Former guest" and never emailed. `alias` is a "user" row.
 */

/** Shown where a deleted guest's name would be; the same label anonymised reviews use. */
export const FORMER_GUEST_LABEL = "Former guest";

/** The guest's name, or "Former guest" for a deleted one. */
export function guestNameSql(alias: string): string {
  return `CASE WHEN ${alias}.deleted_at IS NOT NULL THEN '${FORMER_GUEST_LABEL}' ELSE ${alias}.name END`;
}

/** The guest's email address, or NULL for a deleted one: nothing is sent to it. */
export function guestEmailSql(alias: string): string {
  return `CASE WHEN ${alias}.deleted_at IS NULL THEN ${alias}.email END`;
}

/** The address a tombstone carries: unique, lowercase, and in the reserved `.invalid` TLD (RFC 2606). */
export function tombstoneEmail(tombstoneId: string): string {
  return `deleted+${tombstoneId}@invalid`.toLowerCase();
}
