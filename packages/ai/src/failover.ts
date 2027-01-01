import { APICallError, NoOutputGeneratedError, RetryError } from "ai";

/**
 * Failover across the configured models: try them in order, move to the next
 * only when the failure says "this provider can't serve right now", and skip
 * a model that just failed for a short cooldown.
 */

/** How long a model that failed is skipped. Per process: each instance learns on its own. */
export const FAILOVER_COOLDOWN_MS = 60_000;

/**
 * HTTP statuses that move a request to the next model. 429 and 5xx are the
 * provider being busy or down; 408 a timeout on its side. 401 and 403 are a
 * revoked or wrong key: a configuration error, but one that would otherwise
 * take the whole feature down while a working model is next in line, so it
 * fails over and is logged as an error. Any other 4xx (a bad request, a prompt
 * too long) would fail on the next model too, so it does not.
 */
const FAILOVER_STATUSES = new Set([401, 403, 408, 429]);

/** Whether this error should move the request to the next model. */
export function isFailoverError(err: unknown): boolean {
  if (RetryError.isInstance(err)) return isFailoverError(err.lastError);
  if (APICallError.isInstance(err)) {
    // No status: the request never got an answer (connection refused, reset, DNS).
    if (err.statusCode === undefined) return true;
    return FAILOVER_STATUSES.has(err.statusCode) || err.statusCode >= 500;
  }
  // A stream that stopped before the model said it was done.
  if (NoOutputGeneratedError.isInstance(err)) return true;
  if (err instanceof Error) {
    // Our own deadline (AbortSignal.timeout) or a dropped connection in fetch.
    if (err.name === "TimeoutError" || err.name === "AbortError") return true;
    if (err.name === "TypeError" && /fetch failed|network|socket/i.test(err.message)) return true;
  }
  return false;
}

/** Status code of the failure, for logs. Never the message: it can quote the request. */
function failureLabel(err: unknown): string {
  const inner = RetryError.isInstance(err) ? err.lastError : err;
  if (APICallError.isInstance(inner)) return `${inner.name} ${inner.statusCode ?? "no response"}`;
  return inner instanceof Error ? inner.name : typeof inner;
}

function isAuthFailure(err: unknown): boolean {
  const inner = RetryError.isInstance(err) ? err.lastError : err;
  return APICallError.isInstance(inner) && (inner.statusCode === 401 || inner.statusCode === 403);
}

/** Models that failed recently, and until when they are skipped. */
export class Cooldowns {
  private until = new Map<string, number>();
  constructor(
    private readonly ms = FAILOVER_COOLDOWN_MS,
    private readonly now: () => number = Date.now,
  ) {}
  markFailed(ref: string): void {
    this.until.set(ref, this.now() + this.ms);
  }
  isCooling(ref: string): boolean {
    const t = this.until.get(ref);
    if (t === undefined) return false;
    if (t > this.now()) return true;
    this.until.delete(ref);
    return false;
  }
}

/** The process-wide cooldowns. */
export const sharedCooldowns = new Cooldowns();

/**
 * The order to try the models in. `preferred` (the model a conversation is
 * already on) comes first while it isn't cooling down, then the list in its
 * configured order. Models in cooldown go last rather than out: when every
 * model failed a moment ago, trying them is still better than not answering.
 */
export function tryOrder<E extends { ref: string }>(models: E[], preferred: string | null | undefined, cooldowns: Cooldowns): E[] {
  const pinned = models.find((m) => m.ref === preferred);
  const rest = models.filter((m) => m !== pinned);
  const ready = rest.filter((m) => !cooldowns.isCooling(m.ref));
  const cooling = models.filter((m) => cooldowns.isCooling(m.ref));
  return pinned && !cooldowns.isCooling(pinned.ref) ? [pinned, ...ready, ...cooling] : [...ready, ...cooling];
}

/**
 * Runs `run` on the first model in try order; on a failover error, marks that
 * model as cooling down and runs again on the next. Any other error, or the
 * last model's error, is thrown as it is. Returns the result and the model
 * that produced it.
 *
 * `run` is the whole unit of work that must stay on one model: for a support
 * turn that is every call of the turn, so a turn never mixes models (their
 * tool-call ids are not compatible) and a failure partway restarts the turn
 * on the next model.
 */
export async function withFailover<E extends { ref: string }, T>(
  models: E[],
  run: (entry: E) => Promise<T>,
  opts: {
    preferred?: string | null;
    cooldowns?: Cooldowns;
    /** Defaults to isFailoverError. */
    shouldFailOver?: (err: unknown) => boolean;
    /** Classifies the error for the log line; defaults to the error itself. */
    causeOf?: (err: unknown) => unknown;
  } = {},
): Promise<{ value: T; entry: E }> {
  if (models.length === 0) throw new Error("No models configured");
  const cooldowns = opts.cooldowns ?? sharedCooldowns;
  const shouldFailOver = opts.shouldFailOver ?? isFailoverError;
  const causeOf = opts.causeOf ?? ((e: unknown) => e);
  const order = tryOrder(models, opts.preferred, cooldowns);

  for (let i = 0; ; i++) {
    const entry = order[i]!;
    try {
      return { value: await run(entry), entry };
    } catch (err) {
      const next = order[i + 1];
      if (!shouldFailOver(err)) throw err;
      cooldowns.markFailed(entry.ref);
      const cause = causeOf(err);
      const log = isAuthFailure(cause) ? console.error : console.warn;
      log("[ai] %s failed (%s)%s", entry.ref, failureLabel(cause), next ? `, trying ${next.ref}` : ", no model left");
      if (!next) throw err;
    }
  }
}
