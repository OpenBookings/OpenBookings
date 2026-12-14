'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Lock, ShieldCheck } from 'lucide-react';
import * as Sentry from '@sentry/nextjs';
import { ExpressCheckoutElement, PaymentElement, useCheckoutElements } from '@stripe/react-stripe-js/checkout';
import type {
  StripeCheckoutExpressCheckoutElementOptions,
  StripeError,
  StripeExpressCheckoutElementConfirmEvent,
} from '@stripe/stripe-js';
import {
  CHECKOUT_ALREADY_PAID,
  CHECKOUT_EXPIRED,
  ELEMENT_LOAD_FAILED,
  OFFLINE,
  checkoutErrorCopy,
  alertForConfirmError,
  describeValidationError,
  isExpiredSessionError,
  unexpectedPaymentError,
} from '../_lib/errors';
import { SearchLight } from '@/components/search/SearchLight';
import { toStripeContact } from '../_lib/guest-details';
import { CheckoutNotice } from './CheckoutNotice';
import { CHECKOUT_CARD } from './DetailsCard';
import { HoldLabel } from './PhoneChrome';
import type { CheckoutDetailsController } from './useCheckoutDetails';

/**
 * The payment card: Stripe's wallet buttons and payment box, and our Pay
 * button. Nothing else.
 *
 * The guest's name, phone and address live in the details card above and are
 * saved to their account before Stripe is asked to charge; they reach Stripe
 * as part of `confirm`. So this card collects only what is Stripe's to
 * collect, inside Stripe's own frames.
 *
 * Which methods show is not ours to decide: Stripe draws what the hotel's
 * account allows for this currency, amount and device. The wallet row is
 * simply absent when Stripe has no wallet to offer.
 */

export type PaymentCardProps = {
  /** The intent's hold has run out (`useHoldCountdown`), so the form must go. */
  holdLapsed: boolean;
  /** Asks the parent for a brand new Session. */
  onRestart: () => void;
  /** The property page, where a lapsed hold starts again. */
  backHref: string;
  /** The details card's state: validated and saved before anything is charged. */
  details: CheckoutDetailsController;
  /** Named in the trust line: the hotel is the merchant (a direct charge). */
  propertyName: string;
  /** Unix milliseconds the hold ends, for the card's header on a wide screen (a phone has it in its header). */
  holdExpiresAt: number;
  /** The cancellation line above Pay on a wide screen (a phone has it in its bottom bar). */
  reassurance: { tone: 'free' | 'neutral'; text: string };
  /** "+ €75.00 at the property for the extra bed", under Pay; null when nothing is paid there. */
  payAtPropertyLine: string | null;
  /** On a phone: the bottom bar's slot, where Pay goes. Null on a wide screen, where Pay stays in the card. */
  paySlot: HTMLElement | null;
  /** The details don't pass, so a phone goes back to the details step, where the card shows what's wrong. */
  onDetailsInvalid: () => void;
};

/** Lets a Pay button outside the form (in the phone's bottom bar) submit it. */
const PAY_FORM_ID = 'checkout-pay-form';

/**
 * Stripe's elements show nothing until they have loaded. If one never says it
 * is ready, the guest still gets the form after this long rather than a
 * skeleton forever.
 */
const READY_FALLBACK_MS = 8000;

type ConfirmError = { code?: string | null; message?: string; paymentFailed?: { declineCode?: string | null } };

function isOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function Skeleton() {
  return (
    <div className="space-y-3" aria-hidden="true">
      <div className="h-11 animate-pulse rounded-xl bg-white/10" />
      <div className="h-24 animate-pulse rounded-xl bg-white/10" />
      <div className="h-12 animate-pulse rounded-xl bg-white/10" />
    </div>
  );
}

export function PaymentCard({
  holdLapsed,
  onRestart,
  backHref,
  details,
  propertyName,
  holdExpiresAt,
  reassurance,
  payAtPropertyLine,
  paySlot,
  onDetailsInvalid,
}: PaymentCardProps) {
  const checkoutState = useCheckoutElements();
  // Stripe refusing a confirm because the session expired; the countdown
  // covers the hold itself.
  const [sessionLapsed, setSessionLapsed] = useState(false);
  const [formFailed, setFormFailed] = useState(false);
  const [walletsReady, setWalletsReady] = useState(false);
  const [hasWallets, setHasWallets] = useState(false);
  const [paymentReady, setPaymentReady] = useState(false);
  const [waitedTooLong, setWaitedTooLong] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A ref as well as state: a double click lands before React re-renders.
  const submitting = useRef(false);
  const errorRef = useRef<HTMLParagraphElement>(null);

  const providerError = checkoutState.type === 'error' ? checkoutState.error.message : null;
  useEffect(() => {
    if (!providerError) return;
    Sentry.captureException(new Error(providerError), { tags: { area: 'checkout', stage: 'provider' } });
  }, [providerError]);

  useEffect(() => {
    const timer = setTimeout(() => setWaitedTooLong(true), READY_FALLBACK_MS);
    return () => clearTimeout(timer);
  }, []);

  const shownError = error ?? details.saveError;
  useEffect(() => {
    if (shownError) errorRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [shownError]);

  const onLoadError = useCallback((event: { error: StripeError }) => {
    Sentry.captureException(event.error, { tags: { area: 'checkout', stage: 'element-load' } });
    setFormFailed(true);
  }, []);

  const checkout = checkoutState.type === 'success' ? checkoutState.checkout : null;

  /** Puts a failed confirm into words; a lapsed session takes the card over instead. */
  const showConfirmError = useCallback(
    (confirmError: ConfirmError, elementShowsDeclines: boolean) => {
      if (isExpiredSessionError(confirmError)) {
        setSessionLapsed(true);
        return;
      }
      const { message, report, unmappedCode } = alertForConfirmError(confirmError, { elementShowsDeclines });
      if (report) {
        Sentry.captureException(new Error(confirmError.message || 'Checkout confirm failed'), {
          level: unmappedCode ? 'warning' : 'error',
          tags: { area: 'checkout', stage: 'confirm', ...(unmappedCode ? { unmappedDeclineCode: unmappedCode } : {}) },
          extra: { code: confirmError.code, sessionId: checkout?.id },
        });
      }
      setError(report && isOffline() ? unexpectedPaymentError({ confirmStarted: true, offline: true }) : message);
    },
    [checkout]
  );

  /** Card, iDEAL and the rest of Stripe's payment box. */
  async function pay(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!checkout || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    let leaving = false;
    // Past this point Stripe may have charged, so no error may claim otherwise.
    let confirmStarted = false;
    try {
      // Cheapest first, and nothing is written until all of it is complete.
      if (!details.validate()) {
        onDetailsInvalid();
        return;
      }
      const validation = await checkout.validateElements();
      if (validation.type === 'error') {
        setError(describeValidationError(validation.error));
        return;
      }
      const outcome = await details.save();
      if (!outcome.saved) {
        // Field errors show in the details card; a failed save shows its own sentence.
        if (outcome.reason === 'invalid') onDetailsInvalid();
        if (outcome.reason === 'failed' && isOffline()) setError(OFFLINE.message);
        return;
      }
      confirmStarted = true;
      const result = await checkout.confirm(toStripeContact(outcome.details));
      if (result.type === 'error') {
        showConfirmError(result.error, true);
        return;
      }
      // Methods that need no redirect resolve here; send the guest on ourselves.
      leaving = true;
      // A full load, not router.push: the return page reads the paid Session fresh.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign(`/checkout/return?session_id=${encodeURIComponent(result.session.id)}`);
    } catch (err) {
      Sentry.captureException(err, { tags: { area: 'checkout', stage: 'confirm' } });
      setError(unexpectedPaymentError({ confirmStarted, offline: isOffline() }));
    } finally {
      if (!leaving) {
        submitting.current = false;
        setBusy(false);
      }
    }
  }

  /**
   * Apple Pay and Google Pay. The checkout's wallet element offers no click
   * hook, so the details card is checked once the guest has approved in the
   * wallet: incomplete details fail the wallet payment and open the card on
   * the problem. A guest whose account is complete never meets that, since
   * the card starts as a summary only when everything is there.
   */
  const onWalletConfirm = async (event: StripeExpressCheckoutElementConfirmEvent) => {
    if (!checkout || submitting.current) {
      event.paymentFailed();
      return;
    }
    submitting.current = true;
    setBusy(true);
    setError(null);
    let leaving = false;
    let confirmStarted = false;
    try {
      const outcome = await details.save();
      if (!outcome.saved) {
        event.paymentFailed();
        if (outcome.reason === 'invalid') {
          setError('Complete your details, then pay again.');
          onDetailsInvalid();
        }
        return;
      }
      confirmStarted = true;
      const result = await checkout.confirm({
        expressCheckoutConfirmEvent: event,
        ...toStripeContact(outcome.details),
      });
      if (result.type === 'error') {
        showConfirmError(result.error, false);
        return;
      }
      leaving = true;
      // A full load, not router.push: the return page reads the paid Session fresh.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign(`/checkout/return?session_id=${encodeURIComponent(result.session.id)}`);
    } catch (err) {
      Sentry.captureException(err, { tags: { area: 'checkout', stage: 'wallet-confirm' } });
      event.paymentFailed();
      setError(unexpectedPaymentError({ confirmStarted, offline: isOffline() }));
    } finally {
      if (!leaving) {
        submitting.current = false;
        setBusy(false);
      }
    }
  };

  if (holdLapsed || sessionLapsed) {
    return <CheckoutNotice copy={CHECKOUT_EXPIRED} backHref={backHref} />;
  }

  if (checkoutState.type === 'loading') {
    return (
      <div className={CHECKOUT_CARD}>
        <Skeleton />
      </div>
    );
  }

  if (checkoutState.type === 'error') {
    // The provider only reports a message, with no code to classify on, so the
    // real one goes to Sentry and the guest gets copy that offers a way out.
    return <CheckoutNotice copy={checkoutErrorCopy('session_failed')} onRetry={onRestart} />;
  }

  const { checkout: session } = checkoutState;

  // A back button, a bfcache restore or a second tab can land the guest on a
  // Session that is already done. Showing the form again invites a second
  // payment for the same room.
  if (session.status.type === 'expired') {
    return <CheckoutNotice copy={CHECKOUT_EXPIRED} backHref={backHref} />;
  }
  if (session.status.type === 'complete') {
    return <CheckoutNotice copy={CHECKOUT_ALREADY_PAID} />;
  }

  if (formFailed) {
    return <CheckoutNotice copy={ELEMENT_LOAD_FAILED} onRetry={onRestart} />;
  }

  // Both of Stripe's pieces are measured before either is shown, so the wallet
  // row never appears and then vanishes, or arrives late and shoves the form.
  const ready = (walletsReady && paymentReady) || waitedTooLong;

  /**
   * Paper on ink with a soft spectrum halo, the payment step's one moment of
   * light. While Stripe confirms, the light runs round its edge instead, as it
   * does round the search bar while a search runs. Not disabled on an
   * incomplete form: pressing it should say what is missing. The amount is
   * Stripe's, so it can't differ from the charge.
   */
  const payButton = (inBar: boolean) => (
    <div className={`relative rounded-2xl ${busy ? '' : 'spectrum-halo'} ${!inBar && paySlot ? 'hidden' : ''}`}>
      <button
        type="submit"
        form={PAY_FORM_ID}
        disabled={busy}
        className="flex h-13 w-full items-center justify-center gap-2 rounded-2xl bg-white text-base font-semibold text-black transition-colors outline-none hover:bg-white/90 focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-black disabled:opacity-80"
      >
        {busy ? (
          'Paying…'
        ) : (
          <>
            <Lock aria-hidden className="size-4" />
            Pay {session.total.total.amount}
          </>
        )}
      </button>
      <SearchLight active={busy} />
    </div>
  );

  return (
    <section aria-labelledby="checkout-payment-heading" className={CHECKOUT_CARD}>
      {/* A phone names this step above the card and shows the hold in its header. */}
      <div className="mb-3 flex items-center justify-between gap-3 max-lg:sr-only">
        <h2 id="checkout-payment-heading" className="flex items-center gap-2 text-sm font-semibold">
          <Lock aria-hidden className="size-3.5" />
          Payment
        </h2>
        <HoldLabel expiresAt={holdExpiresAt} variant="inline" />
      </div>

      <div className="relative">
        {!ready && <Skeleton />}
        <div className={ready ? undefined : 'pointer-events-none absolute inset-x-0 top-0 opacity-0'} aria-hidden={!ready}>
          <ExpressCheckoutElement
            // Stripe's typings mark every option required; all but these are optional at runtime.
            options={
              {
                paymentMethods: { link: 'never', amazonPay: 'never' },
                // White on the dark glass, as Apple and Google ask for on dark backgrounds.
                buttonTheme: { applePay: 'white', googlePay: 'white' },
                buttonHeight: 48,
              } as StripeCheckoutExpressCheckoutElementOptions
            }
            onReady={(event) => {
              setHasWallets(Object.values(event.availablePaymentMethods ?? {}).some(Boolean));
              setWalletsReady(true);
            }}
            onConfirm={onWalletConfirm}
            onLoadError={onLoadError}
          />
          {hasWallets && (
            <div className="my-4 flex items-center gap-3 text-xs text-muted-foreground">
              <span className="h-px flex-1 bg-white/15" />
              or pay another way
              <span className="h-px flex-1 bg-white/15" />
            </div>
          )}

          <form id={PAY_FORM_ID} onSubmit={pay} noValidate className="space-y-4">
            <PaymentElement
              options={{
                layout: 'tabs',
                // Ours to send, from the details card, on confirm.
                fields: { billingDetails: { name: 'never', email: 'never', phone: 'never', address: 'never' } },
                // Link's "save my information" signup asks for an email and
                // phone of its own; off here as it is on the wallet row.
                wallets: { link: 'never' },
              }}
              onReady={() => setPaymentReady(true)}
              onLoadError={onLoadError}
            />

            {/* Always present, so assistive technology has a region to announce into. */}
            <p ref={errorRef} role="alert" aria-live="assertive" className="text-sm font-medium text-(--red-11) empty:hidden">
              {shownError}
            </p>

            <p
              className={`flex items-center gap-1.5 text-[13px] max-lg:hidden ${reassurance.tone === 'free' ? 'font-medium text-(--spectrum-mint)' : 'text-muted-foreground'}`}
            >
              <ShieldCheck aria-hidden className="size-4 shrink-0" />
              {reassurance.text}
            </p>

            {payButton(false)}
            {payAtPropertyLine && !paySlot && (
              <p className="-mt-1 text-center text-xs text-muted-foreground">{payAtPropertyLine}</p>
            )}
          </form>
        </div>
      </div>

      {/*
        The one thing a guest asks at the card form: who takes the money, and
        who sees the card. A direct charge, so the hotel; and the card goes to
        Stripe only (Privacy Policy, "card details never reach our servers").
      */}
      <p className="mt-4 flex items-start gap-2 text-[13px] leading-snug text-muted-foreground">
        <Lock aria-hidden className="mt-0.5 size-3.5 shrink-0 text-(--spectrum-sky)" />
        You pay {propertyName} through Stripe. We never see your card details.
      </p>

      {paySlot &&
        createPortal(
          <>
            {payButton(true)}
            {payAtPropertyLine && <p className="mt-1.5 text-center text-xs text-white/70">{payAtPropertyLine}</p>}
          </>,
          paySlot
        )}
    </section>
  );
}
