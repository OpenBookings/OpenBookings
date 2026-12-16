// components/FocusOverlay.tsx
'use client'

import { ReactNode, useEffect, useLayoutEffect, useRef } from 'react'
import { Dialog as DialogPrimitive } from 'radix-ui'

/**
 * A panel over the blurred page: a modal dialog (Radix) for screen readers and
 * keyboards — focus stays inside while it is open and goes back to the button
 * that opened it — with our own backdrop, scroll lock and outside-click rules.
 */
export default function FocusOverlay({
  open,
  onClose,
  children,
  label,
  contentClassName = 'max-w-3xl px-6 sm:px-8',
  doneButton = false,
}: {
  open: boolean
  onClose: () => void
  children: ReactNode
  /**
   * The dialog's accessible name, read out when it opens ("Choose dates").
   * Not shown: the panel carries its own visible heading.
   */
  label?: string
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
  // What had focus when the overlay opened (the button that opened it), to
  // hand focus back on close. Radix only does that for its own Dialog.Trigger.
  // A layout effect, so it runs before Radix moves focus into the dialog.
  const returnFocusTo = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    if (open) returnFocusTo.current = document.activeElement as HTMLElement | null
  }, [open])

  // lock scroll
  useEffect(() => {
    if (open) document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = ''
    }
  }, [open])

  // The content wrappers are wider than most panels (a sign-in card is
  // max-w-sm inside max-w-3xl), so the empty space beside a panel belongs to
  // the wrapper, not the backdrop. Every element marked data-overlay-dismiss
  // counts as backdrop. A click only closes when it both starts and ends there,
  // so selecting text in a field and releasing beside the card keeps it open.
  const isDismissTarget = (target: EventTarget) =>
    target instanceof HTMLElement && target.hasAttribute('data-overlay-dismiss')

  return (
    <DialogPrimitive.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogPrimitive.Portal>
        {/* The dialog is the whole layer, so Radix sees no "outside": closing on
            a click is left to the data-overlay-dismiss rule below, and clicks on
            things portalled elsewhere (a toast) don't close it. The layer
            scrolls, so a panel taller than the screen (a calendar on a short
            phone, in landscape, or above the keyboard) can still be reached
            while the page under it is locked. */}
        <DialogPrimitive.Content
          aria-describedby={undefined}
          aria-modal="true"
          className="fixed inset-0 z-100 overflow-y-auto overscroll-contain outline-none"
          // Focus the dialog itself rather than its first field: a picker that
          // wants its input focused does so itself, and nothing lights up on open.
          onOpenAutoFocus={(e) => {
            e.preventDefault()
            const layer = e.currentTarget as HTMLElement | null
            if (layer && !layer.contains(document.activeElement)) layer.focus({ preventScroll: true })
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault()
            const el = returnFocusTo.current
            returnFocusTo.current = null
            if (el?.isConnected && el !== document.body) el.focus({ preventScroll: true })
          }}
          onPointerDownOutside={(e) => e.preventDefault()}
          onInteractOutside={(e) => e.preventDefault()}
          onPointerDown={(e) => {
            pressStartedOnBackdrop.current = isDismissTarget(e.target)
          }}
          onClick={(e) => {
            if (pressStartedOnBackdrop.current && isDismissTarget(e.target)) onClose()
            pressStartedOnBackdrop.current = false
          }}
        >
          {label ? <DialogPrimitive.Title className="sr-only">{label}</DialogPrimitive.Title> : null}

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
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
