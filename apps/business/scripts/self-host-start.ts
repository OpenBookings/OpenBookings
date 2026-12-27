/** Bundled into the self-host image, where it runs before the server. See this app's Dockerfile. */
import { prepareSelfHosted } from "@openbookings/site-config/start";
import { selfHostedPolicy } from "../lib/csp";

prepareSelfHosted({ manifestPath: "apps/business/.next/routes-manifest.json", policy: selfHostedPolicy, siteUrl: "NEXT_PUBLIC_BUSINESS_URL" });
