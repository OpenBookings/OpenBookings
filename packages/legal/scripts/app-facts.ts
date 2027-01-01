/**
 * What the code does today, in the units the legal texts use. Only for
 * check-facts.ts: by path, so packages/legal depends on none of these.
 */
import { RECENT_SEARCH_DAYS } from "../../../apps/web/lib/search/recent-searches";
import { APP_GUEST_NAME_RETENTION_DAYS } from "../../apps-contract/src/schemas";
import { HOST_SESSION_EXPIRES_IN_SECONDS } from "../../auth/src/host";
import { INVITATION_EXPIRES_IN_DAYS } from "../../auth/src/invitation";
import { HOST_TERMINATION_NOTICE_DAYS } from "../../authz/src/host-agreement";
import { SIGN_REQUEST_TTL_DAYS } from "../../authz/src/host-onboarding";
import { CONSENT_RETENTION_YEARS } from "../../db/src/consent";
import { ENQUIRY_NOTE_RETENTION_YEARS, INVITATION_RETENTION_DAYS, PRICE_HISTORY_RETENTION_YEARS, SECURITY_LOG_RETENTION_YEARS } from "../../db/src/host-retention";
import { SUPPORT_BOT_RECORD_RETENTION_DAYS } from "../../db/src/support-bot-turns";
import { DEFAULT_MESSAGE_RETENTION_DAYS } from "../../messaging/src/redaction";
import {
  EXCEPTION_REQUEST_ANSWER_HOURS,
  GUEST_PROBLEM_REPORT_HOURS,
  HOST_FIX_WINDOWS,
  HOST_REFUND_REVIEW_DAYS,
  MODERATION_DEADLINE_HOURS,
  MODERATION_RECORD_RETENTION_MONTHS,
  NON_REFUNDABLE_RECOMMENDED_DISCOUNT_PERCENT,
  REVIEW_OPENS_AFTER_MS,
  REVIEW_WINDOW_DAYS,
} from "../../pricing/src";
import { COMMISSION_CHANGE_NOTICE_DAYS, DEFAULT_COMMISSION_RATE } from "../../stripe/src/payments/commission-rate";
import type { FactKey } from "../src/facts";

/**
 * Facts the code takes from the version in force, so an announced version may
 * say something else. Before you announce another number, make the code read it
 * (`inForce(...).facts`), move it here from APP_FACTS and release that.
 */
export const READ_FROM_VERSION = ["cancellationPolicy", "freeCancellationFlexHours", "freeCancellationStandardDays"] as const satisfies readonly FactKey[];

/** One fact that several constants follow. When they part, the texts need a fact for each. */
export function same(fact: string, constants: Record<string, number>): number {
  const values = new Set(Object.values(constants));
  if (values.size !== 1) throw new Error(`${fact}: one number in the texts, but the code has ${JSON.stringify(constants)}`);
  return [...values][0]!;
}

/** The facts the code has a constant for: every published version has to say the same. */
export const APP_FACTS: Record<Exclude<FactKey, (typeof READ_FROM_VERSION)[number]>, number> = {
  // Rounded: 0.07 * 100 is 7.000000000000001.
  commissionPercent: Number((DEFAULT_COMMISSION_RATE * 100).toFixed(4)),
  commissionNoticeDays: COMMISSION_CHANGE_NOTICE_DAYS,
  terminationNoticeDays: HOST_TERMINATION_NOTICE_DAYS,
  hostRefundReviewDays: HOST_REFUND_REVIEW_DAYS,
  guestProblemReportHours: GUEST_PROBLEM_REPORT_HOURS,
  hostFixWindowMinutes: HOST_FIX_WINDOWS.arrivalDayMinutes,
  exceptionAnswerHours: EXCEPTION_REQUEST_ANSWER_HOURS,
  nonRefundableAdvicePercent: NON_REFUNDABLE_RECOMMENDED_DISCOUNT_PERCENT,
  reviewOpensHours: REVIEW_OPENS_AFTER_MS / 3_600_000,
  reviewWindowDays: REVIEW_WINDOW_DAYS,
  moderationDeadlineHours: MODERATION_DEADLINE_HOURS,
  moderationRecordMonths: MODERATION_RECORD_RETENTION_MONTHS,
  consentYears: CONSENT_RETENTION_YEARS,
  messageDays: DEFAULT_MESSAGE_RETENTION_DAYS,
  appGuestNameDays: APP_GUEST_NAME_RETENTION_DAYS,
  hostSessionHours: HOST_SESSION_EXPIRES_IN_SECONDS / 3600,
  invitationDays: INVITATION_EXPIRES_IN_DAYS,
  invitationKeptDays: INVITATION_RETENTION_DAYS,
  signRequestDays: SIGN_REQUEST_TTL_DAYS,
  recentSearchDays: RECENT_SEARCH_DAYS,
  hostRecordYears: same("host record years", { PRICE_HISTORY_RETENTION_YEARS, SECURITY_LOG_RETENTION_YEARS, ENQUIRY_NOTE_RETENTION_YEARS }),
  supportBotDays: SUPPORT_BOT_RECORD_RETENTION_DAYS,
};
