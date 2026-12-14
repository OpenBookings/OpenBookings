'use client';

import Link from 'next/link';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { CheckoutErrorCopy } from '../_lib/errors';

export type CheckoutNoticeProps = {
  copy: CheckoutErrorCopy;
  /** Rendered only when the failure is actually worth retrying in place. */
  onRetry?: () => void;
  /** "Try again" reads wrong for a lapsed hold, which is a fresh start. */
  retryLabel?: string;
  /** Where "Back to the property" goes: the property page, when we know it. */
  backHref?: string;
};

/**
 * Shown instead of the payment form when checkout cannot start or cannot
 * continue.
 *
 * There is deliberately no retry button on a failure `copy` marks as
 * unretryable: a button that reruns something we know will fail again teaches
 * the guest to keep pressing it. Those cases get a way out of the page
 * instead.
 */
export function CheckoutNotice({ copy, onRetry, retryLabel = 'Try again', backHref = '/' }: CheckoutNoticeProps) {
  return (
    <div
      role="alert"
      className="checkout-glass mx-auto w-full max-w-md space-y-5 rounded-3xl border border-white/[0.18] bg-black/40 p-8 backdrop-blur-xl"
    >
      <AlertTriangle className="size-8 text-(--spectrum-amber)" aria-hidden="true" />
      <p className="text-base leading-relaxed">{copy.message}</p>

      {copy.retryable && onRetry ? (
        <Button
          onClick={onRetry}
          className="h-12 w-full rounded-xl bg-white text-base font-semibold text-black hover:bg-white/90"
        >
          {retryLabel}
        </Button>
      ) : (
        <Button
          asChild
          variant="outline"
          className="h-12 w-full rounded-xl border-white/25 bg-transparent text-base font-semibold text-white hover:bg-white/10 hover:text-white"
        >
          <Link href={backHref}>Back to the property</Link>
        </Button>
      )}
    </div>
  );
}
