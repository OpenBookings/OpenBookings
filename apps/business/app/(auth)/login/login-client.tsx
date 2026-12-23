"use client";

import { useEffect } from "react";
import Image from "next/image";
import type { Backdrop } from "@openbookings/images";
import { authClient } from "@/lib/auth-client";

import { SS_AuthForm } from "@/components/auth/SS-AuthForm";
import { AuthFormFields, AuthFormPhaseProvider } from "@/components/auth/AuthFormFields";
import { AuthToaster } from "@/components/auth/AuthToast";
import { clearAuthErrorFromUrl } from "@/lib/auth/auth-errors";

export function LoginClient({
  backdrop,
  initialError,
  signOutOnMount,
}: {
  backdrop: Backdrop | null;
  initialError?: string | null;
  signOutOnMount?: boolean;
}) {
  // The server page renders us with an error for non-business sessions;
  // clear that session so the user can retry with a business account.
  useEffect(() => {
    if (signOutOnMount) authClient.signOut();
  }, [signOutOnMount]);

  // Strip ?error=... from the address bar (keeping ?redirect=); the code
  // itself came in as a prop.
  useEffect(clearAuthErrorFromUrl, []);

  return (
    <main className="fixed inset-0 min-h-screen bg-background">
      <div
        className="absolute inset-0 bg-black z-0"
        style={backdrop?.preview ? { background: `center / cover url("${backdrop.preview}")` } : undefined}
      >
        {backdrop && (
          <Image
            src={backdrop.url}
            alt=""
            fill
            sizes="100vw"
            preload
            className="object-cover object-center"
          />
        )}
        <div
          className="absolute inset-0"
          style={{
            background:
              "linear-gradient(to right, rgba(0,0,0,0.5) 0%, rgba(0,0,0,0.15) 35%, rgba(0,0,0,0) 100%)",
          }}
        />
      </div>

      <div className="relative z-10 flex items-center justify-center min-h-screen w-full backdrop-blur-xl">
        <AuthFormPhaseProvider>
          <SS_AuthForm>
            <AuthFormFields initialError={initialError} offerPasskey={!signOutOnMount} />
          </SS_AuthForm>
        </AuthFormPhaseProvider>
      </div>
      <AuthToaster />
    </main>
  );
}
