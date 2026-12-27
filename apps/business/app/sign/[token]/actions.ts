"use server";

import { headers } from "next/headers";
import { checkRateLimit } from "@/lib/rateLimit";
import { clientIp } from "@/lib/client-ip";
import { acceptSignRequest, type AcceptSignRequestResult } from "@/lib/onboarding/sign-requests";
import { signRequestDeps } from "@/lib/onboarding/sign-request-deps";

/**
 * The signer's page (/sign/<token>): the person a host asked accepts the Host
 * Agreement for the company. No session: the token in the link is the key,
 * and clicking it from the email shows the address it was sent to is theirs.
 * The name, role and email recorded are the ones in the request, never posted
 * by the browser; it only confirms they are authorised to sign, and which
 * version they read.
 *
 * /sign is outside the proxy's matcher (proxy.ts), so no sign-in is asked.
 */
export async function acceptAsSigner(token: string, input: { authorised: true; version: string }): Promise<AcceptSignRequestResult> {
  const ip = clientIp(await headers());
  // Tokens are unguessable; this only keeps one address from hammering the lookup.
  if (!checkRateLimit(`sign-accept:${ip}`, 20, 10 * 60 * 1000).allowed) return { ok: false, reason: "expired" };
  return acceptSignRequest(signRequestDeps(), { token, authorised: input?.authorised, version: input?.version, ip });
}
