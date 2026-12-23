"use client";

import { useEffect, useState } from "react";
import posthog from "posthog-js";
import FocusOverlay from "@/components/plug-in/FocusOverlay";
import { SS_AuthForm } from "./SS-AuthForm";
import { AuthFormFields, AuthFormPhaseProvider } from "./AuthFormFields";
import { Kbd } from "@/components/ui/kbd";
import { authErrorFromUrl, clearAuthErrorFromUrl } from "@/lib/auth/auth-errors";

// Google, Apple and opened sign-in links that fail come back as a full-page
// redirect to this page with ?error=<code>. Read during the initial render
// instead of setting state from an effect: null on the server, and the
// overlay is portalled, so it contributes no server HTML and there is nothing
// for hydration to mismatch.
export function CS_AuthForm() {
    const [initialError] = useState(authErrorFromUrl);
    const [openCSAuthForm, setOpenCSAuthForm] = useState(() => initialError !== null);

    // Strip it so a reload does not reopen the overlay. This touches
    // history, not state, so it stays out of the render path.
    useEffect(clearAuthErrorFromUrl, []);

    return (
        <>
            <button
                type="button"
                onClick={() => {
                    setOpenCSAuthForm(true);
                    posthog.capture("auth_form_opened");
                }}
                className="aspect-3/1 min-w-30 max-w-xs w-full bg-black/30 backdrop-blur-2xl rounded-lg sm:rounded-xl border border-white/20 shadow-2xl px-6 py-2 flex items-center justify-center"
                style={{
                    // Ensures button keeps aspect ratio even with dynamic widths
                    height: "auto",
                }}
            >
                <span className="text-base sm:text-lg font-normal whitespace-nowrap text-white">Get Started</span>
            </button>
            <FocusOverlay
                open={openCSAuthForm}
                onClose={() => setOpenCSAuthForm(false)}
                label="Sign in"
            >
                <AuthFormPhaseProvider>
                    <SS_AuthForm
                        cardAction={
                            <div className="hidden sm:flex items-center gap-2">
                                <Kbd className="text-white/70 border-white/30 bg-white/10">Esc</Kbd>
                            </div>
                        }
                    >
                        <AuthFormFields
                            onSignInSuccess={() => setOpenCSAuthForm(false)}
                            initialError={initialError}
                        />
                    </SS_AuthForm>
                </AuthFormPhaseProvider>
            </FocusOverlay>
        </>
    );
}
