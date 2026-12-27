import { publicEnv } from "@openbookings/site-config";
import { createHostAuthClient } from "@openbookings/auth/client/host";

export const authClient = createHostAuthClient(
  publicEnv("NEXT_PUBLIC_BUSINESS_URL", process.env.NEXT_PUBLIC_BUSINESS_URL) ?? "https://business.openbookings.co"
);
