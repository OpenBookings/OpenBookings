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
