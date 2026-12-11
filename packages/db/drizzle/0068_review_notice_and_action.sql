-- 0068_review_notice_and_action — reports and decisions on reviews under the
-- EU Digital Services Act's notice-and-action rules (art. 16 and 17).
--
-- review_reports (a notice, art. 16):
--
--   reason_kind   'rule': it breaks one of the review rules (`rule` names it).
--                 'illegal': the reporter believes it is illegal; `rule` is
--                 NULL and `note` holds their explanation of why, at least
--                 REPORT_EXPLANATION_MIN (30) characters (@openbookings/pricing).
--   good_faith    the reporter confirmed the report is accurate and complete
--                 to the best of their knowledge. Required for new reports
--                 (createReviewReport); false on reports made before 0068.
--   page_url      the public page the item was on when it was reported. With
--                 review_id and reply_id it is the item's exact location.
--
-- reporter_email may now be an address a signed-out reporter typed (it was
-- only ever a signed-in reporter's account address). It is deleted with the
-- report after 12 months (purgeModerationRecords), like before.
--
-- reviews and review_replies (the statement of reasons, art. 17):
--
--   decision_trigger   what brought the item to the moderator who decided:
--                      'report' (it had an open report) or 'check' (the
--                      automatic check held or masked it). NULL before 0068.
--   decision_illegal   a removal's ground: the moderator judged it illegal
--                      under applicable law (the decision note says why),
--                      besides or instead of decision_rules.
--
--   restored_at        a moderator put a removed item back after its author
--                      objected (restoreItem): it is published again, and
--                      the decision is a Keep. The objection itself is in
--                      the audit row ('admin.review.restore').
--
-- Grants: ob_admin_write may set the new decision columns, like the rest of
-- a decision (0061). The apps reach them through their table grants.
--
-- Idempotent: safe to replay (see packages/db/src/testing/pending-migrations.ts).

SET lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- Reports: the reason, the good-faith statement, the location
-- ---------------------------------------------------------------------------

ALTER TABLE review_reports
  ADD COLUMN IF NOT EXISTS reason_kind text NOT NULL DEFAULT 'rule',
  ADD COLUMN IF NOT EXISTS good_faith boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS page_url text NULL;

ALTER TABLE review_reports ALTER COLUMN rule DROP NOT NULL;

ALTER TABLE review_reports DROP CONSTRAINT IF EXISTS review_reports_reason_kind_check;
ALTER TABLE review_reports ADD CONSTRAINT review_reports_reason_kind_check CHECK (reason_kind IN ('rule', 'illegal'));

-- A rule report names its rule; an illegal-content report explains itself.
ALTER TABLE review_reports DROP CONSTRAINT IF EXISTS review_reports_reason_check;
ALTER TABLE review_reports ADD CONSTRAINT review_reports_reason_check CHECK (
  (reason_kind = 'rule' AND rule IS NOT NULL)
  OR (reason_kind = 'illegal' AND rule IS NULL AND char_length(btrim(coalesce(note, ''))) >= 30)
);

ALTER TABLE review_reports DROP CONSTRAINT IF EXISTS review_reports_page_url_check;
ALTER TABLE review_reports ADD CONSTRAINT review_reports_page_url_check CHECK (char_length(page_url) <= 2048);

ALTER TABLE review_reports DROP CONSTRAINT IF EXISTS review_reports_reporter_email_check;
ALTER TABLE review_reports ADD CONSTRAINT review_reports_reporter_email_check CHECK (char_length(reporter_email) <= 254);

-- ---------------------------------------------------------------------------
-- Decisions: what brought it up, and the illegal-content ground
-- ---------------------------------------------------------------------------

ALTER TABLE reviews
  ADD COLUMN IF NOT EXISTS decision_trigger text NULL,
  ADD COLUMN IF NOT EXISTS decision_illegal boolean NOT NULL DEFAULT false;
ALTER TABLE review_replies
  ADD COLUMN IF NOT EXISTS decision_trigger text NULL,
  ADD COLUMN IF NOT EXISTS decision_illegal boolean NOT NULL DEFAULT false;

ALTER TABLE reviews DROP CONSTRAINT IF EXISTS reviews_decision_trigger_check;
ALTER TABLE reviews ADD CONSTRAINT reviews_decision_trigger_check CHECK (decision_trigger IN ('check', 'report'));
ALTER TABLE review_replies DROP CONSTRAINT IF EXISTS review_replies_decision_trigger_check;
ALTER TABLE review_replies ADD CONSTRAINT review_replies_decision_trigger_check CHECK (decision_trigger IN ('check', 'report'));

GRANT UPDATE (decision_trigger, decision_illegal) ON reviews, review_replies TO ob_admin_write;

-- ---------------------------------------------------------------------------
-- Restore after an objection
-- ---------------------------------------------------------------------------

ALTER TABLE reviews ADD COLUMN IF NOT EXISTS restored_at timestamptz NULL;
ALTER TABLE review_replies ADD COLUMN IF NOT EXISTS restored_at timestamptz NULL;

GRANT UPDATE (restored_at) ON reviews, review_replies TO ob_admin_write;
