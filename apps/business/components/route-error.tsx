"use client";

import * as Sentry from "@sentry/nextjs";
import { TriangleAlert } from "lucide-react";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { cn } from "@/lib/utils";

/**
 * The host app's error boundary body: what a route segment shows instead of
 * a white screen when something in it throws. The segment's `error.tsx`
 * renders it below its layout, so the dashboard chrome (sidebar, header)
 * stays and the host can retry or go elsewhere. The error goes to Sentry,
 * as global-error.tsx does.
 */
export function RouteError({
  error,
  retry,
  title = "This page couldn't load",
  description = "Something went wrong on our side. Try again in a moment.",
  className,
}: {
  error: unknown;
  retry: () => void;
  title?: string;
  description?: string;
  className?: string;
}) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <Empty className={cn("gap-5 md:p-10", className)}>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <TriangleAlert aria-hidden />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button onClick={() => retry()}>Try again</Button>
      </EmptyContent>
    </Empty>
  );
}
