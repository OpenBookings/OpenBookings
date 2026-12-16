"use client";

import { RouteError } from "@/components/route-error";

/** The signer's page: a failed load offers a retry instead of a white screen. */
export default function SignError({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteError error={error} retry={retry} className="min-h-dvh" />;
}
