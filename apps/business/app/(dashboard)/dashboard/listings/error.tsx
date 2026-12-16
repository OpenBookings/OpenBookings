"use client";

import { RouteError } from "@/components/route-error";

/** Below the Listings layout, so its header stays when an editor throws. */
export default function ListingsError({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteError error={error} retry={retry} />;
}
