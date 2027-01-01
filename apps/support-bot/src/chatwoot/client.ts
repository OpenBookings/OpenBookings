import { clientApi } from "@openbookings/support";

/**
 * The bot's view of the Chatwoot Application API. The implementation lives
 * in @openbookings/support, shared with apps/business; this module is the
 * single import point inside the bot, which is also what the tests mock.
 */
export {
  chatwootRetention,
  getConversationMessages,
  getConversationStatus,
  handOffToHuman,
  postCardMessage,
  postReply,
  setConversationCustomAttributes,
  setTypingStatus,
} from "@openbookings/support";

/**
 * A host ticket's last 20 public messages, read as the host through the
 * Client API: the Agent Bot's own token may not list messages.
 */
export const listContactMessages = clientApi.listMessages;
