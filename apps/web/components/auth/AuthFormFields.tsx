"use client";

import { BRAND_NAME, publicEnv } from "@openbookings/site-config";
import {
    createContext,
    useContext,
    useEffect,
    useMemo,
    useRef,
    useState,
} from "react";
import posthog from "posthog-js";
import { KeyRound, Loader2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { authClient } from "@/lib/auth-client";
import { cn } from "@/lib/utils";
import { suggestEmail } from "@openbookings/mailing/email-typo";
import { TURNSTILE_ACTIONS } from "@openbookings/turnstile/actions";
import { TurnstileSlot, useTurnstileToken } from "@openbookings/turnstile/react";
import {
    authErrorFromUrl,
    authErrorMessage,
    BUSINESS_ACCOUNT_CODE,
    clearAuthErrorFromUrl,
    socialFailedMessage,
    type SocialProvider,
} from "@/lib/auth/auth-errors";
import { dismissAuthError, showAuthError } from "./AuthToast";
import { LastUsedTag, useLastSignIn } from "./LastUsed";
import { usePasskeySignIn } from "./use-passkey-sign-in";

export type AuthFormCardPhase = "idle" | "sending" | "email_sent" | "social";

type AuthFormPhaseContextValue = {
    phase: AuthFormCardPhase;
    setPhase: (phase: AuthFormCardPhase) => void;
};

const AuthFormPhaseContext = createContext<AuthFormPhaseContextValue | null>(
    null,
);

export function AuthFormPhaseProvider({
    children,
}: {
    children: React.ReactNode;
}) {
    const [phase, setPhase] = useState<AuthFormCardPhase>("idle");
    const value = useMemo(() => ({ phase, setPhase }), [phase]);
    return (
        <AuthFormPhaseContext.Provider value={value}>
            {children}
        </AuthFormPhaseContext.Provider>
    );
}

/**
 * Set by SS_AuthForm: the card shows "Welcome / Sign in to OpenBookings" above
 * the form. It lives inside the form's layer so the states below take its
 * place instead of shrinking the card.
 */
export const AuthCardWelcomeContext = createContext(false);

function AuthFormWelcomeTitle() {
    return (
        <div className="flex flex-col items-center text-center">
            <h2 className="text-2xl sm:text-3xl font-bold text-white mb-2">Welcome</h2>
            <p className="text-white/90 font-medium">Sign in to {BRAND_NAME}</p>
        </div>
    );
}

const BUSINESS_URL = publicEnv("NEXT_PUBLIC_BUSINESS_URL", process.env.NEXT_PUBLIC_BUSINESS_URL) ?? "https://business.openbookings.co";
const PROVIDER_NAMES: Record<SocialProvider, string> = { google: "Google", apple: "Apple" };

/** Red ring on the field or button an error toast is about, until it changes. Never a red block. */
const FLAGGED = "border-transparent bg-red-500/10 shadow-[inset_0_0_0_1.5px_rgba(248,113,113,0.8)]";

/** The bot check usually finishes while the email is typed; this is for when it hasn't. */
const BOT_CHECK_WAIT_MS = 5_000;

type View =
    | { kind: "form" }
    | { kind: "sending" }
    | { kind: "sent"; email: string }
    | { kind: "redirecting"; provider: SocialProvider }
    | { kind: "hotel"; email: string | null };

export function AuthFormFields({
    onSignInSuccess,
    initialError,
    callbackURL = "/",
}: {
    onSignInSuccess?: () => void;
    /**
     * A sign-in error code to say on arrival (lib/auth/auth-errors.ts).
     * Google, Apple and opened sign-in links fail with a full-page redirect,
     * so the error cannot be raised in a catch here: it arrives as `?error=`
     * on `errorCallbackURL` and the mounting surface feeds it back in.
     */
    initialError?: string | null;
    /**
     * Where to land once sign-in completes.
     *
     * Both routes out of this form leave the page — the magic link opens from
     * the guest's inbox and the social buttons redirect to the provider — so
     * the caller cannot resume by staying mounted. A surface that needs the
     * guest back where they started, like checkout, passes its own path here.
     *
     * Must be a site-relative path. The server re-validates it before putting
     * it in an email, because a magic-link callback is an open redirect the
     * moment it is allowed to point off-site.
     *
     * Doubles as the OAuth `errorCallbackURL`, so a failed social sign-in
     * returns the guest to the surface they started on rather than dropping
     * them on the home page mid-flow.
     */
    callbackURL?: string;
}) {
    // Given by the surface, or else left in the address by a redirect to a
    // page that shows the form inline (checkout, bookings, account).
    const [arrivalError] = useState(() => initialError ?? authErrorFromUrl());
    const [email, setEmail] = useState("");
    const [view, setView] = useState<View>(() =>
        arrivalError === BUSINESS_ACCOUNT_CODE ? { kind: "hotel", email: null } : { kind: "form" },
    );
    const [flagged, setFlagged] = useState<"email" | "passkey" | null>(null);
    // What they probably meant, asked once: sending again sends the address as typed.
    const [suggestion, setSuggestion] = useState<string | null>(null);
    const emailInput = useRef<HTMLInputElement>(null);
    // From the first touch of the form, so pages that only show it don't load Cloudflare's script.
    const [touched, setTouched] = useState(false);
    const { containerRef: turnstileRef, takeToken } = useTurnstileToken({
        enabled: touched,
        action: TURNSTILE_ACTIONS.login,
    });
    const welcome = useContext(AuthCardWelcomeContext);

    const lastUsed = useLastSignIn();
    const passkey = usePasskeySignIn({
        onSignedIn: () => {
            onSignInSuccess?.();
            // A full load, so every server component sees the new session.
            window.location.assign(callbackURL);
        },
    });

    // Said once, when the card opens after a failed redirect.
    useEffect(() => {
        clearAuthErrorFromUrl();
        if (arrivalError && arrivalError !== BUSINESS_ACCOUNT_CODE) showAuthError(authErrorMessage(arrivalError));
    }, [arrivalError]);

    const setCardPhase = useContext(AuthFormPhaseContext)?.setPhase;
    useEffect(() => {
        if (!setCardPhase) return;
        if (view.kind === "sending") setCardPhase("sending");
        else if (view.kind === "sent") setCardPhase("email_sent");
        else if (view.kind === "redirecting") setCardPhase("social");
        else setCardPhase("idle");
    }, [view.kind, setCardPhase]);

    const backToForm = (clearEmail: boolean) => {
        if (clearEmail) {
            setEmail("");
            setSuggestion(null);
        }
        setView({ kind: "form" });
        // After the state's buttons leave, keep focus in the card.
        requestAnimationFrame(() => emailInput.current?.focus());
    };

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        const meant = suggestion ? null : suggestEmail(email);
        if (meant) {
            dismissAuthError();
            setSuggestion(meant);
            return;
        }
        void sendLink(email);
    };

    const sendLink = async (email: string) => {
        dismissAuthError();
        setFlagged(null);
        setTouched(true);
        setView({ kind: "sending" });

        try {
            posthog.capture("magic_link_requested");

            const turnstileToken = await takeToken(BOT_CHECK_WAIT_MS);
            const response = await fetch("/api/auth/login-link", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email, callbackURL, turnstileToken }),
            });
            const data = (await response.json().catch(() => ({}))) as { code?: string; resetTime?: number };

            if (!response.ok) {
                if (data.code === BUSINESS_ACCOUNT_CODE) {
                    setView({ kind: "hotel", email });
                    return;
                }
                showAuthError(authErrorMessage(data.code ?? "send_failed", { resetTime: data.resetTime }));
                if (data.code === "invalid_email" || data.code === "undeliverable_email" || data.code === "blocked_email" || data.code === "rate_limited") setFlagged("email");
                setView({ kind: "form" });
                return;
            }

            setView({ kind: "sent", email });
            setEmail("");
            setSuggestion(null);
        } catch {
            showAuthError(authErrorMessage("send_failed"));
            setView({ kind: "form" });
        }
    };

    const handleSocial = async (provider: SocialProvider) => {
        dismissAuthError();
        setFlagged(null);
        posthog.capture(provider === "google" ? "sign_in_google_clicked" : "sign_in_apple_clicked");
        setView({ kind: "redirecting", provider });
        const fail = (code: string) => {
            posthog.capture("sign_in_failed", { provider, error_code: code });
            showAuthError(socialFailedMessage(provider));
            setView({ kind: "form" });
        };
        try {
            const result = await authClient.signIn.social({
                provider,
                callbackURL,
                errorCallbackURL: callbackURL,
            });
            // On success the browser is already on its way to the provider.
            if (result?.error) fail(result.error.code ?? String(result.error.status));
        } catch (err: unknown) {
            fail(err instanceof Error ? err.message : String(err));
        }
    };

    const handlePasskeyClick = async () => {
        dismissAuthError();
        setFlagged(null);
        posthog.capture("sign_in_passkey_clicked");
        const result = await passkey.signIn();
        if (result === "unsupported") {
            showAuthError(authErrorMessage("passkey_unsupported"));
        } else if (result === "failed") {
            posthog.capture("sign_in_failed", { provider: "passkey" });
            showAuthError(authErrorMessage("passkey_failed"));
            setFlagged("passkey");
        }
        // "cancelled": the guest closed the browser's window themselves. Not an error.
    };

    // A passkey in progress outranks the form, whichever way it started.
    const state: View | { kind: "passkey" } | { kind: "signing-in" } =
        passkey.phase === "prompt"
            ? { kind: "passkey" }
            : passkey.phase === "signing-in"
              ? { kind: "signing-in" }
              : view;
    const showForm = state.kind === "form";

    return (
        <div className="w-full">
            {/* The form and every state share one grid cell: the card keeps the
                form's size whichever is showing, so nothing jumps. */}
            <div className="grid w-full [&>*]:col-start-1 [&>*]:row-start-1">
                <div
                    className={cn("flex w-full flex-col items-center gap-4", !showForm && "invisible")}
                    inert={!showForm}
                >
                    {welcome ? <AuthFormWelcomeTitle /> : null}
                    <form className="w-full" onSubmit={handleSubmit} onFocus={() => setTouched(true)}>
                        <div className="flex flex-col gap-3 w-full items-center">
                            <Input
                                ref={emailInput}
                                id="email"
                                type="email"
                                placeholder="you@domain.com"
                                required
                                // Not "username webauthn": those open passkey and password
                                // lists over the buttons below (see use-passkey-sign-in).
                                autoComplete="email"
                                aria-invalid={flagged === "email" || undefined}
                                value={email}
                                onChange={(e) => {
                                    setEmail(e.target.value);
                                    setSuggestion(null);
                                    if (flagged === "email") setFlagged(null);
                                }}
                                className={cn(flagged === "email" && FLAGGED)}
                            />
                            <Button
                                type="submit"
                                className="relative w-full px-4 py-3 sm:px-6 sm:py-4 text-gray-900 transition-all shadow-lg hover:shadow-xl hover:scale-[1.02] active:scale-[0.98] text-sm sm:text-base bg-white/95 hover:bg-white"
                            >
                                Send Magic Link
                                {lastUsed === "magic-link" ? <LastUsedTag /> : null}
                            </Button>
                        </div>
                        <div role="status">
                            {suggestion ? (
                                <p className="mt-3 text-center text-sm break-words text-white/85">
                                    Did you mean{" "}
                                    <button
                                        type="button"
                                        className="font-semibold text-white underline underline-offset-4"
                                        onClick={() => {
                                            setEmail(suggestion);
                                            setSuggestion(null);
                                            void sendLink(suggestion);
                                        }}
                                    >
                                        {suggestion}
                                    </button>
                                    ?
                                </p>
                            ) : null}
                        </div>
                    </form>

                    <div className="flex items-center w-full gap-2 justify-center">
                        <Separator className="flex-1 mx-0 bg-white/40" />
                        <span className="text-white/80 text-sm font-medium">or</span>
                        <Separator className="flex-1 mx-0 bg-white/40" />
                    </div>
                    <div className="flex flex-row w-full gap-3">
                        <Button
                            type="button"
                            variant="outline"
                            className="relative flex-1 flex items-center justify-center p-2 h-12 min-w-13"
                            aria-label={lastUsed === "apple" ? "Sign in with Apple, last used" : "Sign in with Apple"}
                            onClick={() => handleSocial("apple")}
                        >
                            <img
                                src="/apple_logo.svg"
                                alt=""
                                className="w-6 h-6"
                                style={{ filter: "invert(1) grayscale(1) brightness(2)" }}
                                draggable="false"
                            />
                            {lastUsed === "apple" ? <LastUsedTag /> : null}
                        </Button>
                        <Button
                            type="button"
                            variant="outline"
                            className="relative flex-1 flex items-center justify-center p-2 h-12 min-w-13"
                            aria-label={lastUsed === "google" ? "Sign in with Google, last used" : "Sign in with Google"}
                            onClick={() => handleSocial("google")}
                        >
                            <img src="/google_logo.svg" alt="" className="w-6 h-6" draggable="false" />
                            {lastUsed === "google" ? <LastUsedTag /> : null}
                        </Button>
                        <Button
                            type="button"
                            variant="outline"
                            className={cn("relative flex-1 flex items-center justify-center p-2 h-12 min-w-13", flagged === "passkey" && FLAGGED)}
                            aria-label={lastUsed === "passkey" ? "Sign in with a passkey, last used" : "Sign in with a passkey"}
                            title="Sign in with a passkey"
                            onClick={handlePasskeyClick}
                        >
                            <KeyRound className="size-5" aria-hidden />
                            {lastUsed === "passkey" ? <LastUsedTag /> : null}
                        </Button>
                    </div>
                </div>

                {!showForm ? (
                    <div
                        className="flex w-full flex-col items-center justify-center gap-3 text-center"
                        role="status"
                        aria-live="polite"
                    >
                        <CardState state={state} onBack={backToForm} />
                    </div>
                ) : null}
            </div>
            {/* Outside the form, which is hidden while sending: a challenge must stay clickable. */}
            <TurnstileSlot containerRef={turnstileRef} />
        </div>
    );
}

function CardState({
    state,
    onBack,
}: {
    state: Exclude<View, { kind: "form" }> | { kind: "passkey" } | { kind: "signing-in" };
    onBack: (clearEmail: boolean) => void;
}) {
    switch (state.kind) {
        case "sending":
            return (
                <>
                    <Loader2 className="size-8 animate-spin text-white/90" aria-hidden="true" />
                    <p className="text-white/85 max-w-xs">Sending your sign-in link…</p>
                </>
            );
        case "sent":
            return (
                <>
                    <h3 className="text-2xl font-semibold text-white">Check your inbox</h3>
                    <p className="text-white/85 max-w-xs break-words">We sent a sign-in link to {state.email}.</p>
                    <Button type="button" variant="outline" className="mt-2 h-11 w-full" onClick={() => onBack(false)}>
                        Use another email
                    </Button>
                </>
            );
        case "redirecting":
            return (
                <>
                    <Loader2 className="size-8 animate-spin text-white/90" aria-hidden="true" />
                    <h3 className="text-2xl font-semibold text-white">Taking you to {PROVIDER_NAMES[state.provider]}</h3>
                    <p className="text-white/85 max-w-xs">Finish signing in there.</p>
                </>
            );
        case "hotel":
            return (
                <>
                    <h3 className="text-2xl font-semibold text-white">That&apos;s a hotel account</h3>
                    <p className="text-white/85 max-w-xs break-words">
                        {state.email ?? "This email"} signs in on the business portal.
                    </p>
                    <Button asChild className="mt-2 h-11 w-full bg-white/95 text-gray-900 hover:bg-white">
                        <a href={`${BUSINESS_URL}/login`}>Go to the business portal</a>
                    </Button>
                    <Button type="button" variant="outline" className="h-11 w-full" onClick={() => onBack(true)}>
                        Use another email
                    </Button>
                </>
            );
        case "passkey":
            return (
                <>
                    <span className="grid size-14 place-items-center rounded-full bg-white/10 motion-safe:animate-pulse" aria-hidden>
                        <KeyRound className="size-7 text-white" />
                    </span>
                    <h3 className="text-2xl font-semibold text-white">Use your passkey</h3>
                    <p className="text-white/85 max-w-xs">Follow your browser&apos;s window to sign in.</p>
                </>
            );
        case "signing-in":
            return (
                <>
                    <Loader2 className="size-8 animate-spin text-white/90" aria-hidden="true" />
                    <p className="text-white/85 max-w-xs">Signing you in…</p>
                </>
            );
    }
}
