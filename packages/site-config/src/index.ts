/** What the legal site and the support bot share with the platform. */
export const BRAND_NAME = "OpenBookings";
export const BRAND_LOGO_URL = "https://cdn.openbookings.co/Public/Openbookings-logo-v2.png";
export const WEB_URL = (process.env.NEXT_PUBLIC_WEB_URL || "https://openbookings.co").replace(/\/+$/, "");
export const BUSINESS_URL = (process.env.NEXT_PUBLIC_BUSINESS_URL || "https://business.openbookings.co").replace(/\/+$/, "");

/** Someone else's platform, without OpenBookings B.V.'s legal texts. */
export const SELF_HOSTED = process.env.NEXT_PUBLIC_SELF_HOSTED === "true";
