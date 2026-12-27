import { publicEnv, SELF_HOSTED } from '@openbookings/site-config';


/**
 * The surfaces a Turnstile token can be minted for: the widget (the browser,
 * ./use-turnstile-token.ts) and the check (the server, ./server.ts) must
 * name the same one. Cloudflare allows [A-Za-z0-9_-], at most 32 characters.
 * Free of server code, so client components can import it.
 */
export const TURNSTILE_ACTIONS = {
  checkout: 'checkout',
  reviewReport: 'review_report',
  login: 'login',
} as const;

export type TurnstileAction = (typeof TURNSTILE_ACTIONS)[keyof typeof TURNSTILE_ACTIONS];

/** A self-hosted site that runs without the bot check. Only ever by choice, never because keys are missing. */
export function turnstileDisabled(): boolean {
  return SELF_HOSTED && publicEnv('NEXT_PUBLIC_TURNSTILE_DISABLED', process.env.NEXT_PUBLIC_TURNSTILE_DISABLED) === 'true';
}
