import { describe, expect, test } from "bun:test";
import { nextTicketPage, ticketPage, TICKETS_PER_PAGE } from "./paging";

const list = (n: number) => Array.from({ length: n }, (_, i) => i);

describe("panel ticket lists", () => {
  test("show 5, then Show more", () => {
    expect(TICKETS_PER_PAGE).toBe(5);
    expect(ticketPage(list(12), 5)).toEqual({ rows: [0, 1, 2, 3, 4], hasMore: true });
  });

  test("no Show more when everything fits", () => {
    expect(ticketPage(list(5), 5).hasMore).toBe(false);
    expect(ticketPage(list(3), 5)).toEqual({ rows: [0, 1, 2], hasMore: false });
  });

  test("Show more stays while older resolved tickets are on the server", () => {
    expect(ticketPage(list(20), 20, true).hasMore).toBe(true);
  });

  test("each press adds 5, fetching only past what's loaded", () => {
    expect(nextTicketPage(20, 5, true)).toEqual({ shown: 10, fetch: null });
    expect(nextTicketPage(20, 20, true)).toEqual({ shown: 25, fetch: 40 });
    expect(nextTicketPage(20, 20, false)).toEqual({ shown: 25, fetch: null });
  });
});
