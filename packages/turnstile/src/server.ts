/**
 * Cloudflare Turnstile verification, for every surface that runs the widget:
 * the checkout Session route, the public review report form and the sign-in
 * forms (./login.ts). Each surface mints its tokens with its own action (TURNSTILE_ACTIONS), and a token is
 * only accepted for the action it was minted for.
 *
 * Canonical siteverify, per developers.cloudflare.com/turnstile/spin: the
 * browser never talks to Cloudflare's verify endpoint — it sends its token to
 * us, and we exchange it server-side with the secret. The widget on the page
 * proves nothing on its own; this call is what actually gates the request.
 *
 * Three things must all hold, and any one of them failing is a refusal:
 *
 *   success   — the challenge was solved and the token has not been redeemed
 *               before. Tokens are single-use, so a replayed one fails here.
 *   action    — matches the surface the widget was embedded on, so a token
 *               minted on one surface (the report form) cannot be spent
 *               against another (checkout).
 *   hostname  — the frontend host that produced the token is one we approved.
 *               One widget is registered for both local and production
 *               domains, so without this check a token solved on localhost
 *               would be spendable against production.
 *
 * Turnstile has no reCAPTCHA-style score: the answer is a boolean.
 */

import { turnstileDisabled, type TurnstileAction } from './actions';

export { TURNSTILE_ACTIONS, type TurnstileAction } from './actions';

const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

/** Cloudflare's tokens are well under this; the cap just bounds what we forward. */
const MAX_TOKEN_LENGTH = 2048;

const VERIFY_TIMEOUT_MS = 10_000;

type SiteverifyResponse = {
  success?: boolean;
  action?: string;
  hostname?: string;
  'error-codes'?: string[];
};

/**
 * Frontend hostnames whose tokens this deployment accepts, from
 * `TURNSTILE_HOSTNAMES` (comma-separated).
 *
 * Deployment-specific on purpose. A production value must not contain
 * `localhost` or `127.0.0.1` — those belong on the widget (so the local dev
 * server can render it) but never in a production allowlist.
 *
 * Read per call rather than at module load: an empty or missing value must
 * fail every request rather than be captured once at import and silently
 * define the behaviour of a misconfigured deploy.
 */
function expectedHostnames(value = process.env.TURNSTILE_HOSTNAMES): Set<string> {
  return new Set(
    (value ?? '')
      .split(',')
      .map((hostname) => hostname.trim())
      .filter(Boolean)
  );
}

/** Seams for the tests; production reads the environment and calls Cloudflare. */
export type TurnstileDeps = {
  secret?: string;
  hostnames?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
};

/**
 * What came of checking a token:
 *
 *   passed        valid and unredeemed, for this action and an approved host
 *   missing       the browser sent no token (the widget was blocked, or a bot)
 *   refused       Cloudflare, the action or the hostname said no
 *   unavailable   Cloudflare didn't give an answer we could read
 *   unconfigured  this deployment has no secret, a wrong one, or no approved hostnames
 *
 * A self-hosted site can go without the check, but only by saying so
 * (NEXT_PUBLIC_TURNSTILE_DISABLED): then every request passes. Forgotten keys
 * stay `unconfigured`, which refuses.
 */
export type TurnstileOutcome = 'passed' | 'missing' | 'refused' | 'unavailable' | 'unconfigured';

/**
 * True when `token` is a valid, unredeemed Turnstile token for `action` and
 * an approved hostname.
 *
 * Fails closed on everything: a missing secret, an unconfigured allowlist, a
 * network failure, a non-2xx from Cloudflare, or a malformed body all return
 * false. An outage at Cloudflare therefore blocks the request rather than
 * opening it: checkout reports it to the guest as a retryable failure, the
 * report form asks them to try again.
 */
export async function verifyTurnstile(
  token: unknown,
  clientIp: string | null,
  action: TurnstileAction,
  deps: TurnstileDeps = {}
): Promise<boolean> {
  return (await checkTurnstile(token, clientIp, action, deps)) === 'passed';
}

/** siteverify's error codes that say nothing about the visitor. */
function problemWithUs(result: SiteverifyResponse | null): TurnstileOutcome | null {
  const codes = result?.['error-codes'] ?? [];
  if (codes.includes('invalid-input-secret') || codes.includes('missing-input-secret')) return 'unconfigured';
  if (codes.includes('internal-error')) return 'unavailable';
  return null;
}

/** `verifyTurnstile`, but saying why a token did not pass. */
export async function checkTurnstile(
  token: unknown,
  clientIp: string | null,
  action: TurnstileAction,
  deps: TurnstileDeps = {}
): Promise<TurnstileOutcome> {
  if (turnstileDisabled()) return 'passed';
  const secret = 'secret' in deps ? deps.secret : process.env.TURNSTILE_SECRET;
  const hostnames = expectedHostnames('hostnames' in deps ? deps.hostnames : process.env.TURNSTILE_HOSTNAMES);
  const fetchFn = deps.fetchFn ?? fetch;

  if (hostnames.size === 0 || !secret) return 'unconfigured';
  if (typeof token !== 'string' || token.length === 0) return 'missing';
  if (token.length > MAX_TOKEN_LENGTH) return 'refused';

  const body = new URLSearchParams({ secret, response: token });
  // Optional, and only meaningful when it is a real address. `getClientIP`
  // returns the string "unknown" when no trusted header is present, and
  // sending that would make Cloudflare reject an otherwise valid token.
  if (clientIp && clientIp !== 'unknown') {
    body.set('remoteip', clientIp);
  }

  let result: SiteverifyResponse | null;
  try {
    const response = await fetchFn(SITEVERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(deps.timeoutMs ?? VERIFY_TIMEOUT_MS),
      body,
    });
    // A 4xx is an answer about this request, not an outage: were it one, a
    // garbled token would pass wherever an outage lets people through.
    if (response.status >= 500 || response.status === 429) return 'unavailable';
    result = (await response.json().catch(() => null)) as SiteverifyResponse | null;
    if (!response.ok) return problemWithUs(result) ?? 'refused';
    if (!result) return 'unavailable';
  } catch {
    return 'unavailable';
  }

  const ours = problemWithUs(result);
  if (ours) return ours;

  return result.success === true &&
    result.action === action &&
    typeof result.hostname === 'string' &&
    hostnames.has(result.hostname)
    ? 'passed'
    : 'refused';
}
