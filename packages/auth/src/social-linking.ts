/**
 * Google and Apple on the guest portal: a guest who first signed in with an
 * email link (or the other provider) and then presses Google or Apple signs in
 * to that same account, which gains the new sign-in method.
 *
 * Linking is implicit only here. The host portal keeps `accountLinkingOptions`
 * (shared.ts): it has no social providers, and nothing may attach a sign-in
 * method to a host account from the guest side.
 *
 * Both directions already open the same inbox: an account made with Google can
 * sign in with an email link. So a link needs no more proof than an email link
 * does, as long as the provider vouches for the address. The guest sees an
 * email afterwards all the same, as when a passkey is added.
 */

/** The `?error=` a guest lands on when Google or Apple returns a hotel account's email. */
export const BUSINESS_ACCOUNT_ERROR = "business_account";

export const guestAccountLinkingOptions = {
  accountLinking: {
    enabled: true,
    disableImplicitLinking: false,
    // None trusted by name: Better Auth then links only when the provider says
    // the email is verified (Google's email_verified, Apple's id token).
    trustedProviders: [] as string[],
    // The existing account must have proven its address too (an email-link
    // account has; it was created by opening the link).
    requireLocalEmailVerified: true,
  },
};

type LinkUser = { account_type: string | null; deleted: boolean } | null | undefined;
type ValidateInput = { user: { id?: unknown }; source: { action?: string } };

/**
 * `user.validateUserInfo` for the guest instance. Better Auth calls it right
 * before it adds an account row to an existing user; an `{ error }` makes it
 * stop and redirect to the error URL with `?error=<code>`.
 *
 * A hotel account never gains a guest sign-in method: before this, the
 * session hook refused it after the account row was written, leaving an
 * orphan row on a user who never asked for it.
 */
export function buildGuestLinkValidator(getUser: (userId: string) => Promise<LinkUser>) {
  return async ({ user, source }: ValidateInput): Promise<{ error: string } | undefined> => {
    if (source.action !== "link-account") return undefined;
    const row = typeof user.id === "string" ? await getUser(user.id) : null;
    if (!row || row.deleted) return { error: "unable_to_link_account" };
    if (row.account_type !== "private") return { error: BUSINESS_ACCOUNT_ERROR };
    return undefined;
  };
}

/**
 * Sign-ups write the user and its first account row within the same request.
 * An account row this long after its user is a sign-in method added to an
 * account that already existed.
 */
export const NEW_USER_WINDOW_MS = 60_000;

export type SocialProvider = "google" | "apple";

const SOCIAL_PROVIDERS = new Set<string>(["google", "apple"]);

type LinkedAccount = { userId: string; providerId: string; createdAt?: Date | string | null };
type LinkedUser = { email: string; createdAt: Date | string } | null | undefined;

/** `databaseHooks.account.create.after`: emails the guest when Google or Apple joins their account. */
export function buildSocialLinkedNotifier(
  getUser: (userId: string) => Promise<LinkedUser>,
  notify: (input: { email: string; provider: SocialProvider }) => Promise<void>,
) {
  return async (account: LinkedAccount): Promise<void> => {
    if (!SOCIAL_PROVIDERS.has(account.providerId)) return;
    try {
      const user = await getUser(account.userId);
      if (!user) return;
      const linkedAt = new Date(account.createdAt ?? Date.now()).getTime();
      if (linkedAt - new Date(user.createdAt).getTime() < NEW_USER_WINDOW_MS) return;
      await notify({ email: user.email, provider: account.providerId as SocialProvider });
    } catch (err) {
      console.error("[auth] sign-in method added email failed:", err);
    }
  };
}
