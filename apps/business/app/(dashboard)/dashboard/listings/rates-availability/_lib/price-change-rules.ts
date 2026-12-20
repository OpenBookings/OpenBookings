/**
 * When a price change is asked about, and what the question says. Apart from
 * price-changes.ts, which only runs on the server, because the dialogs use it.
 */

/** A price moving by more than this, up or down, is asked about before it is saved. */
export const PRICE_CHANGE_CONFIRM_PERCENT = 25;

/** A first price (nothing to compare with) is never a big change. */
export function isBigChange(beforeCents: number, afterCents: number): boolean {
  return beforeCents > 0 && Math.abs(afterCents - beforeCents) * 100 > beforeCents * PRICE_CHANGE_CONFIRM_PERCENT;
}

/** One line of the question: a rate's base price (no dates), or a run of its nights. */
export interface BigPriceChange {
  rateId: string;
  rateName: string;
  roomName: string;
  start: string | null;
  end: string | null;
  beforeCents: number;
  afterCents: number;
}

/** What a new lowest price does to a rate: its base price and how many coming dates it lifts. */
export interface LowestPriceLift {
  rateId: string;
  rateName: string;
  /** The base price that is under the new lowest price, or null when it isn't. */
  baseCents: number | null;
  dates: number;
}

/**
 * "−90%", "+39%": whole percent, rounded away from the limit, so a change that
 * is asked about never reads as exactly the 25% that isn't.
 */
export function changePercentText(beforeCents: number, afterCents: number): string {
  const percent = Math.ceil((Math.abs(afterCents - beforeCents) * 100) / beforeCents);
  return `${afterCents < beforeCents ? "−" : "+"}${percent}%`;
}
