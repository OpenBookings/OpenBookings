import { RECENT_SEARCH_DAYS } from "@openbookings/analytics/consent-versions";
import { HOST_SESSION_EXPIRES_IN_SECONDS } from "@openbookings/auth/host";
import { INVITATION_EXPIRES_IN_DAYS } from "@openbookings/auth/invitation";
import { HOST_TERMINATION_NOTICE_DAYS } from "@openbookings/authz/host-agreement";
import { SIGN_REQUEST_TTL_DAYS } from "@openbookings/authz/host-onboarding";
import {
  APP_GUEST_NAME_RETENTION_DAYS,
  CONSENT_RETENTION_YEARS,
  INVITATION_RETENTION_DAYS,
  PRICE_HISTORY_RETENTION_YEARS,
  SUPPORT_BOT_RECORD_RETENTION_DAYS,
} from "@openbookings/db";
import { DEFAULT_MESSAGE_RETENTION_DAYS } from "@openbookings/messaging/redaction";
import {
  EXCEPTION_REQUEST_ANSWER_HOURS,
  FREE_CANCELLATION_HOURS,
  GUEST_PROBLEM_REPORT_HOURS,
  HOST_REFUND_REVIEW_DAYS,
  MODERATION_DEADLINE_HOURS,
  MODERATION_RECORD_RETENTION_MONTHS,
  NON_REFUNDABLE_RECOMMENDED_DISCOUNT_PERCENT,
  REVIEW_OPENS_AFTER_MS,
  REVIEW_WINDOW_DAYS,
} from "@openbookings/pricing";
import type { CurrentLegalFile } from "@openbookings/site-config/legal";
import { COMMISSION_CHANGE_NOTICE_DAYS, DEFAULT_COMMISSION_RATE } from "@openbookings/stripe/commission-rate";
import { LEGAL_NUMBERS } from "./numbers";

const HOUR_MS = 3_600_000;

/** What the apps do today, in the units the texts use. Only for scripts/check-numbers.ts: the site itself doesn't use the apps' code. */
export const APP_NUMBERS: Record<keyof typeof LEGAL_NUMBERS, number> = {
  // Rounded: 0.07 * 100 is 7.000000000000001.
  commissionPercent: Number((DEFAULT_COMMISSION_RATE * 100).toFixed(4)),
  commissionNoticeDays: COMMISSION_CHANGE_NOTICE_DAYS,
  terminationNoticeDays: HOST_TERMINATION_NOTICE_DAYS,
  freeCancellationFlexHours: FREE_CANCELLATION_HOURS.flex,
  freeCancellationStandardDays: FREE_CANCELLATION_HOURS.standard / 24,
  hostRefundReviewDays: HOST_REFUND_REVIEW_DAYS,
  guestProblemReportHours: GUEST_PROBLEM_REPORT_HOURS,
  exceptionAnswerHours: EXCEPTION_REQUEST_ANSWER_HOURS,
  nonRefundableAdvicePercent: NON_REFUNDABLE_RECOMMENDED_DISCOUNT_PERCENT,
  reviewOpensHours: REVIEW_OPENS_AFTER_MS / HOUR_MS,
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
  hostRecordYears: PRICE_HISTORY_RETENTION_YEARS,
  supportBotDays: SUPPORT_BOT_RECORD_RETENTION_DAYS,
};

/** An upcoming version is compared from this long before it counts: time to change the app. */
const AHEAD_DAYS = 14;

/** Where the published texts and the app say something else. `today` is YYYY-MM-DD. */
export function differences(file: CurrentLegalFile, app: Record<string, number>, today: string): string[] {
  const horizon = new Date(Date.parse(today) + AHEAD_DAYS * 24 * HOUR_MS).toISOString().slice(0, 10);
  return Object.entries(file).flatMap(([slug, { current, upcoming }]) =>
    [current, ...upcoming.filter((v) => v.effectiveFrom <= horizon)].flatMap((v) =>
      Object.entries(v?.numbers ?? {})
        .filter(([key, value]) => app[key] !== undefined && app[key] !== value)
        .map(([key, value]) => {
          const label = LEGAL_NUMBERS[key as keyof typeof LEGAL_NUMBERS]?.label ?? key;
          const from = v === current ? "" : ` from ${v!.effectiveFrom}`;
          return `${slug} ${v!.version} says ${label} ${value}${from}, the app has ${app[key]}`;
        }),
    ),
  );
}
