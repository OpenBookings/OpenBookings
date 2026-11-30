import type { HostReview } from "@/lib/reviews/shape";

const month = new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });

/** "Oct 2026" from `YYYY-MM-01`. */
export function stayMonthLabel(iso: string): string {
  const [y, m] = iso.split("-").map(Number);
  return month.format(new Date(Date.UTC(y!, m! - 1, 1)));
}

/** "Anna, DE" */
export function byline(r: Pick<HostReview, "authorName" | "authorCountry">): string {
  return r.authorCountry ? `${r.authorName}, ${r.authorCountry}` : r.authorName;
}

/** A review's own score: neutral, colour is for state only. */
export const SCORE_CHIP =
  "inline-flex shrink-0 items-center justify-center rounded-md border bg-muted/40 font-semibold tabular-nums";

/** The public review rules, on the guest site. */
export const RULES_PAGE = `${process.env.NEXT_PUBLIC_WEB_URL ?? "https://openbookings.co"}/legal/review-rules`;

const regions = new Intl.DisplayNames(["en-GB"], { type: "region" });

/** "the Netherlands" from "NL"; the code itself when the name is unknown. */
export function countryName(code: string): string {
  let name: string | undefined;
  try {
    name = regions.of(code.toUpperCase());
  } catch {
    name = undefined;
  }
  if (!name || name === code.toUpperCase()) return code;
  return /^(Netherlands|United Kingdom|United States|Czech Republic|Philippines)$/.test(name) ? `the ${name}` : name;
}

const dayMonth = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const dayMonthYear = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

/** "14 Oct", or "14 Oct 2025" outside the current year. */
export function shortDate(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  return (d.getFullYear() === now.getFullYear() ? dayMonth : dayMonthYear).format(d);
}
