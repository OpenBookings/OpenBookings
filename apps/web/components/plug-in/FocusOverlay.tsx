// components/FocusOverlay.tsx
'use client'

import { ReactNode, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'

export default function FocusOverlay({
  open,
  onClose,
  children,
  contentClassName = 'max-w-3xl px-6 sm:px-8',
  doneButton = false,
}: {
  open: boolean
  onClose: () => void
  children: ReactNode
  /** Width and padding of the content wrapper; wider panels pass their own. */
  contentClassName?: string
  /**
   * A "Done" button under the panel on phones, for pickers you finish rather
   * than submit. On a touchscreen "tap outside to close" is not obvious, and
   * there is no Escape key.
   */
  doneButton?: boolean
}) {
  const pressStartedOnBackdrop = useRef(false)

  // lock scroll
  useEffect(() => {
    if (open) document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = ''
    }
  }, [open])

  // close on ESC key
  useEffect(() => {
    if (!open) return

    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose()
      }
    }

    document.addEventListener('keydown', handleEscape)
    return () => {
      document.removeEventListener('keydown', handleEscape)
    }
  }, [open, onClose])

  if (!open) return null

  // The content wrappers are wider than most panels (a sign-in card is
  // max-w-sm inside max-w-3xl), so the empty space beside a panel belongs to
  // the wrapper, not the backdrop. Every element marked data-overlay-dismiss
  // counts as backdrop. A click only closes when it both starts and ends there,
  // so selecting text in a field and releasing beside the card keeps it open.
  const isDismissTarget = (target: EventTarget) =>
    target instanceof HTMLElement && target.hasAttribute('data-overlay-dismiss')

  return createPortal(
    // The layer scrolls, so a panel taller than the screen (a calendar on a
    // short phone, in landscape, or above the keyboard) can still be reached
    // while the page under it is locked.
    <div
      className="fixed inset-0 z-100 overflow-y-auto overscroll-contain"
      onPointerDown={(e) => {
        pressStartedOnBackdrop.current = isDismissTarget(e.target)
      }}
      onClick={(e) => {
        if (pressStartedOnBackdrop.current && isDismissTarget(e.target)) onClose()
        pressStartedOnBackdrop.current = false
      }}
    >
      {/* backdrop: fixed, so it stays put while the layer scrolls */}
      <div data-overlay-dismiss className="fixed inset-0 bg-black/30 backdrop-blur-md" />

      {/* Centred while it fits, from the top once it doesn't. */}
      <div data-overlay-dismiss className="relative flex min-h-full items-center justify-center py-6">
        {/* focused content - full-width wrapper so SearchBar/GuestSelector get room to breathe */}
        <div data-overlay-dismiss className={`relative z-10 w-full ${contentClassName}`}>
          <div data-overlay-dismiss className="w-full min-w-0">
            {children}
          </div>
          {doneButton && (
            <button
              type="button"
              onClick={onClose}
              className="sm:hidden mt-4 h-12 w-full rounded-xl bg-white/95 text-sm font-semibold text-gray-900 shadow-lg active:scale-[0.98] transition-transform"
            >
              Done
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  )
}
