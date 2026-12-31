/**
 * What Roy is doing on a host's message right now. The bot puts it on the
 * conversation, Chatwoot sends that change to the host's browser, and the
 * support panel shows its own words for it. A code, so nothing a model wrote
 * or a lookup returned can end up in the status line.
 *
 * Safe for client components: no environment, no network.
 */
export const ROY_STEPS = ["read", "booking", "payment", "amounts", "help", "write", "check"] as const;
export type RoyStep = (typeof ROY_STEPS)[number];

/** The conversation attribute that holds it. It stays on the last step: only read it while Roy is typing. */
export const ROY_STEP_ATTRIBUTE = "roy_step";

/** The step in a conversation's custom attributes, or null. */
export function royStep(attributes: unknown): RoyStep | null {
  const value = (attributes as Record<string, unknown> | null | undefined)?.[ROY_STEP_ATTRIBUTE];
  return ROY_STEPS.find((s) => s === value) ?? null;
}
