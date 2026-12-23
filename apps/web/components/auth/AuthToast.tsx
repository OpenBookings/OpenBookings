"use client";

import { CircleAlert, X } from "lucide-react";
import { Toaster, toast } from "sonner";
import type { AuthErrorMessage } from "@/lib/auth/auth-errors";

/** The sign-in toaster's own id: the account pages' bottom-right toaster never shows these, nor this one theirs. */
const TOASTER_ID = "auth";
/** One sign-in error at a time: a new one replaces the last. */
const TOAST_ID = "auth-error";
/** Long enough to read both lines twice. */
export const AUTH_TOAST_DURATION_MS = 8_000;

/**
 * Where sign-in errors appear: top centre, over everything (the sign-in
 * overlay included). Mounted once, in the root layout.
 */
export function AuthToaster() {
  return <Toaster id={TOASTER_ID} position="top-center" theme="dark" offset={16} mobileOffset={12} />;
}

/**
 * Says why signing in failed: what to do in bold, then why. Dark like the
 * card, red icon and red edge: an error still reads as an error, without a
 * white flash on the photo behind it.
 */
export function showAuthError(message: AuthErrorMessage) {
  toast.custom(
    (id) => (
      <div
        role="alert"
        className="flex w-[min(372px,calc(100vw-24px))] items-start gap-3 rounded-xl border border-red-400/35 bg-zinc-900/95 py-3.5 pr-3 pl-4 text-white shadow-[0_12px_32px_rgba(0,0,0,0.45)] backdrop-blur-md"
      >
        <span aria-hidden className="mt-px grid size-7 shrink-0 place-items-center rounded-full bg-red-500/15">
          <CircleAlert className="size-4 text-red-400" strokeWidth={2.2} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm leading-snug font-semibold">{message.title}</p>
          <p className="mt-0.5 text-[13.5px] leading-snug text-white/70">{message.description}</p>
        </div>
        <button
          type="button"
          onClick={() => toast.dismiss(id)}
          aria-label="Dismiss"
          className="-mt-0.5 grid size-7 shrink-0 place-items-center rounded-md text-white/50 transition-colors hover:bg-white/10 hover:text-white"
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>
    ),
    { id: TOAST_ID, toasterId: TOASTER_ID, duration: AUTH_TOAST_DURATION_MS },
  );
}

/** Clears the error once the guest tries again or changes what it was about. */
export function dismissAuthError() {
  toast.dismiss(TOAST_ID);
}
