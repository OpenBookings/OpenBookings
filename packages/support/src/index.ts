/**
 * @openbookings/support — the Chatwoot integration for host support, shared
 * by apps/support-bot and apps/business. Server-only: nothing here may be
 * imported into client components (it reads tokens from the environment).
 *
 * What lives here is Chatwoot plumbing only. Product decisions — ticket
 * categories, status labels, copy, who may see which ticket — stay in the
 * app that owns them. One exception: the hand-off reasons
 * (`./handoff-reason`), because the bot and the business app both post the
 * same hand-off line and the panel reads it back; and the assistant's cards
 * (`./assistant-card`), for the same reason.
 */
export { chatwootConfig, envFlag, supportFlags } from "./config";
export * from "./types";
export * as applicationApi from "./application";
export {
  getConversationMessages,
  getConversationMeta,
  getConversationStatus,
  postCardMessage,
  postHandoffMessage,
  postPrivateNote,
  postReply,
  setConversationCustomAttributes,
  setConversationStatus,
  setTypingStatus,
} from "./application";
export * as clientApi from "./client-api";
export { ClientApiError } from "./client-api";
export { handOffToHuman } from "./handoff";
export * from "./handoff-reason";
export * from "./assistant-card";
export { chatwootRetention } from "./retention";
export { identifierHash } from "./identity";
export { SIGNATURE_TOLERANCE_SECONDS, verifyChatwootSignature } from "./signature";
