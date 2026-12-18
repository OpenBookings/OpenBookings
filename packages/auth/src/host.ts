import { alertOwnerEmails } from "./alert-owners";
import { demoOrgReadError, demoOrgReadRefused, isDemoOrgReadPath, namesOrganization, refuseDemoOrg } from "./demo-org-guard";
import { betterAuth, APIError } from "better-auth";
import { magicLink, organization, admin, twoFactor } from "better-auth/plugins";
import { createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { passkey } from "@better-auth/passkey";
import { ac, roles } from "@openbookings/authz/permissions";
import {
  accountLinkingOptions,
  accountTypeHooksForPool,
  advancedConfig,
  createAuthPool,
  MAGIC_LINK_SEND_PATH,
  magicLinkOptions,
  sessionVerificationStamp,
  sharedSessionOptions,
  userAdditionalFields,
  type BaseAuthConfig,
} from "./shared";
import { locationFromHeaders, type SignInLocation } from "./location";
import { createStepUpHooks } from "./step-up-hooks";
import { passkeyAccountName } from "./passkey-account-name";
import { refuseLastPasskeyRemoval } from "./last-passkey";
import { refuseRemovingLastPasskeyHolder } from "./last-passkey-holder";
import { refuseWhileGated } from "./passkey-gate-hook";
import { readPasskeyGateFacts } from "./passkey-gate";
import { reassignPropertiesFromFormerOwner } from "./owner-sync";
import { namesFromGoogle } from "./names";
import { HOST_MAGIC_LINK_CONFIRM_PATH, magicLinkConfirmTarget } from "./magic-link-confirm";
import { INVITATION_EXPIRES_IN_SECONDS } from "./invitation";

export type { SignInLocation } from "./location";

export type SecurityAlert = {
  event: "new-device-sign-in";
  /** The signing-in host. */
  userId: string;
  userEmail: string;
  ip: string | null;
  userAgent: string | null;
  /** From Cloudflare's geolocation headers; null when unavailable. */
  location: SignInLocation | null;
  /** Emails of the org's owners (includes the user if they are one). */
  ownerEmails: string[];
};

export type HostAuthConfig = BaseAuthConfig & {
  googleClientId?: string;
  googleClientSecret?: string;
  /**
   * Sign-in from a device with no prior sign-in on record notifies all org
   * owners (task 17). Optional so tests and tooling can construct the
   * instance without a mail transport; when absent, the event is still
   * written to audit_log.
   */
  sendSecurityAlert?: (alert: SecurityAlert) => Promise<void>;
  /**
   * Fire-and-forget feed of host-portal auth events (task 17), e.g. into
   * Tirreno. Called after the audit_log row is written; failures are
   * swallowed — risk tooling must never block a sign-in.
   */
  /**
   * Emails an invitation to join an organization. Optional so tests and
   * tooling can construct the instance without a mail transport; without it
   * an invitation is still created, and its link can be shared by hand.
   */
  sendInvitationEmail?: (invite: HostInvitationEmail) => Promise<void>;
  onAuthEvent?: (event: {
    action: "auth.sign-in";
    userId: string;
    ip: string | null;
    userAgent: string | null;
    newDevice: boolean;
  }) => Promise<void>;
};


export type HostInvitationEmail = {
  invitationId: string;
  email: string;
  role: string;
  organizationName: string;
  inviterName: string;
  expiresAt: Date;
};

/**
 * Idle host sessions end after this long; activity extends them hourly. The
 * Privacy notice for hosts states it, and the host-retention job deletes the
 * rows once they have expired.
 */
export const HOST_SESSION_EXPIRES_IN_SECONDS = 60 * 60 * 24;

/** How long an invitation stays open: invitation.ts, so client components can state it too. */
export { INVITATION_EXPIRES_IN_SECONDS };

/**
 * Auth instance for apps/business (host portal). Mounts the organization
 * plugin (with the shared access-control statement from packages/authz),
 * the admin plugin (staff endpoints; every admin-plugin user field is
 * input:false, so `role` cannot be set at signup — verified against 1.6.25
 * schema source), passkeys, and TOTP two-factor (which owns recovery codes —
 * the passkey plugin has none; verified against plugin source).
 */
export function createHostAuth(config: HostAuthConfig) {
  const pool = createAuthPool(config.databaseUrl);
  const secureCookies = config.baseURL.startsWith("https://");
  const baseHooks = accountTypeHooksForPool(pool, "business");

  /**
   * A role change or removal must take effect now, not when the cookie
   * cache expires: delete the member's sessions so the next request
   * re-authenticates. Better Auth's hooks don't expose the internal
   * adapter here, so this goes straight at the session table.
   */
  const revokeUserSessions = async (userId: string) => {
    await pool.query(`DELETE FROM "session" WHERE "userId" = $1`, [userId]);
  };

  /**
   * Last-owner guard: Stripe Connect and the signed Host Agreement are
   * bound to the owner identity, so the final owner can never be removed
   * or demoted.
   */
  const assertNotLastOwner = async (organizationId: string, memberId: string) => {
    const result = await pool.query<{ id: string }>(
      `SELECT id FROM "member" WHERE "organizationId" = $1 AND role = 'owner'`,
      [organizationId],
    );
    const owners = result.rows.map((row) => row.id);
    if (owners.length === 1 && owners[0] === memberId) {
      throw new APIError("BAD_REQUEST", {
        message:
          "This member is the organization's last owner. Transfer ownership before removing or demoting them.",
      });
    }
  };

  /**
   * The step-up gate's view of the database. Everything it decides on is read
   * here, never from the cookie cache.
   */
  const stepUp = createStepUpHooks({
    // Both clocks and whether the user has a factor, in one query, so the
    // answer is about one consistent moment.
    getState: async (sessionId) => {
      const result = await pool.query<{
        lastVerifiedAt: Date | null;
        lastFactorVerifiedAt: Date | null;
        hasFactor: boolean;
      }>(
        `SELECT s."lastVerifiedAt",
                s."lastFactorVerifiedAt",
                (COALESCE(u."twoFactorEnabled", FALSE)
                  OR EXISTS (SELECT 1 FROM "passkey" p WHERE p."userId" = s."userId")) AS "hasFactor"
         FROM "session" s
         JOIN "user" u ON u.id = s."userId"
         WHERE s.id = $1`,
        [sessionId],
      );
      return result.rows[0] ?? null;
    },
    stampFactor: async (sessionId) => {
      await pool.query(
        `UPDATE "session"
           SET "lastVerifiedAt" = NOW(), "lastFactorVerifiedAt" = NOW()
         WHERE id = $1`,
        [sessionId],
      );
    },
    retireSession: async (sessionId) => {
      await pool.query(`DELETE FROM "session" WHERE id = $1`, [sessionId]);
    },
    // Wrong codes from a signed-in session, counted in audit_log so the limit
    // holds across instances and leaves a trace of the attempt.
    recentFactorFailures: async (userId) => {
      const result = await pool.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM audit_log
         WHERE action = 'auth.factor-failed' AND actor_user_id = $1
           AND created_at > NOW() - INTERVAL '15 minutes'`,
        [userId],
      );
      return Number(result.rows[0]?.n ?? 0);
    },
    recordFactorFailure: async (userId) => {
      await pool.query(
        `INSERT INTO audit_log (action, actor_user_id) VALUES ('auth.factor-failed', $1)`,
        [userId],
      );
    },
  });

  /**
   * New-device detection (task 17): every sign-in is recorded in audit_log;
   * a sign-in whose user-agent has never been seen for this user notifies
   * all org owners. audit_log survives session expiry, so a routine
   * next-day sign-in from the same browser is not a false positive.
   */
  const recordSignInAndAlert = async (
    session: {
      userId: string;
      ipAddress?: string | null;
      userAgent?: string | null;
    },
    headers: Headers | null | undefined,
  ) => {
    const ua = session.userAgent ?? null;
    const seen = await pool.query(
      `SELECT 1 FROM audit_log
       WHERE action = 'auth.sign-in' AND actor_user_id = $1
         AND user_agent IS NOT DISTINCT FROM $2
       LIMIT 1`,
      [session.userId, ua],
    );
    const isNewDevice = seen.rowCount === 0;
    await pool.query(
      `INSERT INTO audit_log (action, actor_user_id, ip, user_agent, detail)
       VALUES ('auth.sign-in', $1, $2, $3, $4)`,
      [
        session.userId,
        session.ipAddress ?? null,
        ua,
        JSON.stringify({ newDevice: isNewDevice }),
      ],
    );
    config
      .onAuthEvent?.({
        action: "auth.sign-in",
        userId: session.userId,
        ip: session.ipAddress ?? null,
        userAgent: ua,
        newDevice: isNewDevice,
      })
      .catch((err) => console.error("[auth] onAuthEvent failed:", err));
    if (!isNewDevice || !config.sendSecurityAlert) return;
    const ownerEmails = await alertOwnerEmails(pool, session.userId);
    const user = await pool.query<{ email: string }>(
      `SELECT email FROM "user" WHERE id = $1`,
      [session.userId],
    );
    const userEmail = user.rows[0]?.email;
    if (!userEmail) return;
    await config.sendSecurityAlert({
      event: "new-device-sign-in",
      userId: session.userId,
      userEmail,
      ip: session.ipAddress ?? null,
      userAgent: ua,
      location: locationFromHeaders(headers),
      ownerEmails,
    });
  };

  return betterAuth({
    baseURL: config.baseURL,
    secret: config.secret,
    database: pool,
    user: { additionalFields: userAdditionalFields },
    session: {
      freshAge: sharedSessionOptions.freshAge,
      // Shorter lifetime than the guest app (task 17): idle host sessions
      // die after 24h; activity extends them hourly.
      expiresIn: HOST_SESSION_EXPIRES_IN_SECONDS,
      updateAge: 60 * 60,
      // Shorter cache than the guest app's 5 minutes: a demoted admin
      // retains the permissions baked into the signed cookie until it
      // expires, so the host portal caps that exposure at 60s (plus
      // explicit revocation in the member hooks below).
      cookieCache: {
        enabled: true,
        maxAge: 60,
      },
      additionalFields: {
        ...sharedSessionOptions.additionalFields,
        lastVerifiedAt: {
          type: "date",
          required: false,
          input: false,
        },
        // Stamped only by a passkey / authenticator / backup-code check.
        lastFactorVerifiedAt: {
          type: "date",
          required: false,
          input: false,
        },
      },
    },
    account: accountLinkingOptions,
    advanced: advancedConfig(config.cookiePrefix, secureCookies),
    databaseHooks: {
      ...baseHooks,
      session: {
        create: {
          before: async (session) => {
            const result = await baseHooks.session.create.before(session);
            // Signing in IS a verification: the step-up clock starts now,
            // except for impersonation sessions (see sessionVerificationStamp).
            return { data: sessionVerificationStamp(result.data) };
          },
          after: async (session, ctx) => {
            try {
              await recordSignInAndAlert(
                session,
                ctx?.headers ?? ctx?.request?.headers,
              );
            } catch (err) {
              // Alerting must never block a sign-in.
              console.error("[auth] new-device alert failed:", err);
            }
          },
        },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        // A magic link opened from outside the app stops at the confirm page
        // first (magic-link-confirm.ts, GHSA-574j-vjcf-364v).
        const confirm = magicLinkConfirmTarget(
          ctx.path,
          ctx.request?.url,
          ctx.headers?.get("sec-fetch-site"),
          HOST_MAGIC_LINK_CONFIRM_PATH,
          ctx.context.baseURL,
        );
        if (confirm) throw ctx.redirect(confirm);
        // First: the passkey gate (passkey-gate-hook.ts). A session that must
        // confirm with its passkey, or add one, reaches only the endpoints that
        // get it there.
        await refuseWhileGated(ctx, (input) =>
          readPasskeyGateFacts(
            async <T>(text: string, values: unknown[]) => (await pool.query(text, values)).rows as T[],
            input,
          ),
        );
        // Then: the demo organisation's member list is not for hosts to read.
        // The session is looked up only when the request names no organisation
        // (Better Auth then falls back to the active one).
        const activeOrganizationId =
          isDemoOrgReadPath(ctx.path) && !namesOrganization(ctx.query, ctx.body)
            ? ((ctx.context.session ?? (await getSessionFromCtx(ctx).catch(() => null)))?.session
                ?.activeOrganizationId ?? null)
            : null;
        if (demoOrgReadRefused(ctx.path, ctx.query, ctx.body, activeOrganizationId)) {
          throw demoOrgReadError();
        }
        // Before the step-up gate, so a refusal that is certain does not cost
        // the host a passkey prompt first.
        await refuseLastPasskeyRemoval(ctx, async (userId) => {
          const count = await pool.query<{ n: string }>(
            `SELECT count(*)::text AS n FROM "passkey" WHERE "userId" = $1`,
            [userId],
          );
          return Number(count.rows[0]?.n ?? 0);
        });
        // Every hotel keeps an owner or general manager with a passkey.
        await refuseRemovingLastPasskeyHolder(
          ctx,
          async (organizationId, excludingUserId) => {
            const count = await pool.query<{ n: string }>(
              `SELECT count(*)::text AS n FROM "member" m
                WHERE m."organizationId" = $1 AND m."userId" <> $2
                  AND m.role ~ '(^|,)\\s*(owner|admin)\\s*(,|$)'
                  AND EXISTS (SELECT 1 FROM "passkey" p WHERE p."userId" = m."userId")`,
              [organizationId, excludingUserId],
            );
            return Number(count.rows[0]?.n ?? 0);
          },
          {
            findMember: async (organizationId, ref) => {
              const found = await pool.query<{ userId: string; role: string; hasPasskey: boolean }>(
                `SELECT m."userId", m.role,
                        EXISTS (SELECT 1 FROM "passkey" p WHERE p."userId" = m."userId") AS "hasPasskey"
                   FROM "member" m JOIN "user" u ON u.id = m."userId"
                  WHERE m."organizationId" = $1 AND (m.id = $2 OR lower(u.email) = lower($2))
                  LIMIT 1`,
                [organizationId, ref],
              );
              return found.rows[0] ?? null;
            },
            holderOrganizations: async (userId) => {
              const found = await pool.query<{ organizationId: string }>(
                `SELECT m."organizationId" FROM "member" m
                  WHERE m."userId" = $1
                    AND m.role ~ '(^|,)\\s*(owner|admin)\\s*(,|$)'
                    AND EXISTS (SELECT 1 FROM "passkey" p WHERE p."userId" = m."userId")`,
                [userId],
              );
              return found.rows.map((r) => r.organizationId);
            },
          },
        );
        // Step-up gate: see step-up-hooks.ts.
        await stepUp.before(ctx);
        // Last: everything above only refuses, this rewrites the request.
        return passkeyAccountName(ctx);
      }),
      after: createAuthMiddleware(async (ctx) => {
        // A successful re-verification restarts the step-up clocks. After
        // hooks run for failed requests too; step-up-hooks.ts checks.
        await stepUp.after(ctx);
      }),
    },
    plugins: [
      magicLink(magicLinkOptions(config)),
      organization({
        ac,
        roles,
        creatorRole: "owner",
        // Organizations are created by completeOnboarding (SQL, with the Host
        // Agreement and Stripe account behind them), never by a host calling
        // /organization/create. Left on, any signed-in host could mint
        // unlimited empty orgs, each a place to open support tickets from and
        // a way to confuse the "which org is mine" lookups that fall back to
        // a user's only membership.
        allowUserToCreateOrganization: false,
        invitationExpiresIn: INVITATION_EXPIRES_IN_SECONDS,
        // Inviting someone already invited replaces the old invitation, so a
        // corrected role or property list never leaves two open links.
        cancelPendingInvitationsOnReInvite: true,
        sendInvitationEmail: config.sendInvitationEmail
          ? async ({ id, email, role, organization: org, inviter, invitation }) => {
            await config.sendInvitationEmail!({
              invitationId: id,
              email,
              role,
              organizationName: org.name,
              inviterName: inviter.user.name?.trim() || inviter.user.email,
              expiresAt: new Date(invitation.expiresAt),
            });
          }
          : undefined,
        organizationHooks: {
          // The properties chosen at invite time become the new member's
          // property access. One statement, so a failure leaves nothing half
          // copied; an org-wide role simply has no rows to copy.
          afterAcceptInvitation: async ({ invitation, member, user, organization: org }) => {
            await pool.query(
              `INSERT INTO property_access (member_id, property_id)
               SELECT $1, ipa.property_id
               FROM invitation_property_access ipa
               JOIN properties p ON p.id = ipa.property_id AND p.organization_id = $3
               WHERE ipa.invitation_id = $2
               ON CONFLICT DO NOTHING`,
              [member.id, invitation.id, org.id],
            );
            await pool.query(
              `INSERT INTO audit_log (action, actor_user_id, target_user_id, organization_id, detail)
               VALUES ('member.invitation-accepted', $1, $1, $2, $3)`,
              [user.id, org.id, JSON.stringify({ invitationId: invitation.id, role: member.role })],
            ).catch((error: unknown) => {
              // The member already exists; failing here would only hide that.
              console.error("[auth] invitation audit write failed:", error instanceof Error ? error.message : error);
            });
          },
          beforeRemoveMember: async ({ member, organization: org }) => {
            refuseDemoOrg(org.id);
            if (member.role === "owner") {
              await assertNotLastOwner(org.id, member.id);
            }
          },
          beforeCreateInvitation: async ({ organization: org }) => {
            refuseDemoOrg(org.id);
          },
          // Better Auth passes only the changed fields as `organization`
          // here, so the organisation id comes from the acting member.
          beforeUpdateOrganization: async ({ member }) => {
            refuseDemoOrg(member.organizationId);
          },
          beforeDeleteOrganization: async ({ organization: org }) => {
            refuseDemoOrg(org.id);
          },
          afterRemoveMember: async ({ user, organization: org }) => {
            await reassignPropertiesFromFormerOwner(pool, {
              organizationId: org.id,
              userId: user.id,
            });
            await revokeUserSessions(user.id);
          },
          beforeUpdateMemberRole: async ({ member, newRole, organization: org }) => {
            refuseDemoOrg(org.id);
            if (member.role === "owner" && newRole !== "owner") {
              await assertNotLastOwner(org.id, member.id);
            }
          },
          afterUpdateMemberRole: async ({ user, organization: org }) => {
            await reassignPropertiesFromFormerOwner(pool, {
              organizationId: org.id,
              userId: user.id,
            });
            await revokeUserSessions(user.id);
          },
        },
      }),
      admin({
        // Platform staff role, unrelated to org member roles. Nobody gets it
        // via any request input (input:false on the field); it is only ever
        // granted by an existing admin or directly in the database.
        adminRoles: ["admin"],
        // Impersonation sessions die after 30 minutes no matter what.
        impersonationSessionDuration: 30 * 60,
      }),
      passkey({
        rpID: new URL(config.baseURL).hostname,
        rpName: "OpenBookings",
        origin: config.baseURL,
      }),
      // TOTP fallback for step-up, and the owner of recovery codes: backup
      // codes are generated when a host enables two-factor (the passkey
      // plugin exposes none — verified against plugin source).
      twoFactor({
        issuer: "OpenBookings",
        // Hosts sign in with magic link or OAuth and have no password;
        // without this, /two-factor/enable would demand one. Users who do
        // have a credential account still must provide their password
        // (shouldRequirePassword checks per-user).
        allowPasswordless: true,
      }),
    ],
    socialProviders: {
      ...(config.googleClientId && config.googleClientSecret
        ? {
          google: {
            clientId: config.googleClientId,
            clientSecret: config.googleClientSecret,
            // Google reports a trustworthy email_verified; no session
            // without it.
            requireEmailVerification: true,
            // Shapes the user on creation only; overrideUserInfoOnSignIn stays off.
            mapProfileToUser: (profile) => namesFromGoogle(profile) ?? {},
          },
        }
        : {}),
    },
    trustedOrigins: config.trustedOrigins ?? [],
    // The stock impersonation route takes no reason and writes no audit_log
    // row. It stays callable server-side (auth.api.impersonateUser, which is
    // what impersonateWithAudit uses) but is not reachable over HTTP through
    // the /api/auth catch-all.
    //
    // /organization/leave is disabled too: it deletes the membership without
    // running the organizationHooks (owner sync, thread host move, session
    // revocation), and no UI uses it.
    //
    // /sign-in/magic-link: sign-in links are asked for through
    // apps/business/app/api/auth/login-link, which caps mails per address and
    // per IP and refuses guest accounts, then calls auth.api.signInMagicLink
    // server-side. The raw route skipped all of that (GHSA-84r6-cr7m-cvh3).
    // /magic-link/verify, the link itself, stays reachable.
    disabledPaths: ["/admin/impersonate-user", "/organization/leave", MAGIC_LINK_SEND_PATH],
  });
}

/**
 * Recovery cooldown (task 16, hard rule): no recovery path may change the
 * payout destination inside the cooldown window. Staff-triggered credential
 * resets write an audit_log row with action 'recovery.credential-reset';
 * the payout-destination endpoint must call this and refuse while it
 * returns a date in the future.
 */
export const RECOVERY_PAYOUT_COOLDOWN_HOURS = 72;

export async function payoutChangeBlockedUntil(
  queryOne: <T>(text: string, values?: unknown[]) => Promise<T | null>,
  userId: string,
): Promise<Date | null> {
  const row = await queryOne<{ created_at: Date | string }>(
    `SELECT created_at FROM audit_log
     WHERE action = 'recovery.credential-reset' AND target_user_id = $1
     ORDER BY created_at DESC LIMIT 1`,
    [userId],
  );
  if (!row) return null;
  const until = new Date(
    new Date(row.created_at).getTime() + RECOVERY_PAYOUT_COOLDOWN_HOURS * 3600 * 1000,
  );
  return until.getTime() > Date.now() ? until : null;
}

/**
 * Impersonation wrapper (task 13): never call auth.api.impersonateUser
 * directly. Requires a typed reason and writes the audit_log row with the
 * acting staff id, target, reason, IP, and UA before the impersonated
 * session is created. The session lifetime cap comes from
 * impersonationSessionDuration above.
 */
export async function impersonateWithAudit(
  auth: ReturnType<typeof createHostAuth>,
  input: {
    targetUserId: string;
    reason: string;
    actorStaffUserId: string;
    ip: string | null;
    userAgent: string | null;
    headers: Headers;
    /** Audit sink — packages/db query; injected to keep this testable. */
    writeAudit: (event: {
      action: "impersonation.start";
      actor_user_id: string;
      target_user_id: string;
      reason: string;
      ip: string | null;
      user_agent: string | null;
    }) => Promise<void>;
  },
) {
  const reason = input.reason.trim();
  if (reason.length < 10) {
    throw new Error(
      "Impersonation requires a reason of at least 10 characters (ticket ref + why).",
    );
  }
  await input.writeAudit({
    action: "impersonation.start",
    actor_user_id: input.actorStaffUserId,
    target_user_id: input.targetUserId,
    reason,
    ip: input.ip,
    user_agent: input.userAgent,
  });
  return auth.api.impersonateUser({
    body: { userId: input.targetUserId },
    headers: input.headers,
  });
}
