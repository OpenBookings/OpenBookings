/**
 * What the sign-in card says when signing in fails, in one place.
 *
 * Every message is a toast (components/auth/AuthToast.tsx): the bold line says
 * what to do, the second line says why. Server routes and Better Auth send a
 * code; the card never shows a server's own wording.
 *
 * "That's a hotel account" is not here: it is a state of the card, not an
 * error (components/auth/AuthFormFields.tsx).
 */

export type AuthErrorMessage = { title: string; description: string };

export type SocialProvider = "google" | "apple";

const PROVIDER_NAMES: Record<SocialProvider, string> = { google: "Google", apple: "Apple" };

/** The `?error=` (Google, Apple) and `code` (email links) that mean "this email is a hotel account". */
export const BUSINESS_ACCOUNT_CODE = "business_account";

const GENERIC: AuthErrorMessage = {
  title: "Try again, or use an email link",
  description: "Signing in didn't finish. Nothing has changed.",
};

const NEW_LINK = "Enter your email to get a new link";

const BY_CODE: Record<string, AuthErrorMessage> = {
  // POST /api/auth/login-link
  invalid_email: { title: "Check the email address for typos", description: "It's missing a part, like the @ or the domain." },
  undeliverable_email: { title: "Check the email address for typos", description: "It can't receive email." },
  blocked_email: { title: "Use another email address, or contact support", description: "We can't reach this one." },
  invalid_request: { title: "Reload the page, then try again", description: "The sign-in request didn't go through." },
  send_failed: { title: "Check your connection, then try again", description: "The sign-in email didn't go out." },
  bot_check: { title: "Try again, or sign in with Google or Apple", description: "We couldn't check that you're not a bot." },
  // Passkeys
  passkey_failed: { title: "Try your passkey again, or use an email link", description: "Your passkey didn't sign you in." },
  passkey_unsupported: { title: "Sign in with an email link instead", description: "This browser can't use passkeys." },
  // Opening a sign-in link (Better Auth's magic-link verify)
  EXPIRED_TOKEN: { title: NEW_LINK, description: "That sign-in link has expired." },
  INVALID_TOKEN: { title: NEW_LINK, description: "That sign-in link was already used." },
  TOKEN_NOT_FOUND: { title: NEW_LINK, description: "That sign-in link was already used." },
  ATTEMPTS_EXCEEDED: { title: NEW_LINK, description: "That sign-in link was tried too many times." },
  USER_NOT_FOUND: { title: NEW_LINK, description: "We couldn't find the account for that link." },
  user_not_found: { title: NEW_LINK, description: "We couldn't find the account for that link." },
  USER_BANNED: { title: "Contact support to restore access", description: "This account is suspended." },
  // Coming back from Google or Apple
  account_not_linked: { title: "Sign in with an email link instead", description: "We couldn't add this Google or Apple account to yours." },
  unable_to_link_account: { title: "Sign in with an email link instead", description: "We couldn't add this Google or Apple account to yours." },
  account_already_linked_to_different_user: {
    title: "Sign in the way you did before",
    description: "This Google or Apple account already belongs to another account.",
  },
  email_not_found: { title: "Sign in with an email link instead", description: "Google or Apple didn't share an email address." },
};

/**
 * Other `?error=` codes Better Auth sends back from a sign-in link or from
 * Google and Apple (its oauth2/errors and magic-link plugin), plus what the
 * providers themselves send when the guest cancels there. They get GENERIC.
 */
const OTHER_SIGN_IN_CODES = [
  "failed_to_create_user",
  "failed_to_create_session",
  "new_user_signup_disabled",
  "no_code",
  "invalid_code",
  "oauth_provider_not_found",
  "issuer_missing",
  "issuer_mismatch",
  "nonce_binding_missing",
  "unable_to_get_user_info",
  "no_callback_url",
  "email_does_not_match",
  "email_not_verified",
  "state_mismatch",
  "please_restart_the_process",
  "internal_server_error",
  "access_denied",
  "user_cancelled_authorize",
];

/**
 * Whether a page's `?error=` came from signing in, so it may open the card
 * and say so. Only known codes: other pages use `?error=` for their own
 * things (checkout, for one).
 */
export function isAuthErrorCode(code: string | null | undefined): code is string {
  return !!code && (code in BY_CODE || code === BUSINESS_ACCOUNT_CODE || OTHER_SIGN_IN_CODES.includes(code));
}

export function authErrorMessage(
  code: string | null | undefined,
  options: { resetTime?: number; now?: number } = {},
): AuthErrorMessage {
  if (code === "rate_limited") {
    const now = options.now ?? Date.now();
    const minutes = options.resetTime ? Math.max(1, Math.ceil((options.resetTime - now) / 60_000)) : null;
    return {
      title: minutes ? `Wait ${minutes} minute${minutes === 1 ? "" : "s"}, then send a new link` : "Wait a few minutes, then send a new link",
      description: "Too many sign-in links were asked for in a row.",
    };
  }
  return (code && BY_CODE[code]) || GENERIC;
}

/** Google or Apple didn't open, or came back without signing in. */
export function socialFailedMessage(provider: SocialProvider): AuthErrorMessage {
  const name = PROVIDER_NAMES[provider];
  return { title: `Try ${name} again, or use an email link`, description: `${name} didn't sign you in. Nothing has changed.` };
}

/**
 * The sign-in error a full-page redirect left in this page's address, if any.
 * Browser only; null on the server.
 */
export function authErrorFromUrl(): string | null {
  if (typeof window === "undefined") return null;
  const code = new URLSearchParams(window.location.search).get("error");
  return isAuthErrorCode(code) ? code : null;
}

/** Takes it out again, so a reload doesn't repeat it. Keeps Next's history state. */
export function clearAuthErrorFromUrl() {
  const params = new URLSearchParams(window.location.search);
  if (!isAuthErrorCode(params.get("error"))) return;
  params.delete("error");
  params.delete("error_description");
  const query = params.toString();
  window.history.replaceState(window.history.state, "", window.location.pathname + (query ? `?${query}` : "") + window.location.hash);
}
