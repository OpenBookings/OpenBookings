/**
 * The "Last used" tag on the sign-in cards: a cookie holding only the name of
 * the method that last signed someone in on this browser. The server sets it
 * after a sign-in succeeds (Better Auth's last-login-method plugin), so it
 * also covers email links and Google/Apple, which finish on another page.
 * Readable by the page, never evidence of anything, and nothing is stored in
 * the database. It outlives signing out: that is when it is useful.
 *
 * Listed in both privacy texts. No imports, so client components can use it.
 */
export const LAST_SIGN_IN_COOKIE = "ob_last_sign_in";
export const LAST_SIGN_IN_DAYS = 365;

export const lastSignInOptions = {
  cookieName: LAST_SIGN_IN_COOKIE,
  maxAge: LAST_SIGN_IN_DAYS * 24 * 60 * 60,
};

const METHODS = ["magic-link", "passkey", "google", "apple"] as const;
export type SignInMethod = (typeof METHODS)[number];

/** The cookie's value as a method we show, or null for anything else. */
export function toSignInMethod(value: string | null | undefined): SignInMethod | null {
  return METHODS.find((method) => method === value) ?? null;
}
