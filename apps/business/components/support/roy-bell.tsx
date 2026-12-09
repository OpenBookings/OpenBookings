import * as React from "react";
import type { RoyMood } from "@/lib/support/activity";
import { cn } from "@/lib/utils";

/**
 * Roy, the support assistant: a felt front-desk bell made from half of the
 * striped OpenBookings globe. Motion reports what he is doing (globals.css,
 * "Roy"): eyes scan while he looks, the button bobs while he writes, one ding
 * when an answer lands. "away" is Roy stepping aside for the support team.
 *
 * Decorative: the name pill and its status line carry the meaning, so the
 * drawing is hidden from screen readers. Shown at one size only; it is never
 * shrunk into an icon.
 */

/** The globe's stripes, top to bottom: brand-mark colours, not UI tokens. */
const BANDS = ["#ed705c", "#f1ba5d", "#efe361", "#a3d45e", "#64b2c4", "#5799de", "#8e5696"] as const;
const DOME = "M46 150C46 98 72 74 100 74C128 74 154 98 154 150Z";

export function RoyBell({
  mood,
  size = 96,
  className,
}: {
  mood: RoyMood | "away";
  size?: number;
  className?: string;
}) {
  const id = React.useId().replace(/:/g, "");
  const felt = `roy-felt-${id}`;
  const shade = `roy-shade-${id}`;
  const clip = `roy-dome-${id}`;

  return (
    <svg
      viewBox="0 0 200 200"
      width={size}
      height={size}
      className={cn("roy-bell overflow-visible", className)}
      data-mood={mood}
      aria-hidden
      focusable="false"
    >
      <defs>
        <radialGradient id={shade} cx=".36" cy=".28" r=".85">
          <stop offset="0" stopColor="#fff" stopOpacity=".38" />
          <stop offset=".42" stopColor="#fff" stopOpacity="0" />
          <stop offset=".78" stopColor="#000" stopOpacity=".18" />
          <stop offset="1" stopColor="#000" stopOpacity=".42" />
        </radialGradient>
        {/* Felt: a slightly fuzzy edge plus faint fibre specks. */}
        <filter id={felt} x="-8%" y="-8%" width="116%" height="116%">
          <feTurbulence type="fractalNoise" baseFrequency=".8" numOctaves={2} seed={7} result="noise" />
          <feDisplacementMap in="SourceGraphic" in2="noise" scale={3} xChannelSelector="R" yChannelSelector="G" result="fuzz" />
          <feColorMatrix in="noise" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 .22 -.04" result="specks" />
          <feComposite in="specks" in2="fuzz" operator="in" result="tex" />
          <feMerge>
            <feMergeNode in="fuzz" />
            <feMergeNode in="tex" />
          </feMerge>
        </filter>
        <clipPath id={clip}>
          <path d={DOME} />
        </clipPath>
      </defs>

      <g className="roy-ding" fill="none" stroke="#f1ba5d" strokeWidth={4} strokeLinecap="round">
        <path d="M72 44q-8-10-4-24" />
        <path d="M128 44q8-10 4-24" />
        <path d="M60 58q-12-8-14-22" />
        <path d="M140 58q12-8 14-22" />
      </g>
      <g filter={`url(#${felt})`}>
        <rect x="34" y="148" width="132" height="20" rx="10" fill="#3a2d40" />
        <g className="roy-knob">
          <rect x="96" y="58" width="8" height="18" rx="3" fill="#e9e1d3" />
          <ellipse cx="100" cy="57" rx="13" ry="7" fill="#f4efe6" />
        </g>
        <path d={DOME} fill="#221d27" />
        <g clipPath={`url(#${clip})`}>
          {BANDS.map((color, i) => (
            <rect key={color} x="40" y={74 + i * 11.4} width="120" height="10" fill={color} />
          ))}
          <path d={DOME} fill={`url(#${shade})`} />
        </g>
        <rect x="40" y="144" width="120" height="9" rx="4.5" fill="#f4efe6" />
      </g>
      <g className="roy-eyes">
        <rect x="82" y="104" width="10" height="18" rx="5" fill="#16161a" />
        <rect x="108" y="104" width="10" height="18" rx="5" fill="#16161a" />
        <circle cx="88.5" cy="108.5" r="1.8" fill="#fff" />
        <circle cx="114.5" cy="108.5" r="1.8" fill="#fff" />
      </g>
    </svg>
  );
}
