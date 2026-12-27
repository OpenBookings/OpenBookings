'use client'

import { useState } from 'react'
import { createPortal } from 'react-dom'
import { CONSENT_SITES } from '@openbookings/analytics/consent-versions'
import { ASKS_CONSENT, useCookieConsent } from '@openbookings/analytics/client'
import { HOST_PRIVACY_PATH } from '@openbookings/authz/host-privacy'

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

  return createPortal(
    <div className="fixed bottom-4 left-4 z-[2147483647] max-w-sm rounded-xl border border-white/10 bg-neutral-900 p-4 shadow-lg">
      <p className="text-sm font-medium text-white">
        <span aria-hidden>🛎️</span> Ding! Quick question before your shift starts.
      </p>
      <p className="mt-1 text-sm text-neutral-300">
        {CONSENT_SITES.host.acceptCovers}{' '}
        <a
          href={`${HOST_PRIVACY_PATH}#cookies`}
          target="_blank"
          rel="noopener noreferrer"
          className="underline underline-offset-2 hover:text-white"
        >
          Learn more
        </a>
      </p>
      <div className="mt-3 flex gap-2">
        <button
          onClick={decline}
          className="flex-1 rounded-lg border border-white/20 px-3 py-1.5 text-sm text-neutral-300 transition-colors hover:border-white/40 hover:text-white"
        >
          {CONSENT_SITES.host.buttons.decline}
        </button>
        <button
          onClick={accept}
          className="flex-1 rounded-lg bg-white px-3 py-1.5 text-sm font-medium text-black transition-colors hover:bg-neutral-200"
        >
          {CONSENT_SITES.host.buttons.accept}
        </button>
      </div>
    </div>,
    document.body,
  )
}
