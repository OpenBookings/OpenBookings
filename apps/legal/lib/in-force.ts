const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam", year: "numeric", month: "2-digit", day: "2-digit" });

/** The day it is in Amsterdam, as YYYY-MM-DD. */
export function amsterdamToday(now: Date): string {
  const part = Object.fromEntries(day.formatToParts(now).map((p) => [p.type, p.value]));
  return `${part.year}-${part.month}-${part.day}`;
}

/** Of one document's published versions: the one that counts today, and those still to come. */
export function pickInForce<T extends { effectiveFrom: string; publishedAt: string }>(
  published: T[],
  today: string,
): { current: T | null; upcoming: T[] } {
  const inOrder = published.toSorted(
    (a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom) || a.publishedAt.localeCompare(b.publishedAt),
  );
  return {
    current: inOrder.findLast((v) => v.effectiveFrom <= today) ?? null,
    upcoming: inOrder.filter((v) => v.effectiveFrom > today),
  };
}
