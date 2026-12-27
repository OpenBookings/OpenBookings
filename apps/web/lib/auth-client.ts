import { publicEnv } from "@openbookings/site-config";
import { createGuestAuthClient } from "@openbookings/auth/client/guest";

export const authClient = createGuestAuthClient(
  publicEnv("NEXT_PUBLIC_WEB_URL", process.env.NEXT_PUBLIC_WEB_URL) ?? "https://openbookings.co"
);
