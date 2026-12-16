"use client";

import { RouteError } from "@/components/route-error";

/**
 * A figure that cannot be read shows no figures: wrong numbers are worse than
 * none. This keeps the dashboard chrome and offers a retry (`retry`, not the
 * older `reset`).
 */
export default function AnalyticsError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <RouteError
      error={error}
      retry={retry}
      title="Analytics couldn't load"
      description="Something went wrong while reading your figures. Try again in a moment."
    />
  );
}
