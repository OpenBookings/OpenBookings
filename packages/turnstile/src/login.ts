import { TURNSTILE_ACTIONS } from './actions';
import { checkTurnstile, type TurnstileDeps, type TurnstileOutcome } from './server';

/**
 * The bot check in front of the sign-in emails, for both apps' login-link
 * routes.
 *
 * Unlike checkout, it does not refuse everything it can't verify: that would
 * lock every host and guest out when Cloudflare is down, or when a self-hosted
 * install has no Turnstile keys. Only a missing or refused token counts
 * against a request; the routes' rate limits apply either way.
 */

/**
 * Off: outcomes are only logged, so we can see how many real sign-ins the
 * check would refuse. Turn it on once the logs look right.
 */
export const LOGIN_CHECK_ENFORCED = false;

/** A sign-in waits less long for Cloudflare than a payment does. */
const LOGIN_VERIFY_TIMEOUT_MS = 3_000;

const REFUSED: ReadonlySet<TurnstileOutcome> = new Set(['missing', 'refused']);

type LoginDeps = TurnstileDeps & { enforced?: boolean; log?: (line: string) => void };

/** Whether the sign-in email may be sent. */
export async function allowLogin(
  token: unknown,
  clientIp: string | null,
  app: 'web' | 'business',
  { enforced = LOGIN_CHECK_ENFORCED, log = console.info, ...deps }: LoginDeps = {}
): Promise<boolean> {
  const outcome = await checkTurnstile(token, clientIp, TURNSTILE_ACTIONS.login, {
    timeoutMs: LOGIN_VERIFY_TIMEOUT_MS,
    ...deps,
  });
  // No email or IP address: counting outcomes is all this is for.
  log(`[login-turnstile] app=${app} outcome=${outcome} enforced=${enforced}`);
  return !enforced || !REFUSED.has(outcome);
}
