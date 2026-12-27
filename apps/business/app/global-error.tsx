"use client";

import { BRAND_NAME } from "@openbookings/site-config";
import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";
import { DoorMessage, errorReference } from "@/components/door/DoorMessage";
import { DoorArt } from "@/components/door/PeepholeDoor";
import { gloock, libreFranklin } from "./fonts";
import "./globals.css";

/**
 * The root layout itself failed, so nothing else can load: no photo, no
 * logo image, just door 500 on black, as on the guest site. It replaces the
 * layout, so it brings its own document, styles and fonts. The error goes to
 * Sentry. Errors inside the console show the compact RouteError instead.
 */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <html lang="en" className={`dark ${libreFranklin.variable} ${gloock.variable}`}>
      <body>
        <title>Something went wrong · {BRAND_NAME} Business</title>
        <div className="relative flex min-h-dvh flex-col items-center justify-center bg-black px-6 py-20 text-center font-sans text-white">
          <span className="absolute top-5 left-6 text-sm font-semibold">{BRAND_NAME}</span>
          <main className="flex w-full max-w-[360px] flex-col items-center">
            <DoorArt state="away" room="500" />
            <DoorMessage
              title="We'll be right back"
              body="Something went wrong on our side. Try again in a moment."
              action={{ label: "Try again", onClick: () => retry() }}
              reference={errorReference(error)}
            />
          </main>
        </div>
      </body>
    </html>
  );
}
