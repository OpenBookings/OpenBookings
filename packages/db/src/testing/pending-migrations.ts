/**
 * Migrations this branch reads that may not be on the CI database yet. Idempotent.
 * Remove an entry once that migration is on the dev database.
 *
 * In CI, `bun run db:apply-pending:ci` applies these once to the throwaway
 * database before the tests start, and sets PENDING_MIGRATIONS_APPLIED so the
 * test harness skips them. Locally they replay inside every test's
 * transaction instead (see applyPendingMigrations in db-harness.ts), so
 * nothing is left behind on the dev database.
 *
 * Kept apart from db-harness.ts so the CI script can read the list without
 * importing bun:test.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const PENDING_MIGRATIONS: string[] = ["0059_user_first_last_name.sql", "0060_admin_production.sql", "0061_review_moderation.sql", "0062_user_last_property.sql", "0063_support_bot_turns.sql", "0064_support_bot_turn_model.sql", "0065_guest_deletion.sql", "0066_support_bot_turn_handoff.sql", "0067_support_bot_turn_model_ref.sql", "0068_review_notice_and_action.sql", "0069_org_consent_document_url.sql", "0070_invitation_status_changed_at.sql", "0071_host_onboarding_redesign.sql", "0072_host_onboarding_cleanup.sql", "0073_company_ids_eu.sql", "0074_featured_rate.sql", "0075_support_ticket_drafts.sql", "0076_host_passkeys.sql", "0077_drop_limited_tier.sql", "0078_tourist_tax_unstayed_nights.sql", "0079_apps_api.sql", "0080_price_protection.sql", "0081_email_suppressions.sql", "0082_support_bot_turn_tools.sql", "0083_support_bot_turn_superseded.sql", "0084_support_bot_turn_checks.sql", "0085_system_role_grants.sql", "0086_room_units_settled.sql", "0087_booking_legal_versions.sql", "0088_legal_versions.sql", "0089_legal_editor.sql", "0090_legal_accepted_ahead.sql"];

const DRIZZLE_DIR = new URL("../../drizzle/", import.meta.url);

export function pendingMigrationSql(file: string): string {
  return readFileSync(fileURLToPath(new URL(file, DRIZZLE_DIR)), "utf8");
}
