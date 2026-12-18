import { DEMO_ORG_ID } from "@openbookings/mode";

export type PasskeyGateFacts = {
  impersonating: boolean;
  userHasPasskey: boolean;
  /** session."lastFactorVerifiedAt" IS NOT NULL */
  sessionFactorVerified: boolean;
  /** "user".passkey_setup_skipped_at IS NOT NULL */
  skippedSetup: boolean;
  /** member of a non-demo org with onboarding_completed_at */
  memberOfCompletedOrg: boolean;
  /** member of a non-demo org whose auth_policy->>'requirePasskey' = 'true' */
  anyOrgRequiresPasskey: boolean;
  /** owner/admin of a non-demo completed org where no owner/admin has a passkey */
  ownerOrGmOfOrgWithoutHolder: boolean;
  /** member of no non-demo organisation */
  newAccount: boolean;
  /** a pending, unexpired invitation to the user's email (case-insensitive) */
  hasPendingInvitation: boolean;
};

export type PasskeyGateDecision = "allow" | "confirm" | "setup-required" | "setup-optional";

export const PASSKEY_GATE_PATHS = { setup: "/security/setup", confirm: "/security/confirm" } as const;

export function passkeyGateDecision(f: PasskeyGateFacts): PasskeyGateDecision {
  if (f.impersonating) return "allow";
  if (f.userHasPasskey) return f.sessionFactorVerified ? "allow" : "confirm";
  if (f.anyOrgRequiresPasskey || f.ownerOrGmOfOrgWithoutHolder) return "setup-required";
  // A new account adds its passkey before onboarding, unless it arrived by
  // invitation: the invitation link has to work first. A pending invitation
  // exempts the account everywhere (also /onboarding); if they create their
  // own hotel instead, ownerOrGmOfOrgWithoutHolder sends them to setup when
  // onboarding completes.
  if (f.newAccount && !f.hasPendingInvitation) return "setup-required";
  if (f.memberOfCompletedOrg && !f.skippedSetup) return "setup-optional";
  return "allow";
}

// One statement. It trusts the ids it is given: the caller must pass ids from
// a verified session row, never from the cookie. An unknown user or session
// yields all-false facts (which decide "allow"). The demo organisation ($3) is
// ignored by every org-based fact.
const FACTS_SQL = `
SELECT
  EXISTS (SELECT 1 FROM "passkey" p WHERE p."userId" = $1) AS "userHasPasskey",
  EXISTS (SELECT 1 FROM "session" s WHERE s.id = $2 AND s."userId" = $1 AND s."lastFactorVerifiedAt" IS NOT NULL) AS "sessionFactorVerified",
  EXISTS (SELECT 1 FROM "user" u WHERE u.id = $1 AND u.passkey_setup_skipped_at IS NOT NULL) AS "skippedSetup",
  EXISTS (
    SELECT 1 FROM "member" m
    JOIN org_profile op ON op.organization_id = m."organizationId"
    WHERE m."userId" = $1 AND m."organizationId" <> $3 AND op.onboarding_completed_at IS NOT NULL
  ) AS "memberOfCompletedOrg",
  EXISTS (
    SELECT 1 FROM "member" m
    JOIN org_profile op ON op.organization_id = m."organizationId"
    WHERE m."userId" = $1 AND m."organizationId" <> $3 AND op.auth_policy->>'requirePasskey' = 'true'
  ) AS "anyOrgRequiresPasskey",
  EXISTS (
    SELECT 1 FROM "member" m
    JOIN org_profile op ON op.organization_id = m."organizationId"
    WHERE m."userId" = $1 AND m."organizationId" <> $3 AND m.role IN ('owner', 'admin')
      AND op.onboarding_completed_at IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM "member" h
        JOIN "passkey" hp ON hp."userId" = h."userId"
        WHERE h."organizationId" = m."organizationId" AND h.role IN ('owner', 'admin')
      )
  ) AS "ownerOrGmOfOrgWithoutHolder",
  (
    EXISTS (SELECT 1 FROM "user" nu WHERE nu.id = $1)
    AND NOT EXISTS (SELECT 1 FROM "member" m WHERE m."userId" = $1 AND m."organizationId" <> $3)
  ) AS "newAccount",
  EXISTS (
    SELECT 1 FROM "invitation" i
    JOIN "user" iu ON iu.id = $1
    WHERE lower(i.email) = lower(iu.email) AND i."organizationId" <> $3 AND i.status = 'pending' AND i."expiresAt" > now()
  ) AS "hasPendingInvitation"
`;

type FactsRow = Omit<PasskeyGateFacts, "impersonating">;

export async function readPasskeyGateFacts(
  query: <T>(text: string, values: unknown[]) => Promise<T[]>,
  input: { userId: string; sessionId: string; impersonating: boolean },
): Promise<PasskeyGateFacts> {
  const [row] = await query<FactsRow>(FACTS_SQL, [input.userId, input.sessionId, DEMO_ORG_ID]);
  return {
    impersonating: input.impersonating,
    userHasPasskey: row?.userHasPasskey ?? false,
    sessionFactorVerified: row?.sessionFactorVerified ?? false,
    skippedSetup: row?.skippedSetup ?? false,
    memberOfCompletedOrg: row?.memberOfCompletedOrg ?? false,
    anyOrgRequiresPasskey: row?.anyOrgRequiresPasskey ?? false,
    ownerOrGmOfOrgWithoutHolder: row?.ownerOrGmOfOrgWithoutHolder ?? false,
    newAccount: row?.newAccount ?? false,
    hasPendingInvitation: row?.hasPendingInvitation ?? false,
  };
}
