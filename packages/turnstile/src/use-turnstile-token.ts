'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { publicEnv } from '@openbookings/site-config';
import { turnstileDisabled, type TurnstileAction } from './actions';

/**
 * Mints a Turnstile token for one surface (`action`): checkout, the review
 * report form, or a sign-in form.
 *
 * Explicit render rather than the `class="cf-turnstile"` auto-render, because
 * this page outlives its submissions. A token is redeemed exactly once at
 * siteverify, so the retry path needs a *fresh* one — which means holding this
 * widget's own id and calling `turnstile.reset(id)` on it. Auto-render gives
 * no id back, so there would be nothing to reset.
 *
 * The sitekey is public by design — it ships in the page for the browser to
 * read. Only `TURNSTILE_SECRET`, on the server, is confidential.
 */

/** The widget registered for this project. Public. */
const SITE_KEY =
  publicEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY) ?? '0x4AAAAAACgQ1RzP_I4Cne2S';

/** Sent where the check is off; the server doesn't look at it then. */
const NO_CHECK_TOKEN = 'turnstile-disabled';

const SCRIPT_ID = 'cf-turnstile-api';
const ONLOAD_CALLBACK = '__cfTurnstileOnLoad';
const SCRIPT_SRC = `https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=${ONLOAD_CALLBACK}`;

type TurnstileApi = {
  render(
    container: HTMLElement,
    options: {
      sitekey: string;
      action?: string;
      callback?: (token: string) => void;
      'error-callback'?: () => void;
      'expired-callback'?: () => void;
      'timeout-callback'?: () => void;
      theme?: 'light' | 'dark' | 'auto';
      appearance?: 'always' | 'execute' | 'interaction-only';
    }
  ): string | undefined;
  reset(widgetId?: string): void;
  remove(widgetId?: string): void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
    [ONLOAD_CALLBACK]?: () => void;
  }
}

let scriptPromise: Promise<TurnstileApi> | null = null;

/**
 * Loads api.js once per page and resolves when `window.turnstile` is ready.
 *
 * Cached in a module-level promise: React strict mode mounts effects twice in
 * development, and two concurrent callers must share one script tag rather
 * than race to append a second.
 */
function loadTurnstile(): Promise<TurnstileApi> {
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise<TurnstileApi>((resolve, reject) => {
    if (window.turnstile) {
      resolve(window.turnstile);
      return;
    }

    window[ONLOAD_CALLBACK] = () => {
      if (window.turnstile) resolve(window.turnstile);
      else reject(new Error('Turnstile loaded without an API'));
    };

    const existing = document.getElementById(SCRIPT_ID);
    if (existing) return;

    const script = document.createElement('script');
    script.id = SCRIPT_ID;
    script.src = SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onerror = () => {
      // Let a later attempt re-add the tag; a blocked CDN is often transient.
      // The dead tag has to go too, or that attempt would wait on it forever.
      script.remove();
      scriptPromise = null;
      reject(new Error('Turnstile script failed to load'));
    };
    document.head.appendChild(script);
  });

  return scriptPromise;
}

export type TurnstileOptions = {
  /** The surface the server verifies the token for (verifyTurnstile). */
  action: TurnstileAction;
  /**
   * Whether to render the widget at all.
   *
   * False while the gate is still waiting on sign-in. A token is only valid
   * for a few minutes and is spent once at siteverify, so minting one before
   * the guest has finished a magic-link round trip only produces a stale token
   * — and a social sign-in reloads the page and discards it regardless.
   */
  enabled: boolean;
};

export type TurnstileState = {
  /** A fresh, unspent token, or null while one is being minted. */
  token: string | null;
  /** The challenge could not complete — script blocked, or the widget errored. */
  failed: boolean;
  /** Where the widget mounts. Must stay in the DOM for `reset` to work. */
  containerRef: React.RefObject<HTMLDivElement | null>;
  /** Discard the current token and mint another, loading the script again if it failed. Call before every retry. */
  reset: () => void;
  /**
   * A token to send, for forms that go out at a press: the widget may still be
   * starting then. Null when the challenge can't complete or takes longer than
   * `timeoutMs`. Each token is given out once; the next call mints another, so
   * callers need no `reset` (which could wipe a challenge being solved).
   */
  takeToken: (timeoutMs: number) => Promise<string | null>;
};

export function useTurnstileToken({ enabled, action }: TurnstileOptions): TurnstileState {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const [token, setTokenState] = useState<string | null>(null);
  const [failed, setFailedState] = useState(false);
  // The same two values for takeToken, which outlives the render it was called in.
  const latest = useRef<{ token: string | null; failed: boolean }>({ token: null, failed: false });
  const waiters = useRef(new Set<() => void>());
  const taken = useRef(false);
  // Raised to load the script again after it failed; there is no widget to reset then.
  const [loadAttempt, setLoadAttempt] = useState(0);

  const setToken = useCallback((next: string | null) => {
    latest.current.token = next;
    taken.current = false;
    setTokenState(next);
    if (next) waiters.current.forEach((wake) => wake());
  }, []);
  const setFailed = useCallback((next: boolean) => {
    latest.current.failed = next;
    setFailedState(next);
    if (next) waiters.current.forEach((wake) => wake());
  }, []);

  useEffect(() => {
    if (!enabled) return;
    if (turnstileDisabled()) {
      setToken(NO_CHECK_TOKEN);
      return;
    }
    let active = true;

    loadTurnstile()
      .then((turnstile) => {
        if (!active || !containerRef.current) return;
        // Already rendered (strict-mode double effect); leave it alone rather
        // than stacking a second widget into the same container.
        if (widgetIdRef.current !== null) return;

        const id = turnstile.render(containerRef.current, {
          sitekey: SITE_KEY,
          // Must match the action the route checks, or siteverify's response
          // is rejected server-side even though the challenge was solved.
          action,
          theme: 'dark',
          // Render nothing unless a human actually has to do something.
          //
          // The managed widget solves silently for most visitors, but under
          // the default `always` it still paints its ~300x65 branded box while
          // doing so — a piece of Cloudflare chrome sitting in the middle of
          // our layout for every guest, to report a result they never had to
          // participate in. `interaction-only` keeps the callback firing on a
          // silent solve and only draws the box when there is a challenge to
          // click, so the gate reserves space for it but usually shows none.
          appearance: 'interaction-only',
          callback: (issued: string) => {
            if (!active) return;
            setFailed(false);
            setToken(issued);
          },
          'error-callback': () => {
            if (active) setFailed(true);
          },
          // A token left unspent goes stale. Drop it and mint another rather
          // than sending one siteverify will reject.
          'expired-callback': () => {
            if (!active) return;
            setToken(null);
            if (widgetIdRef.current) window.turnstile?.reset(widgetIdRef.current);
          },
          'timeout-callback': () => {
            if (active) setFailed(true);
          },
        });

        widgetIdRef.current = id ?? null;
        if (id === undefined) setFailed(true);
      })
      .catch(() => {
        if (active) setFailed(true);
      });

    return () => {
      active = false;
      const id = widgetIdRef.current;
      widgetIdRef.current = null;
      if (id) window.turnstile?.remove(id);
    };
  }, [enabled, action, loadAttempt, setToken, setFailed]);

  const reset = useCallback(() => {
    setToken(null);
    if (turnstileDisabled()) {
      setLoadAttempt((n) => n + 1);
      return;
    }
    const id = widgetIdRef.current;
    if (!id && latest.current.failed) setLoadAttempt((n) => n + 1);
    // Before the widget's own reset, which may report a new failure right away.
    setFailed(false);
    if (id) window.turnstile?.reset(id);
  }, [setToken, setFailed]);

  const takeToken = useCallback(
    async (timeoutMs: number) => {
      if (taken.current || latest.current.failed) reset();
      if (!latest.current.token) {
        await new Promise<void>((resolve) => {
          const wake = () => {
            clearTimeout(timer);
            waiters.current.delete(wake);
            resolve();
          };
          const timer = setTimeout(wake, timeoutMs);
          waiters.current.add(wake);
        });
      }
      const { token: ready } = latest.current;
      taken.current = ready !== null;
      return ready;
    },
    [reset]
  );

  return { token, failed, containerRef, reset, takeToken };
}
