import { getServerSession } from "@/lib/auth";
import { createMessagingRoutes } from "@openbookings/messaging";

/**
 * Shared messaging route handlers, bound to this app's session. Through
 * getServerSession, like every other route: sessionForApp re-checks
 * account_type/portal (a guest-app cookie never resolves to a host session
 * here) and a session the passkey gate stops reads as signed out.
 *
 * The handlers run inside a route handler's request, so getServerSession reads
 * the same headers they are given.
 */
export const messagingRoutes = createMessagingRoutes({
  getSession: async () => getServerSession(),
});
