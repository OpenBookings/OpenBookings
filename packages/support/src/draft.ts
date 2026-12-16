/**
 * A host's support conversation made ahead of time, when they pick a topic,
 * carries this custom attribute until they press Send. The support webhook
 * makes no ticket row for it (the host hasn't asked anything yet), so an
 * unsent draft never shows up in their list.
 */
export const DRAFT_ATTRIBUTE = "draft";
export const DRAFT_MARK = { [DRAFT_ATTRIBUTE]: "true" } as const;

/** Whether Chatwoot's custom attributes say the host hasn't sent this one yet. */
export function isDraftConversation(attributes: Record<string, unknown> | null | undefined): boolean {
  const value = attributes?.[DRAFT_ATTRIBUTE];
  return value === "true" || value === true;
}
