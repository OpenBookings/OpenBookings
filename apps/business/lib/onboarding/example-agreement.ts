import type { InForce } from "@openbookings/site-config/legal";

/** A Host Agreement in force, for tests. */
export const AGREEMENT: InForce = {
  docId: "host-agreement@2.0",
  version: "2.0",
  url: "https://legal.example/host-agreement/v/2.0",
  copyUrl: "https://legal.example/host-agreement/v/2.0/copy.html",
  textUrl: "https://legal.example/host-agreement/v/2.0/text",
  inShort: ["Guests pay you directly", "Never on tourist tax"],
};

/** The version after it. */
export const NEWER_AGREEMENT: InForce = { ...AGREEMENT, docId: "host-agreement@2.1", version: "2.1", url: "https://legal.example/host-agreement/v/2.1" };
