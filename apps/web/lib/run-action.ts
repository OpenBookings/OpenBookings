import { BRAND_NAME } from "@openbookings/site-config";
import { unstable_rethrow } from "next/navigation";

/**
 * What a guest or host reads when a server action never answered: the
 * network dropped, the server restarted, the deploy rolled over. Kept apart
 * from the action's own validation errors, which the action returns itself.
 */
export const CONNECTION_ERROR =
  `We couldn't reach ${BRAND_NAME}. Check your connection and try again. What you typed is still here.`;

export type ActionOutcome<T> =
  | { ok: true; value: T }
  | { ok: false; error: "connection"; message: string };

/**
 * Runs a server action from the browser without letting a failed request
 * take the page down. A thrown action (network failure, 5xx) comes back as
 * `{ ok: false, error: "connection" }` instead of reaching the error
 * boundary, so the form and whatever was typed in it stay put. Next's own
 * control-flow errors (redirect, notFound) are rethrown untouched.
 *
 * `onSettled` runs in every case, so a busy flag reset there can't be left
 * spinning.
 */
export async function runAction<T>(
  action: () => Promise<T>,
  options: { onSettled?: () => void; rethrow?: (error: unknown) => void } = {},
): Promise<ActionOutcome<T>> {
  try {
    return { ok: true, value: await action() };
  } catch (error) {
    (options.rethrow ?? unstable_rethrow)(error);
    return { ok: false, error: "connection", message: CONNECTION_ERROR };
  } finally {
    options.onSettled?.();
  }
}

/**
 * The same guard for `useActionState`: wraps the reducer-style action so a
 * thrown request turns into a state via `onFailure` (usually the previous
 * state with an error message and the submitted values kept) instead of
 * throwing to the boundary.
 */
export function withConnectionFallback<S, P>(
  action: (previous: S, payload: P) => Promise<S>,
  onFailure: (previous: S, payload: P, message: string) => S,
  rethrow: (error: unknown) => void = unstable_rethrow,
): (previous: S, payload: P) => Promise<S> {
  return async (previous, payload) => {
    try {
      return await action(previous, payload);
    } catch (error) {
      rethrow(error);
      return onFailure(previous, payload, CONNECTION_ERROR);
    }
  };
}
