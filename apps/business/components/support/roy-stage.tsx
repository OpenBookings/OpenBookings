"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import type { Presence } from "@/lib/support/activity";
import { AI_COPY, ROY_STATUS } from "@/lib/support/copy";
import { cn } from "@/lib/utils";
import { RoyBell } from "./roy-bell";

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return parts
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("");
}

/**
 * The top of a support chat: Roy's bell floating over the conversation with
 * his name pill under it, the way the conversation scrolls beneath it into a
 * soft veil. The pill's status line is what he is doing right now; once the
 * support team has the ticket, Roy steps aside and the person takes the pill.
 *
 * `leading` and `trailing` are the floating buttons in the top corners.
 */
export function RoyStage({
  presence,
  leading,
  trailing,
  onTalkToPerson,
}: {
  presence: Presence;
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
  onTalkToPerson?: () => void;
}) {
  const roy = presence.who === "roy";
  // People go by first name in the pill; their messages keep the full name.
  const name = roy ? AI_COPY.name : (presence.name?.split(/\s+/)[0] ?? ROY_STATUS.team);
  // Announced once per change, never per animation frame, and always naming the AI.
  const announcement = roy ? `${AI_COPY.label}: ${presence.status}` : `${name}: ${presence.status}`;

  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-10">
      <div aria-hidden className="support-veil absolute inset-x-0 top-0 h-44" />
      {leading ? <div className="pointer-events-auto absolute top-3 left-3">{leading}</div> : null}
      {trailing ? <div className="pointer-events-auto absolute top-3 right-3">{trailing}</div> : null}

      <div className="relative flex flex-col items-center pt-1">
        <div className="relative size-24">
          <div
            className={cn(
              "transition-[opacity,transform] duration-500 motion-reduce:transition-none",
              !roy && "-translate-x-1/4 scale-75 opacity-50",
            )}
          >
            <RoyBell mood={roy ? presence.mood : "away"} />
          </div>
          {!roy ? (
            <span
              aria-hidden
              className="absolute right-1.5 bottom-2 flex size-10 items-center justify-center rounded-full border-2 border-background bg-muted text-sm font-semibold"
            >
              {presence.name ? initials(presence.name) : "OB"}
            </span>
          ) : null}
        </div>

        <div className="pointer-events-auto -mt-3.5 flex max-w-[80%] min-w-30 flex-col items-center rounded-xl border bg-popover px-4 pt-1.5 pb-2 text-center shadow-lg">
          <span className="flex items-center gap-1.5 text-sm font-semibold">
            {name}
            {roy ? (
              <span className="rounded-sm border border-foreground/20 px-1 text-[10px] leading-4 font-semibold tracking-wide text-muted-foreground">
                AI
              </span>
            ) : null}
          </span>
          <span aria-hidden className="text-[13px] text-(--spectrum-sky)">
            {presence.status}
          </span>
          <span className="sr-only" role="status" aria-live="polite">
            {announcement}
          </span>
          {roy && presence.offerPerson && onTalkToPerson ? (
            <Button size="xs" className="mt-1.5" onClick={onTalkToPerson}>
              {AI_COPY.talkToPerson}
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
