"use client";

import { useSyncExternalStore } from "react";
import { toSignInMethod, type SignInMethod } from "@openbookings/auth/last-sign-in";
import { authClient } from "@/lib/auth-client";
import { cn } from "@/lib/utils";

const noSubscription = () => () => {};

/** How this browser last signed in, or null: never here, or not known during hydration. */
export function useLastSignIn(): SignInMethod | null {
  return useSyncExternalStore(
    noSubscription,
    () => toSignInMethod(authClient.getLastUsedLoginMethod()),
    () => null,
  );
}

/** Sits on the top right corner of a `relative` parent, so showing it moves nothing. */
export function LastUsedTag({ className }: { className?: string }) {
  return (
    <span className={cn("pointer-events-none absolute -top-2 -right-1.5 z-10 rounded-full border border-white/20 bg-neutral-800 px-1.5 py-0.5 text-[10px] leading-none font-medium text-white", className)}>
      Last used
    </span>
  );
}
