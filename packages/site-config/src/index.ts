/** The name, logo and addresses that apps outside the platform itself share. */
export const BRAND_NAME = "OpenBookings";
export const BRAND_LOGO_URL = "https://cdn.openbookings.co/Public/Openbookings-logo-v2.png";
export const WEB_URL = (process.env.NEXT_PUBLIC_WEB_URL || "https://openbookings.co").replace(/\/+$/, "");
export const BUSINESS_URL = (process.env.NEXT_PUBLIC_BUSINESS_URL || "https://business.openbookings.co").replace(/\/+$/, "");
