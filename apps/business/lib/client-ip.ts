/**
 * The client's IP address, as the edge in front of the app reports it. The
 * one place the business app reads it: sign-in rate limits, Host Agreement
 * acceptances (by the host and through a sign link) and the tax-inclusive
 * rates confirmation all use this, and the last two keep it as evidence.
 *
 * Order matters, and matches IP_ADDRESS_HEADERS in packages/auth/src/shared.ts
 * for the same reason: `cf-connecting-ip` is a single address written by
 * Cloudflare and overwritten on every request, whereas the leftmost token of
 * `x-forwarded-for` is whatever the client sent.
 *
 * This is only sound while the origin cannot be reached except through
 * Cloudflare. If the container URL is publicly reachable, a client can set
 * `cf-connecting-ip` itself.
 */
type HeaderReader = { get(name: string): string | null };

export function clientIpOrNull(headers: HeaderReader): string | null {
  const cloudflare = headers.get("cf-connecting-ip")?.trim();
  if (cloudflare) return cloudflare;
  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  // Spoofable, so last.
  return headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
}

/** As clientIpOrNull, with "unknown" when no header says (local dev). */
export function clientIp(headers: HeaderReader): string {
  return clientIpOrNull(headers) ?? "unknown";
}
