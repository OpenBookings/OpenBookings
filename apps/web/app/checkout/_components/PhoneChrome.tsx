'use client';

import { BRAND_ICON_URL, BRAND_NAME } from '@openbookings/site-config';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import Image from 'next/image';
import { Check, ChevronLeft, ChevronRight, Clock, Lock } from 'lucide-react';
import { useCheckoutElements } from '@stripe/react-stripe-js/checkout';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { holdLabel } from '../_lib/reassurance';
import { PolicyFooter, type TripSummaryCancellation } from './TripSummary';

/**
 * Checkout on a phone: three steps on one page — your stay, your details,
 * payment — with what matters on every step kept on screen: where you are, the
 * hold, both marks, and the policies. From `lg` up all three show side by side
 * and none of this renders.
 */

export type CheckoutStep = 1 | 2 | 3;

export const STEP_LABELS = ['Your stay', 'Details', 'Payment'] as const;
const STEP_PARAM: Record<CheckoutStep, string | null> = { 1: null, 2: 'details', 3: 'payment' };

/** The query that turns the steps off: Tailwind's `lg`. */
export const WIDE_QUERY = '(min-width: 64rem)';

function stepFromUrl(): CheckoutStep {
  const param = new URL(window.location.href).searchParams.get('step');
  return param === 'payment' ? 3 : param === 'details' ? 2 : 1;
}

function urlFor(step: CheckoutStep): string {
  const url = new URL(window.location.href);
  const param = STEP_PARAM[step];
  if (param) url.searchParams.set('step', param);
  else url.searchParams.delete('step');
  return `${url.pathname}${url.search}${url.hash}`;
}

/** Re-read on back and forward, and on our own pushes (which fire no event). */
const listeners = new Set<() => void>();
function subscribe(onChange: () => void) {
  listeners.add(onChange);
  window.addEventListener('popstate', onChange);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener('popstate', onChange);
  };
}

/** Where this page keeps, in each history entry, how many checkout steps lie behind it. */
const DEPTH_KEY = 'obCheckoutDepth';

/** Steps behind the current entry that this page pushed: how far back `history.go` may go. */
function depthOf(state: unknown): number {
  const depth = (state as Record<string, unknown> | null)?.[DEPTH_KEY];
  return typeof depth === 'number' ? depth : 0;
}

/**
 * The step, kept in the address (`?step=details`) so each one is a history
 * entry: a phone's back gesture goes to the previous step instead of leaving
 * checkout and the hold with it. Going back never pops past the entries this
 * page made, so a guest who opened checkout on a later step isn't sent off the
 * page. Each entry carries its own depth in `history.state`, so the count stays
 * right through the browser's back and forward buttons and a reload.
 */
export function useCheckoutStep(): { step: CheckoutStep; goTo: (step: CheckoutStep) => void } {
  const step = useSyncExternalStore(subscribe, stepFromUrl, () => 1 as CheckoutStep);

  const goTo = useCallback(
    (next: CheckoutStep) => {
      const current = stepFromUrl();
      if (next === current) return;
      const state = window.history.state as Record<string, unknown> | null;
      const depth = depthOf(state);
      if (next > current) {
        window.history.pushState({ ...state, [DEPTH_KEY]: depth + 1 }, '', urlFor(next));
      } else if (current - next <= depth) {
        window.history.go(next - current);
        return; // popstate re-reads
      } else {
        // Opened on a later step: nothing of ours to pop, so swap this entry.
        window.history.replaceState({ ...state, [DEPTH_KEY]: 0 }, '', urlFor(next));
      }
      listeners.forEach((l) => l());
    },
    []
  );

  // Each step starts at its top.
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [step]);

  return { step, goTo };
}

/** "14:30", 24-hour whatever the browser's locale. */
const clockTime = (ms: number) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

/** How often the hold label re-reads the clock. */
const HOLD_TICK_MS = 15_000;

/**
 * "Held until 14:30", then "2 min left" in amber at the end. Calm on purpose:
 * a ticking countdown would hurry the guest through the one page where they
 * should read.
 */
export function HoldLabel({ expiresAt, variant }: { expiresAt: number; variant: 'pill' | 'inline' }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), HOLD_TICK_MS);
    return () => clearInterval(timer);
  }, []);
  const { text, urgent } = holdLabel(expiresAt, now, clockTime);
  if (variant === 'inline') {
    return (
      <span className={`flex items-center gap-1.5 text-xs font-normal ${urgent ? 'text-(--spectrum-amber)' : 'text-muted-foreground'}`}>
        <Clock aria-hidden className="size-3.5" />
        {text}
      </span>
    );
  }
  return (
    <span
      title="Your booking is held for you until then"
      className={`inline-flex h-7.5 items-center gap-1.5 rounded-full border px-2.5 text-xs font-semibold whitespace-nowrap ${
        urgent
          ? 'border-(--spectrum-amber)/45 bg-(--spectrum-amber)/15 text-(--spectrum-amber)'
          : 'border-white/20 bg-white/10 text-white'
      }`}
    >
      <Lock aria-hidden className="size-3.5" strokeWidth={2.25} />
      {text}
    </span>
  );
}

function Stepper({ step, onGo }: { step: CheckoutStep; onGo: (step: CheckoutStep) => void }) {
  return (
    <ol aria-label="Checkout steps" className="flex items-center gap-2 px-1">
      {STEP_LABELS.map((label, i) => {
        const n = (i + 1) as CheckoutStep;
        const done = n < step;
        const current = n === step;
        return (
          <li key={label} className={`flex items-center gap-2 ${n < 3 ? 'min-w-0 flex-1' : 'flex-none'}`}>
            <button
              type="button"
              // Only finished steps go anywhere: the way forward is the bottom bar.
              onClick={done ? () => onGo(n) : undefined}
              aria-disabled={!done || undefined}
              aria-current={current ? 'step' : undefined}
              className={`-my-1.5 flex min-h-11 items-center gap-1.5 rounded-full whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-white/70 ${done ? 'cursor-pointer' : 'cursor-default'}`}
            >
              <span
                aria-hidden
                className={`grid size-5.5 place-items-center rounded-full text-xs font-bold ${
                  current
                    ? 'bg-white text-black'
                    : done
                      ? 'bg-(--spectrum-mint)/20 text-(--spectrum-mint)'
                      : 'border border-white/35 text-white/70'
                }`}
              >
                {done ? <Check className="size-3.5" strokeWidth={3} /> : n}
              </span>
              <span className={`text-[13px] ${current ? 'font-semibold text-white' : 'text-white/75'}`}>
                {label}
                {done && <span className="sr-only"> (done, go back)</span>}
              </span>
            </button>
            {n < 3 && (
              <span
                aria-hidden
                className={`h-px min-w-3 flex-1 ${done ? 'bg-(--spectrum-mint)/60' : 'bg-white/25'}`}
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}

export function PhoneHeader({
  step,
  onGo,
  logoUrl,
  propertyName,
  holdExpiresAt,
}: {
  step: CheckoutStep;
  onGo: (step: CheckoutStep) => void;
  logoUrl: string;
  propertyName: string;
  holdExpiresAt: number;
}) {
  return (
    <header className="sticky top-0 z-30 flex flex-col gap-2.5 border-b border-white/15 bg-black/35 px-3 pt-[max(0.5rem,env(safe-area-inset-top))] pb-3 text-white backdrop-blur-xl lg:hidden">
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          aria-label={`Back to ${STEP_LABELS[step - 2]?.toLowerCase() ?? 'your stay'}`}
          onClick={() => onGo((step - 1) as CheckoutStep)}
          className={`grid size-11 shrink-0 place-items-center rounded-full outline-none hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white/70 ${step === 1 ? 'invisible' : ''}`}
        >
          <ChevronLeft aria-hidden className="size-5" />
        </button>
        {/* The partnership, as a letterhead: the hotel's mark, then ours. */}
        {/* The hold never gives way; a long hotel name does. */}
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {logoUrl ? (
            <Image src={logoUrl} alt={propertyName} width={96} height={24} className="h-6 w-auto max-w-24 min-w-0 object-contain" />
          ) : (
            <span className="truncate text-[10.5px] font-semibold tracking-[0.12em] text-white/90 uppercase">{propertyName}</span>
          )}
          <span aria-hidden className="shrink-0 text-[11px] text-white/45">
            ✕
          </span>
          <Image src={BRAND_ICON_URL ?? '/OB-LOGO-LIGHT.png'} alt={BRAND_NAME} width={32} height={24} unoptimized className="h-6 w-auto shrink-0" />
        </div>
        <div className="shrink-0">
          <HoldLabel expiresAt={holdExpiresAt} variant="pill" />
        </div>
      </div>
      <Stepper step={step} onGo={onGo} />
    </header>
  );
}

/**
 * The on-screen keyboard is up: the visible area is well short of the layout
 * viewport. Zoom shrinks the visible area too, so it is scaled back first.
 */
const KEYBOARD_MIN_PX = 150;
function keyboardUp(): boolean {
  const vv = window.visualViewport;
  if (!vv) return true; // can't tell: trust focus alone
  return window.innerHeight - vv.height * vv.scale > KEYBOARD_MIN_PX;
}

/**
 * True while the guest is typing in one of our own fields with the keyboard
 * up. Focus alone isn't enough: Android's back gesture closes the keyboard but
 * leaves the field focused, and the bar (with Continue) must come back then.
 */
function useTypingInField(): boolean {
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    const check = () => {
      const el = document.activeElement;
      const inField =
        (el instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'submit'].includes(el.type)) ||
        el instanceof HTMLSelectElement ||
        el instanceof HTMLTextAreaElement;
      setTyping(inField && keyboardUp());
    };
    // On focusout the next element isn't active yet.
    const later = () => setTimeout(check, 0);
    document.addEventListener('focusin', later);
    document.addEventListener('focusout', later);
    window.visualViewport?.addEventListener('resize', check);
    return () => {
      document.removeEventListener('focusin', later);
      document.removeEventListener('focusout', later);
      window.visualViewport?.removeEventListener('resize', check);
    };
  }, []);
  return typing;
}

/**
 * The bottom bar: the cancellation line, which opens every policy, then the
 * total and the way forward. On the payment step the Pay button takes the row:
 * PaymentCard portals it into `paySlotRef`, so it stays the form's own button.
 */
export function PhoneFooter({
  step,
  onContinue,
  reassurance,
  onOpenPolicies,
  totalNote,
  paySlotRef,
  payBlocked,
}: {
  step: CheckoutStep;
  onContinue: () => void;
  reassurance: { tone: 'free' | 'neutral'; text: string };
  onOpenPolicies: () => void;
  /** Under the total: "3 nights", or what's paid at the property. */
  totalNote: string;
  paySlotRef: (el: HTMLDivElement | null) => void;
  /** Payment step with the Non-refundable tick still empty: Pay shows, but points at the tick. */
  payBlocked: (() => void) | null;
}) {
  const checkoutState = useCheckoutElements();
  // A fixed bar rides up with an Android keyboard and covers the field being
  // typed in; it steps aside until the keyboard goes.
  const typing = useTypingInField();
  const total = checkoutState.type === 'success' ? checkoutState.checkout.total.total.amount : null;
  const free = reassurance.tone === 'free';

  return (
    <div
      className={`fixed inset-x-0 bottom-0 z-40 border-t border-white/15 bg-black/55 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-white backdrop-blur-xl lg:hidden ${typing ? 'hidden' : ''}`}
    >
      <button
        type="button"
        onClick={onOpenPolicies}
        aria-haspopup="dialog"
        className="flex min-h-11 w-full items-center gap-2 text-left text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-white/70"
      >
        {free && <Check aria-hidden className="size-4 shrink-0 text-(--spectrum-mint)" strokeWidth={2.5} />}
        <span className={`min-w-0 flex-1 truncate ${free ? 'text-(--spectrum-mint)' : 'text-white/85'}`}>{reassurance.text}</span>
        <span className="flex shrink-0 items-center gap-0.5 text-white/85">
          Policies
          <ChevronRight aria-hidden className="size-3.5" />
        </span>
      </button>

      {step < 3 ? (
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            {total ? (
              <p className="text-lg leading-tight font-semibold tabular-nums">{total}</p>
            ) : (
              <span aria-hidden className="block h-5 w-24 animate-pulse rounded-full bg-white/12" />
            )}
            <p className="truncate text-xs text-white/70">{totalNote}</p>
          </div>
          <button
            type="button"
            onClick={onContinue}
            className="h-13 shrink-0 rounded-2xl bg-white px-5.5 text-base font-semibold text-black outline-none hover:bg-white/90 focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-black"
          >
            {step === 1 ? 'Continue' : 'Continue to payment'}
          </button>
        </div>
      ) : payBlocked ? (
        <button
          type="button"
          aria-disabled
          onClick={payBlocked}
          className="flex h-13 w-full items-center justify-center gap-2 rounded-2xl bg-white/40 text-base font-semibold text-black/70"
        >
          <Lock aria-hidden className="size-4" />
          Pay {total}
        </button>
      ) : (
        <div ref={paySlotRef} />
      )}
    </div>
  );
}

/** Every policy, one tap from every step: the sheet behind the cancellation line. */
export function PoliciesSheet({
  open,
  onOpenChange,
  cancellations,
  payAtPropertyNote,
  times,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  cancellations: TripSummaryCancellation[];
  payAtPropertyNote: string | null;
  times: string | null;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        overlayClassName="bg-black/45 backdrop-blur-none"
        className="checkout-glass spectrum-hairline top-auto bottom-0 left-0 max-h-[85svh] max-w-none translate-x-0 translate-y-0 gap-4 overflow-y-auto rounded-none rounded-t-3xl border-x-0 border-b-0 border-white/[0.18] bg-[rgb(18_18_22/0.82)] px-4 pt-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-white backdrop-blur-2xl data-[state=closed]:zoom-out-100 data-[state=open]:zoom-in-100 data-[state=closed]:slide-out-to-bottom-8 data-[state=open]:slide-in-from-bottom-8 sm:max-w-none lg:hidden [&>[data-slot=dialog-close]]:top-5 [&>[data-slot=dialog-close]]:right-3 [&>[data-slot=dialog-close]]:grid [&>[data-slot=dialog-close]]:size-11 [&>[data-slot=dialog-close]]:place-items-center [&>[data-slot=dialog-close]]:rounded-full [&>[data-slot=dialog-close]:not(:focus-visible)]:ring-0 [&>[data-slot=dialog-close]:not(:focus-visible)]:ring-offset-0 [&>[data-slot=dialog-close]_svg]:size-5"
      >
        <DialogTitle className="font-serif text-[26px] leading-none font-normal">Policies</DialogTitle>
        <DialogDescription className="sr-only">What cancelling costs, and the terms of this booking.</DialogDescription>
        <PolicyFooter cancellations={cancellations} payAtPropertyNote={payAtPropertyNote} times={times} />
      </DialogContent>
    </Dialog>
  );
}
