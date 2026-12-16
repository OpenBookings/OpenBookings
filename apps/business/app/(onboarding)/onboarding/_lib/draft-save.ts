/** saveDraft's answer when the draft does not fit its fields (`parseDraft` refused it). */
export const INVALID_DRAFT = "Invalid onboarding data";

/**
 * What the rail says when "Saved as you go" didn't: the action's own message
 * when it is written for a host, a plain one when it isn't.
 */
export function draftSaveMessage(error: string): string {
  if (error === INVALID_DRAFT) {
    return "Your last change isn't saved. Check for a field that's too long.";
  }
  return error;
}
