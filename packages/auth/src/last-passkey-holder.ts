import { APIError } from "better-auth";
import { createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { DEMO_ORG_ID } from "@openbookings/mode";

type HookContext = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];

export type MemberFacts = {
  userId: string;
  /** Raw member role; may be comma-separated. */
  role: string;
  hasPasskey: boolean;
};

export type LastPasskeyHolderLookups = {
  /** A member of the organisation by member id or email, or null. */
  findMember: (organizationId: string, memberIdOrEmail: string) => Promise<MemberFacts | null>;
  /**
   * Organisations where this user is owner or admin and has a passkey. The
   * implementation may include the demo organisation; it is skipped here.
   */
  holderOrganizations: (userId: string) => Promise<string[]>;
};

function splitRoles(raw: unknown): string[] {
  const list = typeof raw === "string" ? [raw] : Array.isArray(raw) ? raw : [];
  return list
    .filter((r): r is string => typeof r === "string")
    .flatMap((r) => r.split(","))
    .map((r) => r.trim())
    .filter(Boolean);
}

/** Owner or general manager: the roles the passkey rule is about. */
export function isHolderRole(raw: unknown): boolean {
  return splitRoles(raw).some((r) => r === "owner" || r === "admin");
}

function str(source: unknown, key: string): string | undefined {
  const value = source && typeof source === "object" ? (source as Record<string, unknown>)[key] : undefined;
  return typeof value === "string" && value ? value : undefined;
}

export const LAST_PASSKEY_HOLDER_CODE = "LAST_PASSKEY_HOLDER";
export const LAST_PASSKEY_HOLDER_MESSAGE =
  "This is the last owner or general manager with a passkey. Someone else in those roles needs a passkey first.";

function refusal(): APIError {
  return new APIError("CONFLICT", {
    code: LAST_PASSKEY_HOLDER_CODE,
    message: LAST_PASSKEY_HOLDER_MESSAGE,
  });
}

/**
 * Every hotel keeps at least one owner or general manager with a passkey: it
 * is the team the passkey gate counts on. Refuses removing such a member,
 * demoting them out of both roles, or them deleting their own account, when
 * nobody else in those roles holds a passkey. The demo organisation is never
 * guarded.
 *
 * Residual race, accepted: two simultaneous removals can each see one other
 * holder and leave none. The gate's ownerOrGmOfOrgWithoutHolder then sends the
 * remaining owner or GM to passkey setup on their next request, so the rule
 * restores itself; no lock.
 */
export async function refuseRemovingLastPasskeyHolder(
  ctx: HookContext,
  countOtherHolders: (organizationId: string, excludingUserId: string) => Promise<number>,
  lookups: LastPasskeyHolderLookups,
): Promise<void> {
  const path = ctx.path;
  if (path !== "/organization/remove-member" && path !== "/organization/update-member-role" && path !== "/delete-user") {
    return;
  }
  const session = await getSessionFromCtx(ctx);
  if (!session) return;

  if (path === "/delete-user") {
    for (const orgId of await lookups.holderOrganizations(session.user.id)) {
      if (orgId === DEMO_ORG_ID) continue;
      if ((await countOtherHolders(orgId, session.user.id)) === 0) throw refusal();
    }
    return;
  }

  const body = ctx.body;
  const orgId =
    str(body, "organizationId") ??
    ((session.session as { activeOrganizationId?: string | null }).activeOrganizationId ?? undefined);
  const ref = path === "/organization/remove-member" ? str(body, "memberIdOrEmail") : str(body, "memberId");
  if (!orgId || !ref || orgId === DEMO_ORG_ID) return;

  if (path === "/organization/update-member-role") {
    // Still owner or admin afterwards: nothing is lost. An unreadable role
    // is not a holder role, so it falls through to the check below and is
    // refused when the member is the last holder (the safe outcome).
    const next = (body as { role?: unknown } | undefined)?.role;
    if (isHolderRole(next)) return;
  }

  const member = await lookups.findMember(orgId, ref);
  if (!member || !member.hasPasskey || !isHolderRole(member.role)) return;
  if ((await countOtherHolders(orgId, member.userId)) === 0) throw refusal();
}
