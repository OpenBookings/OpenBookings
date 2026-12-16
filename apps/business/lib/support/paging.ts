/** How many tickets a panel list shows before "Show more", and how many more each press adds. */
export const TICKETS_PER_PAGE = 5;
/** How many resolved tickets a fetch asks for beyond what's loaded, so the next presses need none. */
export const TICKETS_FETCH_STEP = 20;

/**
 * What a list shows with `shown` rows asked for: the rows, and whether
 * "Show more" stays (more loaded, or older ones still on the server).
 */
export function ticketPage<T>(tickets: T[], shown: number, moreOnServer = false): { rows: T[]; hasMore: boolean } {
  return { rows: tickets.slice(0, shown), hasMore: tickets.length > shown || moreOnServer };
}

/**
 * The next press of "Show more": how many rows to show, and how many tickets
 * to fetch first (null when the loaded ones cover it).
 */
export function nextTicketPage(loaded: number, shown: number, moreOnServer: boolean): { shown: number; fetch: number | null } {
  const next = shown + TICKETS_PER_PAGE;
  return { shown: next, fetch: next > loaded && moreOnServer ? Math.max(next, loaded + TICKETS_FETCH_STEP) : null };
}
