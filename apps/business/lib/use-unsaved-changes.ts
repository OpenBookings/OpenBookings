"use client";

import * as React from "react";

export const UNSAVED_CHANGES_PROMPT = "You have unsaved changes. Leave without saving?";

/**
 * Whether a click on this link leaves the page inside the app: a same-origin
 * link the browser would follow in this tab, to somewhere other than here.
 * New tabs, downloads and in-page anchors keep the page, so they don't ask.
 */
export function leavesPage(
  anchor: { href: string; target: string; hasAttribute(name: string): boolean },
  click: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean },
  current: string,
): boolean {
  if (click.button !== 0 || click.metaKey || click.ctrlKey || click.shiftKey || click.altKey) return false;
  if (anchor.hasAttribute("download")) return false;
  if (anchor.target && anchor.target !== "_self") return false;
  let next: URL;
  let here: URL;
  try {
    next = new URL(anchor.href, current);
    here = new URL(current);
  } catch {
    return false;
  }
  if (next.origin !== here.origin) return false;
  return next.pathname !== here.pathname || next.search !== here.search;
}

/**
 * Asks before the host walks away from unsaved work: the browser's own prompt
 * for a tab close, reload or typed URL, and a confirm for in-app links (the
 * sidebar, breadcrumbs). The click listener runs in the capture phase, ahead
 * of Next's `<Link>`, so a "Cancel" stops the navigation before it starts.
 */
export function useUnsavedChangesGuard(dirty: boolean): void {
  React.useEffect(() => {
    if (!dirty) return;

    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();

    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented) return;
      const anchor = (event.target as Element | null)?.closest?.("a[href]");
      if (!(anchor instanceof HTMLAnchorElement)) return;
      if (!leavesPage(anchor, event, window.location.href)) return;
      if (window.confirm(UNSAVED_CHANGES_PROMPT)) return;
      event.preventDefault();
      event.stopPropagation();
    };

    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [dirty]);
}
