"use client";

import {
    createContext,
    useContext,
    useEffect,
    useMemo,
    useRef,
    useState,
} from "react";
import posthog from "posthog-js";
import { ArrowRight, KeyRound, Loader2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";
import { suggestEmail } from "@openbookings/mailing/email-typo";
import { TURNSTILE_ACTIONS } from "@openbookings/turnstile/actions";
import { TurnstileSlot, useTurnstileToken } from "@openbookings/turnstile/react";
import { authErrorMessage, PRIVATE_ACCOUNT_CODE } from "@/lib/auth/auth-errors";
import { hasPasskeyHint, rememberPasskey } from "@/lib/passkey-hint";
import { dismissAuthError, showAuthError } from "./AuthToast";
import { LastUsedTag, useLastSignIn } from "./LastUsed";
import { usePasskeySignIn } from "./use-passkey-sign-in";

export type AuthFormCardPhase = "idle" | "sending" | "email_sent";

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
 * Set by SS_AuthForm: the card shows "Business Portal" above the form. It
 * lives inside the form's layer so the states below take its place instead
 * of shrinking the card.
 */
export const AuthCardWelcomeContext = createContext(false);

/** Red ring on the field or button an error toast is about, until it changes. Never a red block. */
const FLAGGED = "border-transparent bg-red-500/10 shadow-[inset_0_0_0_1.5px_rgba(248,113,113,0.8)]";

/** The bot check usually finishes while the email is typed; this is for when it hasn't. */
const BOT_CHECK_WAIT_MS = 5_000;

type View =
    | { kind: "form" }
    | { kind: "sending" }
    | { kind: "sent"; email: string }
    | { kind: "guest"; email: string | null };

export function AuthFormFields({
    initialError,
    offerPasskey = true,
}: {
    /**
     * A sign-in error code to say on arrival (lib/auth/auth-errors.ts): an
     * opened sign-in link that failed, or `private_account` for a guest.
     */
    initialError?: string | null;
    /** Off while the page is clearing a session, so the two don't race. */
    offerPasskey?: boolean;
}) {
    const [email, setEmail] = useState("");
    const [view, setView] = useState<View>(() =>
        initialError === PRIVATE_ACCOUNT_CODE ? { kind: "guest", email: null } : { kind: "form" },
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
    const passkeyButton = useRef<HTMLButtonElement>(null);
    const welcome = useContext(AuthCardWelcomeContext);
    const setCardPhase = useContext(AuthFormPhaseContext)?.setPhase;

    const lastUsed = useLastSignIn();
    const passkey = usePasskeySignIn({
        onSignedIn: () => {
            rememberPasskey();
            posthog.capture("sign_in_passkey");
            // A full reload, so the server page sees the new session and
            // applies its own validated ?redirect= handling.
            window.location.reload();
        },
    });

    // Said once, on arrival.
    useEffect(() => {
        if (initialError && initialError !== PRIVATE_ACCOUNT_CODE) showAuthError(authErrorMessage(initialError));
    }, [initialError]);

    // A browser that has signed in with a passkey here before gets the passkey
    // button focused, so Enter is enough. Never the browser's own passkey
    // window unasked: it covers the card, and Safari refuses it without a click.
    useEffect(() => {
        if (passkey.supported && offerPasskey && view.kind === "form" && hasPasskeyHint()) passkeyButton.current?.focus();
        // On arrival only: `supported` turns true once, right after hydration.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [passkey.supported]);

    useEffect(() => {
        if (!setCardPhase) return;
        if (view.kind === "sending") setCardPhase("sending");
        else if (view.kind === "sent") setCardPhase("email_sent");
        else setCardPhase("idle");
    }, [view.kind, setCardPhase]);

    const backToForm = (clearEmail: boolean) => {
        if (clearEmail) {
            setEmail("");
            setSuggestion(null);
        }
        setView({ kind: "form" });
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

            // The proxy parks the destination it blocked in ?redirect= before
            // bouncing the host here, so carry it into the emailed link —
            // otherwise clicking that link lands them back on this form having
            // lost where they were going. The value is untrusted: the route
            // validates it before it reaches the email.
            const redirectParam = new URLSearchParams(window.location.search).get("redirect");

            const turnstileToken = await takeToken(BOT_CHECK_WAIT_MS);
            const response = await fetch("/api/auth/login-link", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email, turnstileToken, ...(redirectParam ? { callbackURL: redirectParam } : {}) }),
            });
            const data = (await response.json().catch(() => ({}))) as { code?: string; resetTime?: number };

            if (!response.ok) {
                if (data.code === PRIVATE_ACCOUNT_CODE) {
                    setView({ kind: "guest", email });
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
        // "cancelled": the host closed the browser's window themselves. Not an error.
    };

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
                    {welcome ? (
                        <h2 className="text-2xl sm:text-3xl font-bold text-white">Business Portal</h2>
                    ) : null}
                    <form className="w-full" onSubmit={handleSubmit} onFocus={() => setTouched(true)}>
                        <div className="relative flex gap-2 w-full">
                            {/* On the field's corner, clear of the arrow button (2.5rem + the gap). */}
                            {lastUsed === "magic-link" ? <LastUsedTag className="right-13.5" /> : null}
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
                                className={cn("flex-1 h-10", flagged === "email" && FLAGGED)}
                            />
                            <Button
                                type="submit"
                                size="icon"
                                className="h-10 w-10 shrink-0 bg-white/95 hover:bg-white text-gray-900 shadow-md hover:shadow-lg transition-all hover:scale-[1.04] active:scale-[0.97]"
                                aria-label={lastUsed === "magic-link" ? "Send sign-in link, last used" : "Send sign-in link"}
                            >
                                <ArrowRight className="w-4 h-4" />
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

                    {passkey.supported && offerPasskey ? (
                        <>
                            <div className="flex items-center w-full gap-2 justify-center">
                                <Separator className="flex-1 mx-0 bg-white/40" />
                                <span className="text-white/80 text-sm font-medium">or</span>
                                <Separator className="flex-1 mx-0 bg-white/40" />
                            </div>
                            <Button
                                ref={passkeyButton}
                                type="button"
                                variant="outline"
                                className={cn("relative w-full flex items-center justify-center gap-3 h-11", flagged === "passkey" && FLAGGED)}
                                onClick={handlePasskeyClick}
                            >
                                <KeyRound className="w-5 h-5 shrink-0" aria-hidden="true" />
                                <span>Sign in with a passkey</span>
                                {lastUsed === "passkey" ? <LastUsedTag /> : null}
                            </Button>
                        </>
                    ) : null}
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
                    <Button type="button" variant="outline" className="mt-1 h-10 w-full" onClick={() => onBack(false)}>
                        Use another email
                    </Button>
                </>
            );
        case "guest":
            return (
                <>
                    <h3 className="text-2xl font-semibold text-white">That&apos;s a guest account</h3>
                    <p className="text-white/85 max-w-xs break-words">
                        {state.email ? `${state.email} is` : "This email is"} for booking stays. The business portal needs your hotel email.
                    </p>
                    <Button type="button" variant="outline" className="mt-1 h-10 w-full" onClick={() => onBack(true)}>
                        Use another email
                    </Button>
                </>
            );
        case "passkey":
            return (
                <>
                    <span className="grid size-12 place-items-center rounded-full bg-white/10 motion-safe:animate-pulse" aria-hidden>
                        <KeyRound className="size-6 text-white" />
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
