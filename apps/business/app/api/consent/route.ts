import { createConsentHandler } from "@openbookings/analytics/consent-route";
import { getPool, insertConsentEvent } from "@openbookings/db";
import { policyForConsent } from "@openbookings/legal";
import { getSessionForGate } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * Records one cookie-consent event as evidence. Public, because most visitors
 * deciding about cookies are not signed in; see createConsentHandler for what
 * it accepts and why it stores no IP address.
 *
 * Rate limiting for this path is a Cloudflare rule, not application code.
 */
export const POST = createConsentHandler({
  app: "business",
  insert: insertConsentEvent,
  // The session whatever the passkey gate decides: this route only stamps the
  // visitor's own consent record with their user id, no hotel data. With
  // getServerSession() a gated session (confirm, setup) got a 401, which the
  // client outbox treats as permanent, so the consent link was lost for good.
  getUserId: async () => (await getSessionForGate())?.user.id ?? null,
  policyDocument: (at) => policyForConsent(getPool(), "host-privacy", at),
});
