"use server";

import { userOwnsProperty } from "@openbookings/authz";
import { getServerSession } from "@/lib/auth";
import { currentPropertyPin } from "@/lib/current-property";
import { goLiveDeps, runGoLive, type GoLiveResult } from "./go-live";

/**
 * The Overview's Go live button. Authorised like the editor's publish switch
 * (edit access to the property, pinned to the current hotel), then the same
 * gate: goLiveBlockers with a live Stripe call.
 */
export async function goLive(propertyId: string): Promise<GoLiveResult> {
  const session = await getServerSession();
  if (!session) throw new Error("Unauthenticated");
  if (!propertyId || !(await userOwnsProperty(session, propertyId, await currentPropertyPin()))) {
    // Not "forbidden": a host must not be able to probe which property ids exist.
    throw new Error("Not found");
  }
  return runGoLive(goLiveDeps(session, propertyId, session.user.id));
}
