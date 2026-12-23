import { createAuthClient } from "better-auth/react";
import {
  lastLoginMethodClient,
  magicLinkClient,
  inferAdditionalFields,
} from "better-auth/client/plugins";
import { passkeyClient } from "@better-auth/passkey/client";
import { lastSignInOptions } from "../last-sign-in";

/** Client for apps/web, matching the guest server: no organization or two-factor plugin. */
export function createGuestAuthClient(baseURL: string) {
  return createAuthClient({
    baseURL,
    plugins: [
      magicLinkClient(),
      lastLoginMethodClient({ cookieName: lastSignInOptions.cookieName }),
      passkeyClient(),
      inferAdditionalFields({
        user: {
          account_type: { type: "string" },
          firstName: { type: "string" },
          lastName: { type: "string" },
        },
      }),
    ],
  });
}
