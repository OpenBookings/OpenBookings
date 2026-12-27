'use client'

import { useState } from 'react'
import { createPortal } from 'react-dom'
import Link from 'next/link'
import { CONSENT_SITES } from '@openbookings/analytics/consent-versions'
import { ASKS_CONSENT, useCookieConsent } from '@openbookings/analytics/client'

// Browser-only, so it is false on the server. That doubles as the hydration
// gate the old `mounted` flag provided: the banner is portalled to document.body
// and contributes no server HTML, so there is nothing to mismatch.
const detectEU = () => {
  if (typeof window === 'undefined') return false
  return Intl.DateTimeFormat().resolvedOptions().timeZone.startsWith('Europe/')
}

export function CookieBanner() {
  const { consent, loaded, reviewing, accept, decline } = useCookieConsent()
  // Read once during the initial render rather than set from an effect.
  const [isEU] = useState(detectEU)

  // A visitor who reopened the banner to change their mind sees it wherever
  // they are; the EU check only decides who is asked unprompted.
  if (!loaded) return null
  if (!reviewing && (!ASKS_CONSENT || !isEU || consent !== null)) return null

  // Glass like the search bar, so the banner belongs to the page it sits on.
  // The width gives it roughly a business card's shape; its content sets the
  // height. Corners nest: the card's radius (16px) is the buttons' (4px) plus
  // the side padding (12px); top and bottom get a little more room (16px).
  // Buttons have no outline; Come along is the lighter one.
  const button =
    'h-10 flex-1 rounded-[4px] px-3 text-[13px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:h-8'

  return createPortal(
    <div
      role="dialog"
      aria-labelledby="cookie-banner-title"
      aria-describedby="cookie-banner-text"
      className="pointer-events-auto fixed inset-x-4 bottom-4 z-2147483647 rounded-[16px] border border-white/15 bg-neutral-950/70 px-[12px] py-[16px] text-white shadow-2xl backdrop-blur-xl motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-safe:duration-300 sm:right-auto sm:w-76"
    >
      <h2 id="cookie-banner-title" className="text-base leading-none font-semibold">
        <span aria-hidden>🎒</span> Mind if we tag along?
      </h2>
      <p id="cookie-banner-text" className="mt-2.5 text-[13px] leading-normal text-white/80">
        {CONSENT_SITES.guest.acceptCovers}{' '}
        <Link
          href="/legal/en/privacy"
          className="rounded-sm underline decoration-white/40 underline-offset-2 transition-colors hover:decoration-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
        >
          Learn more
        </Link>
      </p>
      <div className="mt-3 flex gap-2">
        <button type="button" onClick={decline} className={`${button} bg-white/10 text-white/85 hover:bg-white/15 hover:text-white`}>
          {CONSENT_SITES.guest.buttons.decline}
        </button>
        <button type="button" onClick={accept} className={`${button} bg-white/85 text-neutral-950 hover:bg-white/95`}>
          {CONSENT_SITES.guest.buttons.accept}
        </button>
      </div>
    </div>,
    document.body,
  )
}
