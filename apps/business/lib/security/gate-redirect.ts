import { PASSKEY_GATE_PATHS, type PasskeyGateDecision } from "@openbookings/auth/passkey-gate";
import { resolveCallbackPath } from "@openbookings/auth/callback-url";

/** Where a gate page sends the member once the gate lets them through. */
export const GATE_FALLBACK_PATH = "/dashboard";

const under = (path: string, root: string) => path === root || path.startsWith(`${root}/`);

/** Paths the gate never redirects, whatever it decides: no need to read it there. */
export function gateNeverRedirects(path: string): boolean {
  return under(path, "/security") || under(path, "/legal") || under(path, "/api");
}

/**
 * Where the proxy sends a page request the passkey gate stops, or null to let
 * it through. Pure, so the proxy test and the gate pages share one rule.
 *
 * Never redirected: the gate pages themselves (or they would loop), /legal
 * (readable while gated) and /api (routes check their own session through
 * getServerSession). An invitation link is not sent to the optional setup
 * page: someone who has not accepted yet has no completed organisation, and
 * one who has should land in the team first. A `confirm` or `setup-required`
 * decision applies there as everywhere.
 *
 * The page asked for travels as `?next=` (path and query), and the gate page
 * sends the member back there through gateReturnPath().
 */
export function passkeyGateRedirect(decision: PasskeyGateDecision, url: { pathname: string; search: string }): string | null {
  if (decision === "allow") return null;
  const path = url.pathname;
  // The proxy handles a session whose row is gone first (it also clears the
  // cookies); signing in again is never "let through".
  if (decision === "signed-out") return `/login?${new URLSearchParams({ redirect: path })}`;
  if (gateNeverRedirects(path)) return null;
  if (decision === "setup-optional" && under(path, "/invite")) return null;
  return gatePage(decision, `${path}${url.search}`);
}

function gatePage(decision: Exclude<PasskeyGateDecision, "allow" | "signed-out">, next: string): string {
  const page = decision === "confirm" ? PASSKEY_GATE_PATHS.confirm : PASSKEY_GATE_PATHS.setup;
  return `${page}?${new URLSearchParams({ next })}`;
}

/**
 * For a signed-in host on the login page: the gate page when the gate stops
 * the session ("confirm", "setup-required"), whatever `next` is, else null.
 *
 * A page the proxy does not redirect (the Host Agreement) reads a stopped
 * session as signed out and sends it to /login?redirect=<itself>; the login
 * page would send it straight back. Going to the gate page instead ends that
 * loop, and the gate page returns the host to `next` afterwards.
 */
export function gatePageForStoppedSession(decision: PasskeyGateDecision, next: string): string | null {
  return decision === "confirm" || decision === "setup-required" ? gatePage(decision, next) : null;
}

/**
 * The `?next=` a gate page received, made safe to redirect to: a same-origin
 * relative path, validated exactly like the login page's `?redirect=`
 * (resolveCallbackPath). A gate page is never a destination, so a `next`
 * pointing at one falls back too.
 */
export function gateReturnPath(raw: unknown): string {
  const path = resolveCallbackPath(raw, GATE_FALLBACK_PATH);
  const pathname = new URL(path, "https://gate.invalid").pathname;
  return under(pathname, "/security") ? GATE_FALLBACK_PATH : path;
}
