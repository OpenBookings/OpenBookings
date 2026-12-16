"use server";

import { after } from "next/server";
import { captureOutcome } from "@openbookings/mailing/tracking";
import { checkRateLimit } from "@/lib/rateLimit";
import type { LinkedKind } from "./categories";
import { currentSupportScope } from "./server/bootstrap";
import type { ChatMessage } from "./chat";
import {
  createTicket,
  draftTicket,
  loadTicket,
  markSeen,
  prepareSupport,
  pubsubTokenFor,
  requestPerson,
  resolveTicket,
  sendMessage,
  setTyping,
  SupportError,
  type TicketDraftInput,
} from "./server/service";
import { panelTickets, resolvedTickets, searchLinkables, type SupportScope } from "./server/tickets";
import type { ActionResult, LinkOption, TicketSummary, TicketWithMessages } from "./types";

/**
 * The support panel's server actions. Each resolves the session's support
 * scope (org from the session, membership re-checked) and hands off to the
 * service, which authorizes against the ticket before calling Chatwoot.
 * Nothing here trusts an id from the client beyond looking it up in scope.
 */

const GENERIC_ERROR = "Something went wrong. Please try again.";

async function run<T>(
  fn: (scope: SupportScope) => Promise<T>,
  limit?: { key: string; max: number; windowMs: number },
): Promise<ActionResult<T>> {
  const scope = await currentSupportScope();
  if (!scope) return { ok: false, error: "Support isn't available right now." };
  if (limit) {
    const check = checkRateLimit(`${limit.key}:${scope.userId}`, limit.max, limit.windowMs);
    if (!check.allowed) return { ok: false, error: "You're going a bit fast. Please wait a moment." };
  }
  try {
    const data = await fn(scope);
    return { ok: true, data };
  } catch (err) {
    if (err instanceof SupportError) return { ok: false, error: err.message };
    console.error("[support] action failed:", err);
    return { ok: false, error: GENERIC_ERROR };
  }
}

export async function loadTicketAction(ticketId: string): Promise<ActionResult<TicketWithMessages>> {
  return run((scope) => loadTicket(scope, ticketId), { key: "support-load", max: 120, windowMs: 60_000 });
}

/** The open list (the newest `openLimit`, as many as the panel has loaded), unread count and socket token. */
export async function refreshPanelAction(
  openLimit?: number,
): Promise<
  ActionResult<{ openTickets: TicketSummary[]; openMore: boolean; unreadCount: number; pubsubToken: string | null }>
> {
  return run(async (scope) => ({
    ...(await panelTickets(scope, openLimit)),
    pubsubToken: await pubsubTokenFor(scope.userId),
  }));
}

/** What the browser sends about a new ticket. Text only: support takes no files. */
export type TicketDraftFields = {
  category: string;
  linkedType?: string | null;
  linkedId?: string | null;
  followUpOf?: string | null;
  route?: string | null;
  replayUrl?: string | null;
};

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function draftInput(fields: TicketDraftFields): TicketDraftInput {
  const linkedType = str(fields?.linkedType);
  return {
    category: str(fields?.category) ?? "",
    linkedType: linkedType === "booking" || linkedType === "listing" ? linkedType : null,
    linkedId: str(fields?.linkedId),
    followUpOf: str(fields?.followUpOf),
    route: str(fields?.route),
    replayUrl: str(fields?.replayUrl),
    appVersion: process.env.NEXT_PUBLIC_RELEASE_SHA?.slice(0, 12) ?? null,
  };
}

/** "New ticket" was opened: get the contact (and its reply channel) ready. */
export async function prepareSupportAction(): Promise<ActionResult<{ pubsubToken: string }>> {
  return run((scope) => prepareSupport(scope), { key: "support-prepare", max: 30, windowMs: 60_000 });
}

/** A topic or tag was picked: have the conversation ready before Send. */
export async function draftTicketAction(fields: TicketDraftFields): Promise<ActionResult<{ drafted: boolean }>> {
  return run((scope) => draftTicket(scope, draftInput(fields)), { key: "support-draft", max: 60, windowMs: 60_000 });
}

export async function createTicketAction(
  fields: TicketDraftFields & { message: string },
): Promise<ActionResult<TicketWithMessages & { pubsubToken: string }>> {
  return run((scope) => createTicket(scope, { ...draftInput(fields), message: String(fields?.message ?? "") }), {
    key: "support-create",
    max: 10,
    windowMs: 60 * 60 * 1000,
  });
}

export async function sendMessageAction(ticketId: string, content: string): Promise<ActionResult<ChatMessage>> {
  return run((scope) => sendMessage(scope, String(ticketId), { content: String(content ?? "") }), {
    key: "support-send",
    max: 30,
    windowMs: 60_000,
  });
}

/** Your resolved tickets, newest first, for the panel's list: the newest `limit`, and whether there are more. */
export async function resolvedTicketsAction(
  limit?: number,
): Promise<ActionResult<{ tickets: TicketSummary[]; more: boolean }>> {
  return run((scope) => resolvedTickets(scope, limit), { key: "support-load", max: 120, windowMs: 60_000 });
}

export async function markSeenAction(ticketId: string): Promise<ActionResult<undefined>> {
  return run(async (scope) => {
    await markSeen(scope, ticketId);
    after(() => captureOutcome("support_thread_viewed", { userId: scope.userId }));
    return undefined;
  });
}

export async function setTypingAction(ticketId: string, on: boolean): Promise<ActionResult<undefined>> {
  return run(
    async (scope) => {
      await setTyping(scope, ticketId, on);
      return undefined;
    },
    { key: "support-typing", max: 40, windowMs: 60_000 },
  );
}

export async function resolveTicketAction(ticketId: string): Promise<ActionResult<undefined>> {
  return run(async (scope) => {
    await resolveTicket(scope, ticketId);
    return undefined;
  });
}

export async function requestPersonAction(
  ticketId: string,
  reason: "asked" | "not_answered",
): Promise<ActionResult<undefined>> {
  return run(
    async (scope) => {
      await requestPerson(scope, ticketId, reason === "not_answered" ? "not_answered" : "asked");
      return undefined;
    },
    { key: "support-handoff", max: 10, windowMs: 60_000 },
  );
}

export async function searchLinkablesAction(kind: LinkedKind, query: string): Promise<ActionResult<LinkOption[]>> {
  if (kind !== "booking" && kind !== "listing") return { ok: false, error: GENERIC_ERROR };
  return run((scope) => searchLinkables(scope, kind, String(query ?? "")), {
    key: "support-search",
    max: 60,
    windowMs: 60_000,
  });
}
