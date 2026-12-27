'use client';

import { useEffect, useState } from 'react';

/**
 * Holds the Turnstile widget, and takes up room only when it draws something.
 *
 * Under `interaction-only` most visitors never see a challenge, but Cloudflare
 * still injects its machinery into the container — so the element is present
 * and zero-height rather than absent, and neither `:empty` nor `:has()` can
 * tell the two apart. Margin applied unconditionally would therefore leave a
 * band of dead space in the card for the majority who pass silently.
 *
 * Measuring is what actually distinguishes them: the observer reports a real
 * height only when there is a challenge on screen, and the spacing follows it.
 *
 * The container itself is always rendered: the ref has to resolve to a live
 * node from the first paint, and `reset` needs that node to stay.
 *
 * Inline styles, because the apps' Tailwind doesn't scan this package.
 */
export function TurnstileSlot({ containerRef }: { containerRef: React.RefObject<HTMLDivElement | null> }) {
  const [occupied, setOccupied] = useState(false);

  useEffect(() => {
    const node = containerRef.current;
    if (!node) return;

    const observer = new ResizeObserver(([entry]) => {
      setOccupied((entry?.contentRect.height ?? 0) > 0);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [containerRef]);

  return (
    <div style={{ display: 'flex', justifyContent: 'center', marginTop: occupied ? '1.5rem' : 0 }}>
      <div ref={containerRef} />
    </div>
  );
}
