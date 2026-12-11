/**
 * The rules of host onboarding that the help docs, the onboarding screens and
 * the sign-request emails state. Docs claims tests import them from here.
 *
 * In a file of its own, importing only the import-free host-privacy module,
 * so client components can use it without pulling in the database client.
 */

/** OpenBookings is for hotels with this many rooms or more, for now. */
export const MIN_HOTEL_ROOMS = 20;

/**
 * How long a link to accept the Host Agreement on a host's behalf stays valid.
 * An unused request is deleted when it expires.
 */
export const SIGN_REQUEST_TTL_DAYS = 14;

/**
 * Photos a hotel needs before it can go live: the hero plus at least four
 * gallery photos, each gallery photo with alt text. The property editor's
 * Photos section and the Overview checklist apply it.
 */
export const MIN_LISTING_PHOTOS = 5;

/** Where onboarding's "Privacy" link goes: the public Privacy notice for hosts. */
export { HOST_PRIVACY_PATH } from "./host-privacy";
