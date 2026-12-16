/**
 * How long a team invitation stays open. The auth config (host.ts) applies it;
 * the team page states it. In a file of its own, with no imports, so client
 * components can read it without pulling the auth server into the bundle.
 */
export const INVITATION_EXPIRES_IN_SECONDS = 7 * 24 * 60 * 60;

/** The same period in whole days, as the team page states it: 7. */
export const INVITATION_EXPIRES_IN_DAYS = INVITATION_EXPIRES_IN_SECONDS / 86_400;
