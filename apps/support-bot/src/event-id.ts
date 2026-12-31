/** The id a Chatwoot message goes by in processed_events and support_bot_turns. */
export const messageEventId = (messageId: number) => `message_created:${messageId}`;
