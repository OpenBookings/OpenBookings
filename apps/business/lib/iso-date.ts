const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * True only for a well-formed `YYYY-MM-DD` that names a real day: the date
 * must survive a round trip through UTC, so "2026-02-30" and "2026-13-01"
 * fail where a pattern check alone would let them through to Postgres.
 */
export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !ISO_DATE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const ms = Date.UTC(y, m - 1, d);
  return new Date(ms).toISOString().slice(0, 10) === value;
}
