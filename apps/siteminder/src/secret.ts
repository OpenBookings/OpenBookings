import { timingSafeEqual } from "node:crypto";

/**
 * Compare a presented secret with ours without telling, by how long it takes, how much of it was right.
 * `timingSafeEqual` refuses buffers of different lengths, so length is checked first; only that can leak.
 */
export function secretsEqual(presented: string, expected: string): boolean {
  const a = Buffer.from(presented, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}
