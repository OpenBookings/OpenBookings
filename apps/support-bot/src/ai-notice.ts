/**
 * EU AI Act art. 50(1): a person talking to an AI system must be told so. The
 * guest assistant answers by email through Chatwoot, where each reply is often
 * read on its own, and the conversation history can't tell a reply from the
 * assistant apart from one by a person. So the code, not the model, ends every
 * reply the assistant writes to a guest with this fixed line. Host tickets
 * don't need it: the support panel labels every assistant message
 * "Roy · AI assistant" (apps/business/lib/support/copy.ts).
 */
export const GUEST_AI_NOTICE =
  "This reply was written by OpenBookings' AI assistant. You can ask for a person at any time.";

export function withGuestAiNotice(text: string): string {
  const body = text.trimEnd();
  if (body.endsWith(GUEST_AI_NOTICE)) return body;
  return `${body}\n\n${GUEST_AI_NOTICE}`;
}
