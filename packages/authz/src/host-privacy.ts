/**
 * The Privacy notice for hosts: what OpenBookings keeps about the people who
 * use the business console (owners, staff, invitees, the person accepting
 * the Host Agreement), why, and for how long. Guests have their own Privacy
 * Policy on the guest site.
 *
 * The text lives in apps/business/content/legal/host-privacy, one folder per
 * version, registered in apps/business/lib/legal/host-privacy.ts and served
 * publicly (no sign-in) at HOST_PRIVACY_PATH. Never edit a published
 * version: add a new dated one, register it, and bump HOST_PRIVACY_VERSION.
 *
 * In a file of its own, with no imports, so client components and the
 * support bot can use it.
 */
export const HOST_PRIVACY_TITLE = "Privacy notice for hosts";
export const HOST_PRIVACY_VERSION = "2026-12-12";

/**
 * What a consent record stores as the text the cookie banner linked to, in
 * the guest site's format (`privacy@2026-10-03/en`). English only.
 */
export const HOST_PRIVACY_DOC_ID = `host-privacy@${HOST_PRIVACY_VERSION}/en`;

/** The current version, on the business app. Public. */
export const HOST_PRIVACY_PATH = "/legal/host-privacy";

/** One exact version, current or superseded. */
export function hostPrivacyVersionPath(version: string): string {
  return `${HOST_PRIVACY_PATH}/v/${encodeURIComponent(version)}`;
}
