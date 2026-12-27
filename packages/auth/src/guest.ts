import { BRAND_NAME } from "@openbookings/site-config";
import { betterAuth } from "better-auth";
import { createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { lastLoginMethod, magicLink } from "better-auth/plugins";
import { passkey } from "@better-auth/passkey";
import { endpointFailed, refusePlainEmailVerification, refuseStalePasskeyRegistration, refuseUndeliverableNewEmail } from "./guest-hooks";
import { passkeyAccountName } from "./passkey-account-name";
import { appleUserInfo } from "./apple-user-info";
import { lastSignInOptions } from "./last-sign-in";
import { namesFromGoogle } from "./names";
import {
  accountTypeHooksForPool,
  advancedConfig,
  createAuthPool,
  MAGIC_LINK_SEND_PATH,
  magicLinkOptions,
  sharedSessionOptions,
  userAdditionalFields,
  type BaseAuthConfig,
} from "./shared";
import { GUEST_MAGIC_LINK_CONFIRM_PATH, magicLinkConfirmTarget } from "./magic-link-confirm";
import {
  buildGuestLinkValidator,
  buildSocialLinkedNotifier,
  guestAccountLinkingOptions,
  type SocialProvider,
} from "./social-linking";

export type GuestAuthConfig = BaseAuthConfig & {
  googleClientId?: string;
  googleClientSecret?: string;
  appleClientId?: string;
  appleClientSecret?: string;
  /**
   * Account emails. Optional so tests and tooling can build the instance
   * without a mail transport; without them, changing email and deleting the
   * account fail loudly instead of skipping the confirmation.
   */
  /** To the CURRENT address: confirm moving to `newEmail`. */
  sendChangeEmailConfirmation?: (input: { email: string; newEmail: string; url: string }) => Promise<void>;
  /** Whether an address's domain can receive email; asked before a change to it starts. */
  acceptsMail?: (email: string) => Promise<boolean>;
  /** To an address that must prove it is reachable (the new one, during a change). */
  sendVerificationEmail?: (input: { email: string; url: string }) => Promise<void>;
  /** The deletion only happens when this link is opened. */
  sendDeleteAccountVerification?: (input: { email: string; url: string }) => Promise<void>;
  /** Runs before the user row is deleted; throw an APIError to refuse. */
  beforeDeleteUser?: (userId: string) => Promise<void>;
  /** After a passkey is stored; failures are logged, never block. */
  onPasskeyAdded?: (input: { email: string; name: string | null }) => Promise<void>;
  /** After Google or Apple joins an account that already existed; failures are logged, never block. */
  onSocialAccountLinked?: (input: { email: string; provider: SocialProvider }) => Promise<void>;
};

function notConfigured(what: string): never {
  throw new Error(`[auth] ${what} is not configured on the guest instance`);
}

/**
 * Auth instance for apps/web (guest portal). Deliberately mounts no
 * organization or admin endpoints: hitting one on the guest app's
 * /api/auth/* returns 404. Guests sign in with magic link, Google, Apple or
 * a passkey, and are created with account_type 'private'.
 *
 * Guests have no password and no step-up clock. Changing the sign-in email
 * is confirmed from the current inbox and then verified from the new one;
 * deleting the account is confirmed by an emailed link. Adding a passkey
 * needs a verified email and a sign-in from the last 24 hours (guest-hooks.ts).
 */
export function createGuestAuth(config: GuestAuthConfig) {
  const pool = createAuthPool(config.databaseUrl);
  const secureCookies = config.baseURL.startsWith("https://");
  const accountTypeHooks = accountTypeHooksForPool(pool, "private");
  const validateLink = buildGuestLinkValidator(async (userId) => {
    const result = await pool.query<{ account_type: string | null; deleted: boolean }>(
      `SELECT account_type, deleted_at IS NOT NULL AS deleted FROM "user" WHERE id = $1`,
      [userId],
    );
    return result.rows[0];
  });
  const notifySocialLinked = buildSocialLinkedNotifier(
    async (userId) => {
      const result = await pool.query<{ email: string; createdAt: Date }>(
        `SELECT email, "createdAt" FROM "user" WHERE id = $1`,
        [userId],
      );
      return result.rows[0];
    },
    async (input) => {
      await config.onSocialAccountLinked?.(input);
    },
  );

  return betterAuth({
    baseURL: config.baseURL,
    secret: config.secret,
    database: pool,
    user: {
      additionalFields: userAdditionalFields,
      // Google or Apple joining an existing account: never a hotel account
      // (social-linking.ts).
      validateUserInfo: validateLink,
      changeEmail: {
        enabled: true,
        sendChangeEmailConfirmation: async ({ user, newEmail, url }) => {
          if (!config.sendChangeEmailConfirmation) notConfigured("sendChangeEmailConfirmation");
          await config.sendChangeEmailConfirmation({ email: user.email, newEmail, url });
        },
      },
      deleteUser: {
        enabled: true,
        // Always set: without it Better Auth deletes on the spot.
        sendDeleteAccountVerification: async ({ user, url }) => {
          if (!config.sendDeleteAccountVerification) notConfigured("sendDeleteAccountVerification");
          await config.sendDeleteAccountVerification({ email: user.email, url });
        },
        deleteTokenExpiresIn: 60 * 60,
        beforeDelete: async (user) => {
          await config.beforeDeleteUser?.(user.id);
        },
      },
    },
    // Only the change-email flow sends verification mail (to the new
    // address). Nothing else may: no mail on sign-up (an OAuth sign-up with an
    // unverified email would otherwise get one), the no-session resend route
    // is disabled below, and the plain verify-email promotion is refused
    // (GHSA-j524-cj9r-hjxv).
    emailVerification: {
      sendVerificationEmail: async ({ user, url }) => {
        if (!config.sendVerificationEmail) notConfigured("sendVerificationEmail");
        await config.sendVerificationEmail({ email: user.email, url });
      },
      sendOnSignUp: false,
      beforeEmailVerification: refusePlainEmailVerification,
      expiresIn: 60 * 60,
    },
    session: sharedSessionOptions,
    // Google and Apple sign in to the guest account that already has the
    // email, and add themselves to it (social-linking.ts).
    account: guestAccountLinkingOptions,
    advanced: advancedConfig(config.cookiePrefix, secureCookies),
    databaseHooks: {
      ...accountTypeHooks,
      account: { create: { after: notifySocialLinked } },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        // A magic link opened from outside the app stops at the confirm page
        // first (magic-link-confirm.ts, GHSA-574j-vjcf-364v).
        const confirm = magicLinkConfirmTarget(
          ctx.path,
          ctx.request?.url,
          ctx.headers?.get("sec-fetch-site"),
          GUEST_MAGIC_LINK_CONFIRM_PATH,
          ctx.context.baseURL,
        );
        if (confirm) throw ctx.redirect(confirm);
        await refuseStalePasskeyRegistration(ctx);
        await refuseUndeliverableNewEmail(ctx, config.acceptsMail);
        // The browser offers the passkey under the guest's email.
        return passkeyAccountName(ctx);
      }),
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/passkey/verify-registration" || endpointFailed(ctx.context.returned)) return;
        const session = ctx.context.session ?? (await getSessionFromCtx(ctx).catch(() => null));
        const user = session?.user;
        if (!user?.email || !config.onPasskeyAdded) return;
        const name = (ctx.body as { name?: unknown } | undefined)?.name;
        await config
          .onPasskeyAdded({ email: user.email, name: typeof name === "string" && name ? name : null })
          .catch((err) => console.error("[auth] passkey-added email failed:", err));
      }),
    },
    plugins: [
      magicLink(magicLinkOptions(config)),
      lastLoginMethod(lastSignInOptions),
      passkey({
        rpID: new URL(config.baseURL).hostname,
        rpName: BRAND_NAME,
        origin: config.baseURL,
      }),
    ],
    socialProviders: {
      ...(config.googleClientId && config.googleClientSecret
        ? {
          google: {
            clientId: config.googleClientId,
            clientSecret: config.googleClientSecret,
            // No session for an email the provider has not verified: it could
            // be someone else's address (GHSA-gv93-27wp-8wff). Safe only with
            // sendOnSignUp: false above, or the refused sign-up would be sent
            // a plain verification mail.
            requireEmailVerification: true,
            // Shapes the user on creation only; overrideUserInfoOnSignIn stays off.
            mapProfileToUser: (profile) => namesFromGoogle(profile) ?? {},
          },
        }
        : {}),
      ...(config.appleClientId && config.appleClientSecret
        ? {
          apple: {
            clientId: config.appleClientId,
            clientSecret: config.appleClientSecret,
            // No session for an email the provider has not verified: it could
            // be someone else's address (GHSA-gv93-27wp-8wff). Safe only with
            // sendOnSignUp: false above, or the refused sign-up would be sent
            // a plain verification mail.
            requireEmailVerification: true,
            // Replaces the default getUserInfo (which would bypass
            // mapProfileToUser anyway) to read Apple's real firstName/lastName.
            getUserInfo: appleUserInfo,
          },
        }
        : {}),
    },
    trustedOrigins: config.trustedOrigins ?? [],
    // Sign-in links are asked for through apps/web/app/api/auth/login-link,
    // which caps mails per address and per IP and refuses business accounts,
    // then calls auth.api.signInMagicLink server-side. The raw route skipped
    // all of that (GHSA-84r6-cr7m-cvh3). /magic-link/verify stays reachable.
    //
    // /send-verification-email: with no session it mailed a verify link for
    // any unverified row, including one someone else had squatted; no guest
    // flow uses it (GHSA-j524-cj9r-hjxv).
    disabledPaths: [MAGIC_LINK_SEND_PATH, "/send-verification-email"],
  });
}
