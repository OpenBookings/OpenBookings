/**
 * Login CSRF on magic links (GHSA-574j-vjcf-364v).
 *
 * Better Auth's GET /magic-link/verify signs in whoever opens the link. So
 * someone could request a link for their own account and get another person
 * to open it: that person is then silently signed in to the sender's account
 * (and signed out of their own), and what they book or enter lands where the
 * sender can read it.
 *
 * A link opened from outside the app (webmail, a mail app, a chat, another
 * site) is therefore sent to a confirm page first. That page names the
 * account the link signs in to, warns when another account is signed in, and
 * its button posts back to the app (confirmMagicLink), which signs in. The
 * link is not used up until then, so mail scanners that open links no longer
 * burn it either.
 *
 * The button is a fetch, not a link to the verify URL: Safari doesn't
 * reliably send `Sec-Fetch-Site: same-origin` when a link is followed, so
 * a link there came straight back to the confirm page.
 *
 * Requests without fetch metadata (server-side calls, tests, old browsers)
 * go through unchanged: there is no reliable signal to act on.
 */

export const MAGIC_LINK_VERIFY_PATH = "/magic-link/verify";
export const GUEST_MAGIC_LINK_CONFIRM_PATH = "/auth/confirm";
export const HOST_MAGIC_LINK_CONFIRM_PATH = "/login/confirm";

/** How long a sign-in link works. The confirm pages say this number, so it lives here. */
export const MAGIC_LINK_EXPIRES_IN_MINUTES = 15;

/** The query parameters the verify endpoint reads; nothing else is passed on. */
const VERIFY_PARAMS = ["token", "callbackURL", "newUserCallbackURL", "errorCallbackURL"] as const;

/**
 * Where to send a magic-link click instead of signing in, or null to let it
 * through. `baseURL` is the app's origin (Better Auth's base URL works too).
 */
export function magicLinkConfirmTarget(
  path: string,
  requestUrl: string | undefined,
  secFetchSite: string | null | undefined,
  confirmPath: string,
  baseURL: string = requestUrl ?? "",
): string | null {
  if (path !== MAGIC_LINK_VERIFY_PATH || !requestUrl) return null;
  if (secFetchSite == null || secFetchSite === "same-origin") return null;
  const from = new URL(requestUrl);
  const to = new URL(confirmPath, baseURL);
  for (const key of VERIFY_PARAMS) {
    const value = from.searchParams.get(key);
    if (value != null) to.searchParams.set(key, value);
  }
  return to.toString();
}

export type MagicLinkVerifyParams = Partial<Record<(typeof VERIFY_PARAMS)[number], string>> & { token: string };

/** The verify parameters among `params`, or null without a token. */
export function magicLinkVerifyParams(params: Record<string, unknown>): MagicLinkVerifyParams | null {
  const out: Partial<MagicLinkVerifyParams> = {};
  for (const key of VERIFY_PARAMS) {
    const value = params[key];
    if (typeof value === "string" && value) out[key] = value;
  }
  return out.token ? { ...out, token: out.token } : null;
}

type MagicLinkVerifier = {
  handler(request: Request): Promise<Response>;
  $context: Promise<{ baseURL: string }>;
};

/**
 * Whether the confirm page itself sent this POST. Page script can forge
 * neither header, so either one is enough: browsers differ in which they send
 * from a page with a no-referrer policy (this one) and what they put in it.
 */
function sentByOwnPage(headers: Headers, origin: string): boolean {
  return headers.get("sec-fetch-site") === "same-origin" || headers.get("origin") === origin;
}

/**
 * Handles the confirm page's button: signs in with the link and answers
 * `{ url }`, where the browser goes next (a link that no longer works goes to
 * its errorCallbackURL). Runs the real verify endpoint through the router, so
 * its callback URL checks, hooks and rate limit all apply.
 */
export async function confirmMagicLink(auth: MagicLinkVerifier, request: Request): Promise<Response> {
  const { baseURL } = await auth.$context;
  if (!sentByOwnPage(request.headers, new URL(baseURL).origin)) {
    return Response.json({ code: "cross_origin" }, { status: 403 });
  }
  const body: unknown = await request.json().catch(() => null);
  const params = body && typeof body === "object" ? magicLinkVerifyParams(body as Record<string, unknown>) : null;
  if (!params) return Response.json({ code: "invalid_request" }, { status: 400 });

  // The guest's or host's own headers: cookies, IP address and user agent.
  const headers = new Headers(request.headers);
  headers.delete("content-type");
  headers.delete("content-length");
  headers.set("sec-fetch-site", "same-origin");
  const verified = await auth.handler(
    new Request(`${baseURL}${MAGIC_LINK_VERIFY_PATH}?${new URLSearchParams(params)}`, { headers }),
  );

  const url = verified.headers.get("location");
  const answer = url
    ? Response.json({ url })
    : Response.json({ code: "verify_failed" }, { status: verified.status >= 400 ? verified.status : 500 });
  answer.headers.set("cache-control", "no-store");
  for (const cookie of verified.headers.getSetCookie()) answer.headers.append("set-cookie", cookie);
  return answer;
}

type VerificationLookup = {
  $context: Promise<{
    internalAdapter: {
      findVerificationValue(identifier: string): Promise<{ value: string; expiresAt: Date | string } | null>;
    };
  }>;
};

/**
 * The email a still-valid magic link signs in to, or null when the link is
 * unknown, used or expired. Reads without consuming, through Better Auth's
 * own adapter, using the plugin's identifier format (plain token storage).
 */
export async function magicLinkEmail(auth: VerificationLookup, token: string): Promise<string | null> {
  if (!token) return null;
  try {
    const ctx = await auth.$context;
    const row = await ctx.internalAdapter.findVerificationValue(`magic-link:${token}`);
    if (!row || new Date(row.expiresAt).getTime() <= Date.now()) return null;
    const parsed = JSON.parse(row.value) as { email?: unknown };
    return typeof parsed.email === "string" ? parsed.email : null;
  } catch {
    return null;
  }
}
