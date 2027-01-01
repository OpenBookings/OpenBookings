"use client";

import { LifeBuoy } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { LinkOption } from "@/lib/support/types";
import { useOptionalSupport } from "./support-provider";

type HelpTarget = {
  category: string;
  linked?: LinkOption | null;
  /**
   * Runs before the panel opens. Inside a modal sheet or dialog, pass what
   * closes it: the panel can't be used while a modal is open (it waits for
   * the modal to go).
   */
  onBeforeOpen?: () => void;
};

function useOpenHelp({ category, linked, onBeforeOpen }: HelpTarget) {
  const support = useOptionalSupport();
  if (!support) return null;
  return () => {
    onBeforeOpen?.();
    support.openPanel({ newTicket: { category, linked: linked ?? null } });
  };
}

/**
 * Contextual "Get help" (a booking, a listing): opens the support panel on a
 * new ticket with the topic set and the item tagged, so the host only adds a
 * message. Renders nothing while support is switched off.
 */
export function GetHelpButton({
  label = "Get help",
  variant = "outline",
  size = "sm",
  iconOnly = false,
  ...target
}: HelpTarget & {
  label?: string;
  variant?: "outline" | "ghost";
  size?: "sm" | "xs" | "icon" | "icon-sm";
  iconOnly?: boolean;
}) {
  const open = useOpenHelp(target);
  if (!open) return null;
  return (
    <Button type="button" variant={variant} size={size} aria-label={iconOnly ? label : undefined} onClick={open}>
      <LifeBuoy />
      {iconOnly ? null : label}
    </Button>
  );
}

/**
 * "Contact support" inside a sentence: opens the panel like GetHelpButton,
 * without leaving the page. While support is off it links to /support.
 * `outline` makes it a button of its own.
 */
export function ContactSupportLink({
  children = "Contact support",
  variant = "link",
  ...target
}: HelpTarget & { children?: React.ReactNode; variant?: "link" | "outline" }) {
  const open = useOpenHelp(target);
  const look = { variant, size: "sm", className: variant === "link" ? "h-auto p-0" : undefined } as const;
  if (!open) {
    return (
      <Button {...look} asChild>
        <a href="/support">{children}</a>
      </Button>
    );
  }
  return (
    <Button type="button" {...look} onClick={open}>
      {children}
    </Button>
  );
}
