"use client";

import { useId, useState, type CSSProperties } from "react";

/** Colours by place on the bar, left to right: the light takes the one it passes. */
const STOPS = ["coral", "amber", "lemon", "mint", "sky", "lilac"];
/** Percent of the border each layer covers. They share a head, so together they fade out into a tail. */
const TAIL = [25, 22, 19, 16.5, 14, 11.5, 9, 7, 5, 3];

/**
 * One light following the border of its (positioned) parent while `active`:
 * up the left side, along the top, down the right, back along the bottom.
 * `.search-light` in globals.css moves it. It always starts at the left, and
 * fades out where it is when the work is done. Decorative: pair it with text.
 */
export function SearchLight({ active }: { active: boolean }) {
  const gradientId = useId();
  // Stays mounted through the fade-out, then goes, so the next one starts over.
  const [mounted, setMounted] = useState(active);
  if (active && !mounted) setMounted(true);
  if (!mounted) return null;

  return (
    <svg
      aria-hidden
      className="search-light"
      data-active={active}
      onTransitionEnd={() => {
        if (!active) setMounted(false);
      }}
    >
      <defs>
        <linearGradient id={gradientId} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="100%" y2="0">
          {STOPS.map((name, i) => (
            <stop
              key={name}
              offset={i / (STOPS.length - 1)}
              style={{ stopColor: `color-mix(in oklch, var(--spectrum-${name}) 75%, white)` }}
            />
          ))}
        </linearGradient>
      </defs>
      {TAIL.map((length) => (
        <rect
          key={length}
          width="100%"
          height="100%"
          rx="15.5"
          pathLength={100}
          stroke={`url(#${gradientId})`}
          style={{ "--length": length } as CSSProperties}
        />
      ))}
    </svg>
  );
}
