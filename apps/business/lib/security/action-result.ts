/**
 * The security server actions answer `{ ok: true, ... }` or
 * `{ code, error: "message" }`. The step-up guard (`useStepUp`) and the Team
 * page read Better Auth's shape instead, `{ error: { code, message } }`, so a
 * STEP_UP_REQUIRED refusal only becomes the passkey prompt once converted.
 */
export type ActionRefusal = { ok?: undefined; code: string; error: string };

export type StepUpShaped<T extends { ok: true }> =
  | (T & { error: null })
  | { ok: false; error: { code: string; message: string } };

export function toStepUpResult<T extends { ok: true }>(result: T | ActionRefusal): StepUpShaped<T> {
  if (result.ok === true) return { ...result, error: null };
  return { ok: false, error: { code: result.code, message: result.error } };
}
