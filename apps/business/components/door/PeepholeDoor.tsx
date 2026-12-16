/**
 * The top of a hotel-room door, drawn in the Glass hairline style
 * (globals.css, "The door"). The state tells the page's story:
 *
 * - home: the peephole lights up and a little face peeks up into it, looks
 *   both ways, rises and smiles (sign-in confirm).
 * - vacant: the lens stays dark and a do-not-disturb hanger swings from the
 *   handle (an expired sign-in link).
 * - puzzled: the face peeks up, looks left and right, and a "?" appears. No
 *   smile (a page that isn't there).
 * - away: the lens stays dark and a "back in a minute" hanger swings from the
 *   handle (a page that didn't load).
 *
 * The room number is the page's: 214 for sign-in, the HTTP status on the
 * error pages. Decorative only: the page's words carry the meaning.
 *
 * A copy of the guest site's door (apps/web/components/door), so both apps'
 * door pages look the same. One per page, so the SVG ids are fixed.
 */

export type DoorState = "home" | "vacant" | "puzzled" | "away";

/** The halo behind the door is dimmer when nobody answers. */
export function doorIsDark(state: DoorState): boolean {
  return state === "vacant" || state === "away";
}

/** The logo's gradient, as in components/dashboard/ob-globe.tsx: brand-mark colours, not UI tokens. */
const STOPS: ReadonlyArray<readonly [number, string]> = [
  [0.0047, "#ed705c"],
  [0.0873, "#ed875b"],
  [0.1698, "#eea15b"],
  [0.2524, "#f1ba5d"],
  [0.3349, "#f3d25f"],
  [0.4175, "#efe361"],
  [0.5, "#c8dc5f"],
  [0.5825, "#a3d45e"],
  [0.6651, "#82c387"],
  [0.7476, "#64b2c4"],
  [0.8302, "#5799de"],
  [0.9127, "#6d75ba"],
  [0.9953, "#8e5696"],
];

const LINE = "rgba(255,255,255,.3)";
const INK = "#16161a";

export function PeepholeDoor({
  state = "home",
  room = "214",
  className,
}: {
  state?: DoorState;
  room?: string;
  className?: string;
}) {
  const dark = doorIsDark(state);
  const puzzled = state === "puzzled";
  return (
    <svg
      viewBox="24 0 72 98"
      className={`peephole-door overflow-visible ${className ?? ""}`}
      data-state={state}
      aria-hidden
      focusable="false"
    >
      <defs>
        <linearGradient id="peephole-spectrum" x1="0" y1="0" x2="0" y2="1">
          {STOPS.map(([offset, color]) => (
            <stop key={offset} offset={offset} stopColor={color} />
          ))}
        </linearGradient>
        <clipPath id="peephole-lens-clip">
          <circle cx="60" cy="30" r="12.2" />
        </clipPath>
        <radialGradient id="peephole-lens" cx=".35" cy=".3" r=".9">
          <stop offset="0" stopColor="#2a2a31" />
          <stop offset="1" stopColor="#07070a" />
        </radialGradient>
        <radialGradient id="peephole-light" cx=".45" cy=".4" r=".7">
          <stop offset="0" stopColor="#ffe7b0" stopOpacity=".75" />
          <stop offset="1" stopColor="#ffb46a" stopOpacity="0" />
        </radialGradient>
        {/* The door runs on below the art and fades out. */}
        <linearGradient id="peephole-fade" x1="0" y1="0" x2="0" y2="1">
          <stop offset=".7" stopColor="#fff" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <mask id="peephole-door-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="120" height="98">
          <rect width="120" height="98" fill="url(#peephole-fade)" />
        </mask>
      </defs>

      <g mask="url(#peephole-door-mask)">
        <path d="M30 124V12a8 8 0 0 1 8-8h44a8 8 0 0 1 8 8v112" fill="rgba(255,255,255,.045)" stroke={LINE} strokeWidth=".9" />
        <rect x="38" y="68" width="44" height="60" rx="3" fill="none" stroke="rgba(255,255,255,.12)" strokeWidth=".7" />
      </g>

      <rect x="50" y="48" width="20" height="9" rx="2" fill="rgba(255,255,255,.06)" stroke="rgba(255,255,255,.28)" strokeWidth=".6" />
      <text x="60" y="54.8" textAnchor="middle" className="font-serif" fontSize="6" fill="rgba(255,255,255,.82)">
        {room}
      </text>

      <circle cx="60" cy="30" r="12.2" fill="url(#peephole-lens)" />
      {dark ? null : (
        <g clipPath="url(#peephole-lens-clip)">
          <circle className="peephole-light" cx="60" cy="30" r="12.4" fill="url(#peephole-light)" />
          {/* A little face peeks up into the lens. */}
          <g className="peephole-face">
            <g transform="translate(60 31.5)">
              <circle r="9.6" fill="#f4efe6" />
              <circle cx="-5.4" cy="2.2" r="1.5" fill="#ed705c" opacity=".32" />
              <circle cx="5.4" cy="2.2" r="1.5" fill="#ed705c" opacity=".32" />
              <g className="peephole-eyes">
                <g className="peephole-lid">
                  {/* Puzzled keeps its eyes: only the sign-in face smiles back at the button. */}
                  <g className={puzzled ? undefined : "peephole-open"}>
                    <circle cx="-3.1" cy="-1.3" r="1.35" fill={INK} />
                    <circle cx="3.1" cy="-1.3" r="1.35" fill={INK} />
                  </g>
                </g>
              </g>
              {puzzled ? (
                <path className="peephole-mouth" d="M-2.3 2.9h4.6" fill="none" stroke={INK} strokeWidth=".95" strokeLinecap="round" />
              ) : (
                <>
                  <path
                    className="peephole-smile"
                    d="M-4.4-.9q1.3-1.7 2.6 0M1.8-.9q1.3-1.7 2.6 0"
                    fill="none"
                    stroke={INK}
                    strokeWidth=".95"
                    strokeLinecap="round"
                  />
                  <path className="peephole-mouth" d="M-1.9 2.3Q0 4.1 1.9 2.3" fill="none" stroke={INK} strokeWidth=".95" strokeLinecap="round" />
                </>
              )}
            </g>
          </g>
        </g>
      )}
      <circle cx="60" cy="30" r="13.1" fill="none" stroke="url(#peephole-spectrum)" strokeWidth="2" />
      <ellipse cx="55.4" cy="25" rx="3.4" ry="1.8" fill="#fff" opacity=".16" transform="rotate(-30 55.4 25)" />
      {puzzled ? (
        <text x="80" y="17" className="peephole-question font-serif" fontSize="11" fill="rgba(255,255,255,.75)">
          ?
        </text>
      ) : null}

      {/* The hanger goes over the handle, so it is drawn before it. */}
      {dark ? (
        <g className="peephole-hanger">
          <path
            d="M77 58.5h12a2 2 0 0 1 2 2v26a2 2 0 0 1-2 2H77a2 2 0 0 1-2-2v-26a2 2 0 0 1 2-2z"
            fill="rgba(40,40,46,.94)"
            stroke="rgba(255,255,255,.45)"
            strokeWidth=".8"
          />
          <circle cx="83" cy="64" r="3.4" fill="#0c0c0f" stroke="rgba(255,255,255,.4)" strokeWidth=".6" />
          {state === "away" ? (
            // Back in a minute: a circular arrow.
            <g fill="none" stroke="rgba(255,255,255,.8)" strokeWidth=".9" strokeLinecap="round" strokeLinejoin="round">
              <path d="M86.2 79.5a3.6 3.6 0 1 1-1.2-3.4" />
              <path d="M85.3 74.3l.1 2.1-2.1.2" />
            </g>
          ) : (
            <>
              <text x="81.8" y="82.5" textAnchor="middle" className="font-serif" fontSize="8" fill="rgba(255,255,255,.8)">
                z
              </text>
              <text x="86.4" y="76.5" textAnchor="middle" className="font-serif" fontSize="5.4" fill="rgba(255,255,255,.55)">
                z
              </text>
            </>
          )}
        </g>
      ) : null}
      <circle cx="83" cy="64" r="2.6" fill="#2a2a30" stroke="rgba(255,255,255,.5)" strokeWidth=".7" />
      <path d="M83 64h-9" stroke="rgba(255,255,255,.6)" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}

/** The door with a soft halo of the logo's colours behind it: light through glass. */
export function DoorArt({ state = "home", room }: { state?: DoorState; room?: string }) {
  return (
    <div className="relative mb-5 flex h-[140px] items-center justify-center">
      <div
        aria-hidden
        className="absolute inset-0 m-auto size-32 rounded-full bg-[conic-gradient(from_200deg,#ed705c,#eea15b,#f3d25f,#c8dc5f,#82c387,#64b2c4,#5799de,#6d75ba,#8e5696,#ed705c)] blur-[34px]"
        style={{ opacity: doorIsDark(state) ? 0.08 : 0.22 }}
      />
      <PeepholeDoor state={state} room={room} className="relative h-[140px] w-auto" />
    </div>
  );
}
