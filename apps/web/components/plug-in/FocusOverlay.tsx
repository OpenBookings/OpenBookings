// components/FocusOverlay.tsx
'use client'

import { ReactNode, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'

export default function FocusOverlay({
  open,
  onClose,
  children,
  contentClassName = 'max-w-3xl px-6 sm:px-8',
}: {
  open: boolean
  onClose: () => void
  children: ReactNode
  /** Width and padding of the content wrapper; wider panels pass their own. */
  contentClassName?: string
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
    <div
      className="fixed inset-0 z-100 flex items-center justify-center"
      onPointerDown={(e) => {
        pressStartedOnBackdrop.current = isDismissTarget(e.target)
      }}
      onClick={(e) => {
        if (pressStartedOnBackdrop.current && isDismissTarget(e.target)) onClose()
        pressStartedOnBackdrop.current = false
      }}
    >
      {/* backdrop */}
      <div data-overlay-dismiss className="absolute inset-0 bg-black/30 backdrop-blur-md" />

      {/* focused content - full-width wrapper so SearchBar/GuestSelector get room to breathe */}
      <div data-overlay-dismiss className={`relative z-10 w-full ${contentClassName}`}>
        <div data-overlay-dismiss className="w-full min-w-0">
          {children}
        </div>
      </div>
    </div>,
    document.body
  )
}
