import { revalidatePath } from "next/cache";
import { queryOne } from "@openbookings/db";
import { purgePropertyPage } from "@/lib/purge-property-page";
import { stillNeeded, type GoLiveBlocker, type StripeState } from "./checklist";
import { loadGoLiveState } from "./server";

/**
 * Going live: the one path that sets `properties.is_active = true`. The
 * Overview's Go live button and the editor's publish switch both come here,
 * so one rule (goLiveBlockers) decides. Taking a hotel offline stays ungated
 * and does not come here.
 */

export type GoLiveResult =
  | { ok: true; alreadyLive: boolean }
  | { ok: false; error: string; blockers: GoLiveBlocker[] };

export type GoLiveCoreDeps = {
  /** The hotel as Go live sees it now, or null when the user can't read it. */
  state: () => Promise<{ isActive: boolean; blockers: GoLiveBlocker[]; stripe: StripeState } | null>;
  /** Sets the hotel live and records it; false when it already was (a second click). */
  activate: () => Promise<boolean>;
  /** Refreshes the dashboard and the public page. */
  afterActivate: () => Promise<void>;
};

export async function runGoLive(deps: GoLiveCoreDeps): Promise<GoLiveResult> {
  const state = await deps.state();
  if (!state) return { ok: false, error: "Not found", blockers: [] };
  // Stricter rules never unpublish a live hotel, and never stop it either.
  if (state.isActive) return { ok: true, alreadyLive: true };
  if (state.blockers.length > 0) {
    const onlyStripeUnknown = state.blockers.length === 1 && state.blockers[0] === "stripe" && state.stripe === "unknown";
    return {
      ok: false,
      error: onlyStripeUnknown ? "We couldn't reach Stripe just now. Try again in a moment." : stillNeeded(state.blockers),
      blockers: state.blockers,
    };
  }
  if (!(await deps.activate())) return { ok: true, alreadyLive: true };
  await deps.afterActivate();
  return { ok: true, alreadyLive: false };
}

/**
 * `$1` property, `$2` user. One statement: the flip and its audit row land
 * together, and only the call that actually flips it writes one (a second
 * click returns no row).
 */
export const ACTIVATE_SQL = `WITH live AS (
  UPDATE properties SET is_active = true, updated_at = now()
   WHERE id = $1 AND is_active = false
   RETURNING id, organization_id
)
INSERT INTO audit_log (action, actor_user_id, organization_id, detail)
SELECT 'property.went-live', $2, organization_id, jsonb_build_object('propertyId', id) FROM live
RETURNING true AS ok`;

/** Go live acts on Stripe's answer, so it waits longer than the Overview does. */
const STRIPE_TIMEOUT_MS = 10_000;

type Session = Parameters<typeof loadGoLiveState>[0];

/**
 * The real dependencies, for a caller that has already authorised the user
 * for this property (goLive, setPublished).
 */
export function goLiveDeps(session: Session, propertyId: string, userId: string): GoLiveCoreDeps {
  return {
    state: async () => {
      const state = await loadGoLiveState(session, propertyId, { stripeTimeoutMs: STRIPE_TIMEOUT_MS });
      return state && { isActive: state.isActive, blockers: state.blockers, stripe: state.stripe };
    },
    activate: async () => {
      const row = await queryOne<{ ok: boolean }>(ACTIVATE_SQL, [propertyId, userId]);
      return row?.ok === true;
    },
    afterActivate: async () => {
      revalidatePath("/dashboard");
      revalidatePath("/dashboard/listings/property");
      // Redis, the guest app's page, Cloudflare, then IndexNow.
      await purgePropertyPage({ propertyId });
    },
  };
}
