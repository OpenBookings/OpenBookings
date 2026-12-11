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
--   reporter_name the name the reporter gave, if any (optional, DSA art.
--                 16(2)(c); a host's is prefilled with the member's account
--                 name). Deleted with the report after 12 months, and cleared
--                 with the account and email when its reporter's account is
--                 deleted (apps/web/lib/account/deletion.ts).
--   page_url      the public page the item was on when it was reported. With
--                 review_id and reply_id it is the item's exact location.
--
--   closed_reason a report dismissed with no decision, because the item went:
--                 'deleted' (its author deleted it, or the review it was
--                 under) or 'rewritten' (the guest wrote a removed review
--                 again, which deletes the old thread). Its reporter is told.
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
--   escalated_at       staff told the police about it (DSA art. 18: a
--                      suspected criminal offence threatening someone's
--                      life or safety; apps/admin/RUNBOOK.md). What was
--                      sent, and the police's reference, are on the audit
--                      row ('admin.review.escalated'), not here.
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
  ADD COLUMN IF NOT EXISTS closed_reason text NULL,
  ADD COLUMN IF NOT EXISTS reporter_name text NULL,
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

ALTER TABLE review_reports DROP CONSTRAINT IF EXISTS review_reports_closed_reason_check;
ALTER TABLE review_reports ADD CONSTRAINT review_reports_closed_reason_check CHECK (closed_reason IN ('deleted', 'rewritten'));

ALTER TABLE review_reports DROP CONSTRAINT IF EXISTS review_reports_page_url_check;
ALTER TABLE review_reports ADD CONSTRAINT review_reports_page_url_check CHECK (char_length(page_url) <= 2048);

ALTER TABLE review_reports DROP CONSTRAINT IF EXISTS review_reports_reporter_name_check;
ALTER TABLE review_reports ADD CONSTRAINT review_reports_reporter_name_check CHECK (char_length(reporter_name) <= 100);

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

-- ---------------------------------------------------------------------------
-- Closing a deleted item's reports, so their reporters can be told
-- ---------------------------------------------------------------------------

-- As app.dismiss_deleted_review_reports (0061), which it replaces: the same
-- checks on who may call it and on what it closes, but it records why
-- (p_reason: 'deleted' or 'rewritten') and returns the ids it closed, so
-- the app can tell their reporters. 0061's function stays until no deployed
-- code calls it; drop it in a later migration.
CREATE OR REPLACE FUNCTION app.close_deleted_review_reports(p_review_id uuid, p_reply_id uuid, p_now timestamptz, p_reason text)
RETURNS SETOF uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  invoker text := coalesce(nullif(current_setting('role', true), 'none'), session_user::text);
BEGIN
  IF p_reason IS NULL OR p_reason NOT IN ('deleted', 'rewritten') THEN
    RAISE EXCEPTION 'unknown reason %', p_reason USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM pg_roles r
        WHERE r.rolname = invoker
          AND (r.rolsuper OR r.rolbypassrls OR r.oid = (SELECT c.relowner FROM pg_class c WHERE c.oid = 'public.review_reports'::regclass))
     )
     AND NOT EXISTS (
       SELECT 1 FROM public.reviews rv
        WHERE rv.id = p_review_id AND app.user_id() IS NOT NULL
          AND (rv.guest_user_id = app.user_id() OR rv.property_id = ANY (app.readable_property_ids()))
     ) THEN
    RAISE EXCEPTION 'not allowed to close the reports on review %', p_review_id USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  UPDATE public.review_reports rr
     SET status = 'dismissed', decided_at = p_now, closed_reason = p_reason
   WHERE rr.status = 'open' AND rr.review_id = p_review_id
     AND CASE
           WHEN p_reply_id IS NULL THEN
             EXISTS (SELECT 1 FROM public.reviews rv WHERE rv.id = p_review_id AND rv.status = 'deleted')
           ELSE
             rr.reply_id = p_reply_id
             AND EXISTS (SELECT 1 FROM public.review_replies x WHERE x.id = p_reply_id AND x.review_id = p_review_id AND x.status = 'deleted')
         END
  RETURNING rr.id;
END
$$;
REVOKE ALL ON FUNCTION app.close_deleted_review_reports(uuid, uuid, timestamptz, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.close_deleted_review_reports(uuid, uuid, timestamptz, text) TO ob_app;

-- ---------------------------------------------------------------------------
-- Escalated to the authorities (DSA art. 18)
-- ---------------------------------------------------------------------------

ALTER TABLE reviews ADD COLUMN IF NOT EXISTS escalated_at timestamptz NULL;
ALTER TABLE review_replies ADD COLUMN IF NOT EXISTS escalated_at timestamptz NULL;

GRANT UPDATE (escalated_at) ON reviews, review_replies TO ob_admin_write;
