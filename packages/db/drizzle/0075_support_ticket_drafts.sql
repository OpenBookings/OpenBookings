-- 0075_support_ticket_drafts — a Chatwoot conversation made ahead of a host's
-- first support message.
--
-- When a host taps a topic in "New ticket", the business app already creates
-- the Chatwoot conversation, with the topic and any tagged booking or listing
-- as attributes, so Send only has to post the message. This row remembers
-- that conversation until Send takes it.
--
-- One per user: the next "New ticket" reuses it, so an abandoned draft never
-- piles up. Only made while the assistant is on, when Chatwoot keeps the
-- conversation pending (no agent notification, no auto-assignment). Drafts
-- left for more than 30 minutes are resolved in Chatwoot and deleted by the nightly
-- host-retention job (apps/business, api/cron/host-retention). The empty
-- Chatwoot conversation itself goes with the support retention job, like any
-- other conversation.
--
-- No message text and no personal data beyond the user id: the attributes
-- are the same ids Chatwoot holds (category, linked booking or listing, the
-- page the host was on).
--
-- Idempotent: safe to replay (see packages/db/src/testing/pending-migrations.ts).
-- Reversible: drop the table.

SET lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS support_ticket_drafts (
  user_id                  text        PRIMARY KEY,
  organization_id          text        NOT NULL,
  chatwoot_conversation_id bigint      NOT NULL UNIQUE,
  -- The custom attributes last written to the conversation, to skip a
  -- Chatwoot call on Send when nothing changed.
  attributes               jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_at               timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS support_ticket_drafts_created_idx
  ON support_ticket_drafts (created_at);

-- Set while a change of topic or tag is on its way to Chatwoot: Send doesn't
-- take a draft that's being changed (it starts its own conversation), so a
-- late change can never land on a ticket that's already sent. Short-lived;
-- an expired one counts as free.
ALTER TABLE support_ticket_drafts ADD COLUMN IF NOT EXISTS updating_until timestamptz;

-- App roles (0049): the business app (ob_app) and the cleanup cron (ob_system).
-- No row-level security, as for support_tickets: every query is keyed on the
-- signed-in user's id.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ob_system') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON support_ticket_drafts TO ob_system;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ob_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON support_ticket_drafts TO ob_app;
  END IF;
END
$$;
