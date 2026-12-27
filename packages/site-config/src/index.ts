import { publicEnv } from "./public-env";

export { publicEnv, publicEnvScript, publicEnvValues } from "./public-env";

/**
 * What an operator who runs their own copy changes: the name, the logo, the
 * contact address and the legal documents. Unset, everything is
 * OpenBookings' own.
 */

/** True in the published self-host images (self-host/), which set it at build time. */
export const SELF_HOSTED = process.env.NEXT_PUBLIC_SELF_HOSTED === "true";

export const BRAND_NAME = publicEnv("NEXT_PUBLIC_BRAND_NAME", process.env.NEXT_PUBLIC_BRAND_NAME) ?? "OpenBookings";

/** The company behind the site, under every email. */
export const BRAND_COMPANY =
  publicEnv("NEXT_PUBLIC_BRAND_COMPANY", process.env.NEXT_PUBLIC_BRAND_COMPANY) ??
  (SELF_HOSTED ? BRAND_NAME : "OpenBookings B.V., the Netherlands");

export const WEB_URL = (publicEnv("NEXT_PUBLIC_WEB_URL", process.env.NEXT_PUBLIC_WEB_URL) ?? "https://openbookings.co").replace(/\/+$/, "");
export const BUSINESS_URL = (
  publicEnv("NEXT_PUBLIC_BUSINESS_URL", process.env.NEXT_PUBLIC_BUSINESS_URL) ?? "https://business.openbookings.co"
).replace(/\/+$/, "");

/** A site's address as people read it: "openbookings.co". */
export const hostOf = (url: string) => new URL(url).host;

/** A self-hosted site without a logo gets a plain bed: ours is a trademark that others may not use (TRADEMARKS.md). */
const operatorLogo = publicEnv("NEXT_PUBLIC_BRAND_LOGO_URL", process.env.NEXT_PUBLIC_BRAND_LOGO_URL) ?? `${WEB_URL}/default-mark.png`;

/** An absolute URL: emails use it too. */
export const BRAND_LOGO_URL = SELF_HOSTED ? operatorLogo : "https://cdn.openbookings.co/Public/Openbookings-logo-v2.png";

/** The browser tab's icon on a self-hosted site; ours is a file of each app. */
export const BRAND_ICON_URL = SELF_HOSTED ? operatorLogo : undefined;

export const SUPPORT_EMAIL =
  publicEnv("NEXT_PUBLIC_SUPPORT_EMAIL", process.env.NEXT_PUBLIC_SUPPORT_EMAIL) ?? "support@openbookings.co";

/** Where people send privacy requests. */
export const PRIVACY_EMAIL =
  publicEnv("NEXT_PUBLIC_PRIVACY_EMAIL", process.env.NEXT_PUBLIC_PRIVACY_EMAIL) ??
  (SELF_HOSTED ? SUPPORT_EMAIL : "privacy@openbookings.co");

/** Help for hosts. Undefined on a self-hosted site without its own: ours state OpenBookings' rules, not the operator's. */
export const DOCS_URL =
  publicEnv("NEXT_PUBLIC_DOCS_URL", process.env.NEXT_PUBLIC_DOCS_URL) ?? (SELF_HOSTED ? undefined : "https://docs.openbookings.co");

/** AGPL-3.0 §13: whoever runs a changed version links to its source here. */
export const SOURCE_CODE_URL =
  publicEnv("NEXT_PUBLIC_SOURCE_CODE_URL", process.env.NEXT_PUBLIC_SOURCE_CODE_URL) ??
  "https://github.com/OpenBookings/OpenBookings";

/**
 * The operator's own legal documents. The ones in this repository are
 * OpenBookings B.V.'s, so a self-hosted site never shows them: its /legal
 * pages go to these addresses instead.
 */
export const OPERATOR_LEGAL_URLS = {
  terms: publicEnv("NEXT_PUBLIC_TERMS_URL", process.env.NEXT_PUBLIC_TERMS_URL),
  privacy: publicEnv("NEXT_PUBLIC_PRIVACY_URL", process.env.NEXT_PUBLIC_PRIVACY_URL),
  "host-privacy":
    publicEnv("NEXT_PUBLIC_HOST_PRIVACY_URL", process.env.NEXT_PUBLIC_HOST_PRIVACY_URL) ??
    publicEnv("NEXT_PUBLIC_PRIVACY_URL", process.env.NEXT_PUBLIC_PRIVACY_URL),
} as const;
