"use client";

import * as React from "react";
import { toast } from "sonner";
import { usePostHog } from "@openbookings/analytics/client";
import { royStep, type RoyStep } from "@openbookings/support/roy-step";
import {
  createTicketAction,
  draftTicketAction,
  loadTicketAction,
  markSeenAction,
  prepareSupportAction,
  refreshPanelAction,
  requestPersonAction,
  resolvedTicketsAction,
  resolveTicketAction,
  sendMessageAction,
  setTypingAction,
  type TicketDraftFields,
} from "@/lib/support/actions";
import { afterModalCloses } from "@/lib/support/after-modal";
import { findCategory } from "@/lib/support/categories";
import { assigneeName, mapChatwootMessage, mergeMessages, type ChatMessage, type RawChatwootMessage } from "@/lib/support/chat";
import { connectRealtime, eventConversationId, type RealtimeEvent, type RealtimeStatus } from "@/lib/support/realtime";
import { isUuid, ticketRef } from "@/lib/support/references";
import type { TicketStatus } from "@/lib/support/status";
import type {
  ActionResult,
  LinkOption,
  SupportBootstrap,
  TicketDetail,
  TicketSummary,
  TicketWithMessages,
} from "@/lib/support/types";
import { runAction } from "@/lib/run-action";

/**
 * Host support, client side: the panel's open state and view, one websocket
 * per signed-in user, and the state of every chat opened this session.
 * Mounted once in the dashboard layout, so the panel survives navigation and
 * a chat keeps its state while the panel is closed.
 */

export type IntakePreset = {
  category?: string;
  linked?: LinkOption | null;
  followUpOf?: string | null;
};

/** A new ticket being written. Text only: support takes no files. */
export type IntakeDraft = {
  category: string;
  linked: LinkOption | null;
  message: string;
  followUpOf: string | null;
};

/**
 * What the panel shows: your tickets (home), "What's it about?" (topics),
 * the message box with its tags (compose), the chat while it's created, and
 * a chat.
 */
export type PanelView =
  | { name: "home" }
  /** `message` and `linked` carry over from the message box when the host changes topic. */
  | { name: "topics"; followUpOf: string | null; message?: string; linked?: LinkOption | null }
  /**
   * `intake` names one "Get help" or "New ticket" with a topic already
   * picked: a new one gets a fresh message box, not the last one's text.
   */
  | { name: "compose"; draft: IntakeDraft; error?: string; intake?: number }
  | { name: "creating"; draft: IntakeDraft; optimistic: ChatMessage }
  | { name: "chat"; ticketId: string };

export type ChatState = {
  /** Null only when the first load failed (see `error`). */
  ticket: TicketDetail | null;
  messages: ChatMessage[];
  loading: boolean;
  error: string | null;
  botTyping: boolean;
  /** Roy's last step (see roy-step.ts). */
  botStep: RoyStep | null;
  personTyping: string | null;
  /** When the host last wrote, for the silent-assistant rule. */
  lastHostAt: number | null;
};

type OpenTarget = { ticketId: string } | { newTicket: IntakePreset };

type SupportContextValue = {
  assistantEnabled: boolean;
  hours: SupportBootstrap["hours"];
  appOrigin: string | null;
  assistantLinkOrigins: readonly string[];
  open: boolean;
  view: PanelView;
  openTickets: TicketSummary[];
  /** More open tickets than the ones loaded exist. */
  openMore: boolean;
  /** Load the newest `limit` open tickets ("Show more"). */
  loadOpen: (limit: number) => Promise<void>;
  /** Null until the panel's home has asked for them. */
  resolvedTickets: TicketSummary[] | null;
  /** Older resolved tickets than the ones loaded exist. */
  resolvedMore: boolean;
  /** The first load of the resolved list failed: the panel offers to try again. */
  resolvedFailed: boolean;
  /** Load the newest `limit` resolved tickets (default: as many as last time). */
  loadResolved: (limit?: number) => Promise<void>;
  /** Any of your tickets has a reply you haven't seen. */
  hasUnread: boolean;
  connection: RealtimeStatus | "off";
  chats: Record<string, ChatState>;
  openPanel: (target?: OpenTarget) => void;
  closePanel: () => void;
  /** "New ticket": the topics, or the message box when the topic is preset. */
  openIntake: (preset?: IntakePreset) => void;
  /** The topic or a tag changed: have the conversation ready before Send. */
  draftTicket: (draft: IntakeDraft) => void;
  setView: (view: PanelView) => void;
  returnFocusRef: React.RefObject<HTMLElement | null>;
  loadChat: (ticketId: string) => Promise<void>;
  sendMessage: (ticketId: string, content: string) => Promise<boolean>;
  retryMessage: (ticketId: string, key: string) => void;
  submitTicket: (draft: IntakeDraft) => Promise<void>;
  resolveTicket: (ticketId: string) => Promise<boolean>;
  requestPerson: (ticketId: string, reason: "asked" | "not_answered") => Promise<void>;
  notifyTyping: (ticketId: string) => void;
  markSeen: (ticketId: string) => void;
};

const SupportContext = React.createContext<SupportContextValue | null>(null);

export function useSupport(): SupportContextValue {
  const value = React.useContext(SupportContext);
  if (!value) throw new Error("useSupport needs a SupportProvider");
  return value;
}

/** Null outside the provider — for entry points that also render when support is off. */
export function useOptionalSupport(): SupportContextValue | null {
  return React.useContext(SupportContext);
}

function newKey() {
  return `tmp:${typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2)}`;
}

function optimisticMessage(content: string): ChatMessage {
  return {
    key: newKey(),
    chatwootId: null,
    kind: "host",
    content,
    createdAt: Date.now(),
    senderName: null,
    attachments: [],
    state: "sending",
  };
}

/** A server action that never throws: a network failure reads as offline. */
/**
 * A server action that never answered (offline, a restart) comes back as an
 * ordinary failure with the app's connection message; Next's redirects and
 * notFound still go through (runAction).
 */
async function call<T>(fn: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  const outcome = await runAction(fn);
  return outcome.ok ? outcome.value : { ok: false, error: outcome.message };
}

function applyStatus(ticket: TicketDetail, status: TicketStatus): TicketDetail {
  const now = new Date().toISOString();
  return {
    ...ticket,
    status,
    handedOffAt:
      ticket.handedOffAt ?? ((status === "open" || status === "snoozed") && ticket.status === "pending" ? now : null),
    resolvedAt: status === "resolved" ? now : ticket.resolvedAt,
  };
}

const TYPING_REFRESH_MS = 3000;
const TYPING_IDLE_MS = 2500;

export function SupportProvider({
  bootstrap,
  children,
}: {
  bootstrap: SupportBootstrap;
  children: React.ReactNode;
}) {
  const posthog = usePostHog();
  const [open, setOpen] = React.useState(false);
  const [view, setView] = React.useState<PanelView>({ name: "home" });
  const [openTickets, setOpenTickets] = React.useState(bootstrap.openTickets);
  const [openMore, setOpenMore] = React.useState(bootstrap.openMore);
  const openLimit = React.useRef<number | undefined>(undefined);
  const [resolvedTickets, setResolvedTickets] = React.useState<TicketSummary[] | null>(null);
  const [resolvedMore, setResolvedMore] = React.useState(false);
  const [resolvedFailed, setResolvedFailed] = React.useState(false);
  const resolvedLimit = React.useRef<number | undefined>(undefined);
  const [serverUnread, setServerUnread] = React.useState(bootstrap.unreadCount);
  const [localUnread, setLocalUnread] = React.useState<Set<number>>(() => new Set());
  const [pubsubToken, setPubsubToken] = React.useState(bootstrap.pubsubToken);
  const [connection, setConnection] = React.useState<RealtimeStatus | "off">("off");
  const [chats, setChats] = React.useState<Record<string, ChatState>>({});
  const returnFocusRef = React.useRef<HTMLElement | null>(null);

  // Latest values for callbacks that outlive a render (websocket, timers).
  const state = React.useRef({ open, view, chats, openTickets, resolvedTickets, pubsubToken });
  React.useLayoutEffect(() => {
    state.current = { open, view, chats, openTickets, resolvedTickets, pubsubToken };
  });

  const loadResolved = React.useCallback(async (limit?: number) => {
    if (limit !== undefined) resolvedLimit.current = limit;
    setResolvedFailed(false);
    const result = await call(() => resolvedTicketsAction(resolvedLimit.current));
    // A list already shown stays; one never loaded says so instead of spinning.
    if (!result.ok) {
      if (state.current.resolvedTickets === null) setResolvedFailed(true);
      return;
    }
    setResolvedFailed(false);
    setResolvedTickets(result.data.tickets);
    setResolvedMore(result.data.more);
  }, []);

  const updateChat = React.useCallback((ticketId: string, fn: (chat: ChatState) => ChatState) => {
    setChats((prev) => (prev[ticketId] ? { ...prev, [ticketId]: fn(prev[ticketId]) } : prev));
  }, []);

  /** Re-read the open list (as many as loaded), unread count and token; true when it worked. */
  const reloadPanel = React.useCallback(async (): Promise<boolean> => {
    const result = await call(() => refreshPanelAction(openLimit.current));
    if (!result.ok) return false;
    setOpenTickets(result.data.openTickets);
    setOpenMore(result.data.openMore);
    // Roy names a new ticket after its first message: an open chat takes the new title too.
    const titles = new Map(result.data.openTickets.map((t) => [t.id, t.title]));
    setChats((prev) => {
      let next = prev;
      for (const [id, chat] of Object.entries(prev)) {
        const title = titles.get(id);
        if (chat.ticket && title && chat.ticket.title !== title) {
          next = { ...next, [id]: { ...chat, ticket: { ...chat.ticket, title } } };
        }
      }
      return next;
    });
    setServerUnread(result.data.unreadCount);
    if (result.data.pubsubToken) setPubsubToken(result.data.pubsubToken);
    return true;
  }, []);

  const loadOpen = React.useCallback(
    async (limit: number) => {
      openLimit.current = limit;
      await reloadPanel();
    },
    [reloadPanel],
  );

  const refreshTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const refreshPanel = React.useCallback(() => {
    clearTimeout(refreshTimer.current);
    // Give the support webhook a moment to land before re-reading the list.
    refreshTimer.current = setTimeout(async () => {
      if (!(await reloadPanel())) return;
      if (state.current.resolvedTickets !== null) void loadResolved();
    }, 1200);
  }, [loadResolved, reloadPanel]);

  const ticketIdForConversation = React.useCallback((conversationId: number): string | null => {
    const { chats, openTickets } = state.current;
    const fromChat = Object.values(chats).find((c) => c.ticket?.reference === conversationId);
    if (fromChat?.ticket) return fromChat.ticket.id;
    return openTickets.find((t) => t.reference === conversationId)?.id ?? null;
  }, []);

  // ── Opening and closing ──────────────────────────────────────────────────

  // "New ticket" warms up what Send needs: the host's Chatwoot contact (and
  // with it the websocket for replies), then the conversation once the topic
  // is known (draftTicket). Each runs at most once at a time.
  const preparing = React.useRef(false);
  const prepare = React.useCallback(() => {
    if (state.current.pubsubToken || preparing.current) return;
    preparing.current = true;
    void call(() => prepareSupportAction()).then((result) => {
      preparing.current = false;
      if (result.ok) setPubsubToken((current) => current ?? result.data.pubsubToken);
    });
  }, []);

  const replayUrl = React.useCallback((): string | null => {
    try {
      return posthog?.get_session_replay_url?.({ withTimestamp: true }) ?? null;
    } catch {
      return null;
    }
  }, [posthog]);

  const draftFields = React.useCallback(
    (draft: IntakeDraft): TicketDraftFields => ({
      category: draft.category,
      linkedType: draft.linked?.type ?? null,
      linkedId: draft.linked?.id ?? null,
      followUpOf: draft.followUpOf,
      route: window.location.pathname,
      replayUrl: findCategory(draft.category)?.attachReplay ? replayUrl() : null,
    }),
    [replayUrl],
  );

  // Drafts go out one after the other, so Chatwoot ends on the latest tags,
  // and Send waits for the last one instead of racing it.
  const drafting = React.useRef<Promise<unknown> | null>(null);
  const draftTicket = React.useCallback(
    (draft: IntakeDraft) => {
      if (!bootstrap.assistantEnabled || !findCategory(draft.category)) return;
      const fields = draftFields(draft);
      const previous = drafting.current ?? Promise.resolve();
      drafting.current = previous.then(() => call(() => draftTicketAction(fields)));
    },
    [bootstrap.assistantEnabled, draftFields],
  );

  const intakeCount = React.useRef(0);
  const openIntake = React.useCallback(
    (preset?: IntakePreset) => {
      if (document.activeElement instanceof HTMLElement && !state.current.open) {
        returnFocusRef.current = document.activeElement;
      }
      prepare();
      const intake = ++intakeCount.current;
      const followUpOf = preset?.followUpOf ?? null;
      if (preset?.category && findCategory(preset.category)) {
        const draft: IntakeDraft = {
          category: preset.category,
          linked: preset.linked ?? null,
          message: "",
          followUpOf,
        };
        draftTicket(draft);
        afterModalCloses(() => {
          setView({ name: "compose", draft, intake });
          setOpen(true);
        });
      } else {
        afterModalCloses(() => {
          setView({ name: "topics", followUpOf });
          setOpen(true);
        });
      }
    },
    [draftTicket, prepare],
  );

  const openPanel = React.useCallback(
    (target?: OpenTarget) => {
      if (target && "newTicket" in target) {
        openIntake(target.newTicket);
        return;
      }
      if (document.activeElement instanceof HTMLElement && !state.current.open) {
        returnFocusRef.current = document.activeElement;
      }
      afterModalCloses(() => {
        if (target && "ticketId" in target) setView({ name: "chat", ticketId: target.ticketId });
        else if (!state.current.open) {
          // Support opens on your tickets; only a ticket still being sent stays.
          if (state.current.view.name !== "creating") setView({ name: "home" });
        }
        setOpen(true);
      });
    },
    [openIntake],
  );

  // Links into support (/support, and ?ticket= from reply emails) land on the
  // dashboard with ?support=open or ?support=<ticket id>: open the panel there.
  const onLanding = React.useEffectEvent(() => {
    const url = new URL(window.location.href);
    const target = url.searchParams.get("support");
    if (!target) return;
    url.searchParams.delete("support");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    openPanel(isUuid(target) ? { ticketId: target } : undefined);
  });
  React.useEffect(() => {
    const frame = requestAnimationFrame(() => onLanding());
    return () => cancelAnimationFrame(frame);
  }, []);

  const closePanel = React.useCallback(() => setOpen(false), []);

  // ── Chats ────────────────────────────────────────────────────────────────

  const acceptTicket = React.useCallback((data: TicketWithMessages) => {
    setChats((prev) => {
      const existing = prev[data.ticket.id];
      return {
        ...prev,
        [data.ticket.id]: {
          ticket: data.ticket,
          // Keep optimistic and failed copies across a refetch.
          messages: mergeMessages(
            existing?.messages.filter((m) => m.chatwootId === null) ?? [],
            data.messages,
          ),
          loading: false,
          error: null,
          botTyping: existing?.botTyping ?? false,
          botStep: existing?.botStep ?? null,
          personTyping: existing?.personTyping ?? null,
          lastHostAt:
            [...data.messages].reverse().find((m) => m.kind === "host")?.createdAt ?? existing?.lastHostAt ?? null,
        },
      };
    });
  }, []);

  const loadChat = React.useCallback(
    async (ticketId: string) => {
      setChats((prev) =>
        prev[ticketId] ? { ...prev, [ticketId]: { ...prev[ticketId], loading: !prev[ticketId].messages.length } } : prev,
      );
      const outcome = await runAction(() => loadTicketAction(ticketId));
      const result = outcome.ok ? outcome.value : ({ ok: false, error: outcome.message } as const);
      if (result.ok) {
        acceptTicket(result.data);
      } else {
        setChats((prev) => ({
          ...prev,
          [ticketId]: prev[ticketId]
            ? { ...prev[ticketId], loading: false, error: result.error }
            : {
                ticket: null,
                messages: [],
                loading: false,
                error: result.error,
                botTyping: false,
                botStep: null,
                personTyping: null,
                lastHostAt: null,
              },
        }));
      }
    },
    [acceptTicket],
  );

  const pendingSends = React.useRef(new Map<string, { content: string }>());

  const deliver = React.useCallback(
    async (ticketId: string, message: ChatMessage, content: string) => {
      const result = await call(() => sendMessageAction(ticketId, content));
      if (result.ok) {
        pendingSends.current.delete(message.key);
        updateChat(ticketId, (chat) => ({
          ...chat,
          // The wait for a reply starts once the message is stored, not on click.
          lastHostAt: Date.now(),
          messages: mergeMessages(
            chat.messages.filter((m) => m.key !== message.key),
            [result.data],
          ),
        }));
        refreshPanel();
        return true;
      }
      updateChat(ticketId, (chat) => ({
        ...chat,
        error: result.error,
        messages: chat.messages.map((m) => (m.key === message.key ? { ...m, state: "failed" } : m)),
      }));
      return false;
    },
    [refreshPanel, updateChat],
  );

  const sendMessage = React.useCallback(
    async (ticketId: string, content: string) => {
      const message = optimisticMessage(content);
      pendingSends.current.set(message.key, { content });
      updateChat(ticketId, (chat) => ({
        ...chat,
        error: null,
        lastHostAt: message.createdAt,
        messages: [...chat.messages, message],
      }));
      return deliver(ticketId, message, content);
    },
    [deliver, updateChat],
  );

  const retryMessage = React.useCallback(
    (ticketId: string, key: string) => {
      const pending = pendingSends.current.get(key);
      const chat = state.current.chats[ticketId];
      const message = chat?.messages.find((m) => m.key === key);
      if (!pending || !message) return;
      updateChat(ticketId, (c) => ({
        ...c,
        error: null,
        messages: c.messages.map((m) => (m.key === key ? { ...m, state: "sending" } : m)),
      }));
      void deliver(ticketId, message, pending.content);
    },
    [deliver, updateChat],
  );

  const submitTicket = React.useCallback(
    async (draft: IntakeDraft) => {
      const category = findCategory(draft.category);
      const optimistic = optimisticMessage(draft.message.trim() || category?.label || "");
      // The chat shows at once, with the message on its way.
      setView({ name: "creating", draft, optimistic });
      setOpen(true);

      // A draft still on its way is the conversation this message goes to.
      const pendingDraft = drafting.current;
      drafting.current = null;
      await pendingDraft;
      const result = await call(() => createTicketAction({ ...draftFields(draft), message: draft.message }));
      if (!result.ok) {
        // Back to the message box, with everything typed intact.
        setView({ name: "compose", draft, error: result.error });
        return;
      }
      const { pubsubToken: token, ...data } = result.data;
      acceptTicket(data);
      setChats((prev) => ({
        ...prev,
        [data.ticket.id]: { ...prev[data.ticket.id]!, lastHostAt: Date.now() },
      }));
      setPubsubToken((current) => current ?? token);
      setOpenTickets((prev) => [data.ticket, ...prev.filter((t) => t.id !== data.ticket.id)]);
      setView((current) => (current.name === "creating" ? { name: "chat", ticketId: data.ticket.id } : current));
    },
    [acceptTicket, draftFields],
  );

  const resolveTicket = React.useCallback(
    async (ticketId: string) => {
      const outcome = await runAction(() => resolveTicketAction(ticketId));
      const result = outcome.ok ? outcome.value : ({ ok: false, error: outcome.message } as const);
      if (!result.ok) {
        toast.error(result.error);
        return false;
      }
      updateChat(ticketId, (chat) => ({ ...chat, ticket: chat.ticket && applyStatus(chat.ticket, "resolved") }));
      const ticket = state.current.openTickets.find((t) => t.id === ticketId);
      setOpenTickets((prev) => prev.filter((t) => t.id !== ticketId));
      if (ticket) {
        setResolvedTickets((prev) =>
          prev ? [{ ...ticket, status: "resolved" }, ...prev.filter((t) => t.id !== ticketId)] : prev,
        );
      }
      return true;
    },
    [updateChat],
  );

  const requestPerson = React.useCallback(
    async (ticketId: string, reason: "asked" | "not_answered") => {
      const outcome = await runAction(() => requestPersonAction(ticketId, reason));
      const result = outcome.ok ? outcome.value : ({ ok: false, error: outcome.message } as const);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      updateChat(ticketId, (chat) => ({ ...chat, botTyping: false, ticket: chat.ticket && applyStatus(chat.ticket, "open") }));
      refreshPanel();
    },
    [refreshPanel, updateChat],
  );

  const typing = React.useRef<{ ticketId: string | null; sentAt: number; idle?: ReturnType<typeof setTimeout> }>({
    ticketId: null,
    sentAt: 0,
  });
  const notifyTyping = React.useCallback((ticketId: string) => {
    const t = typing.current;
    const now = Date.now();
    if (t.ticketId !== ticketId || now - t.sentAt > TYPING_REFRESH_MS) {
      t.ticketId = ticketId;
      t.sentAt = now;
      void runAction(() => setTypingAction(ticketId, true));
    }
    clearTimeout(t.idle);
    t.idle = setTimeout(() => {
      t.sentAt = 0;
      void runAction(() => setTypingAction(ticketId, false));
    }, TYPING_IDLE_MS);
  }, []);

  const seenTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const markSeen = React.useCallback(
    (ticketId: string) => {
      const chat = state.current.chats[ticketId];
      const reference = chat?.ticket?.reference;
      if (reference !== undefined) {
        setLocalUnread((prev) => {
          if (!prev.has(reference)) return prev;
          const next = new Set(prev);
          next.delete(reference);
          return next;
        });
        setOpenTickets((prev) => prev.map((t) => (t.id === ticketId ? { ...t, unread: false } : t)));
      }
      clearTimeout(seenTimer.current);
      seenTimer.current = setTimeout(async () => {
        // Best effort: a failed "seen" only leaves the dot until the next refresh.
        await runAction(() => markSeenAction(ticketId));
        refreshPanel();
      }, 800);
    },
    [refreshPanel],
  );

  // ── Realtime ─────────────────────────────────────────────────────────────

  const handleEvent = React.useCallback(
    (event: RealtimeEvent) => {
      const conversationId = eventConversationId(event);
      if (conversationId === null) return;
      const ticketId = ticketIdForConversation(conversationId);
      const { open, view } = state.current;
      const viewing = open && view.name === "chat" && view.ticketId === ticketId && document.visibilityState === "visible";

      switch (event.event) {
        case "message.created":
        case "message.updated": {
          const message = mapChatwootMessage(event.data as unknown as RawChatwootMessage);
          if (!message) return;
          if (ticketId) {
            updateChat(ticketId, (chat) => ({
              ...chat,
              messages: mergeMessages(chat.messages, [message]),
              ...(message.kind === "host" ? {} : { botTyping: false, personTyping: null }),
            }));
          }
          if (message.kind !== "host" && event.event === "message.created") {
            if (viewing && ticketId) {
              markSeen(ticketId);
            } else {
              setLocalUnread((prev) => new Set(prev).add(conversationId));
              if (!open) {
                toast(`New reply on ${ticketRef(conversationId)}`, {
                  action: {
                    label: "Open",
                    onClick: () => openPanel(ticketId ? { ticketId } : undefined),
                  },
                });
              }
            }
          }
          refreshPanel();
          return;
        }
        case "conversation.status_changed": {
          const status = event.data.status;
          if (status !== "pending" && status !== "open" && status !== "snoozed" && status !== "resolved") return;
          if (ticketId) {
            updateChat(ticketId, (chat) => ({
              ...chat,
              botTyping: false,
              personTyping: null,
              ticket: chat.ticket && applyStatus(chat.ticket, status),
            }));
          }
          refreshPanel();
          return;
        }
        case "conversation.updated": {
          // Sent on (re)assignment and each step of Roy's, among other changes.
          if (!ticketId) return;
          const botStep = royStep(event.data.custom_attributes);
          if (botStep) updateChat(ticketId, (chat) => ({ ...chat, botStep }));
          if (!("meta" in event.data)) return;
          const assignee = assigneeName(event.data.meta);
          updateChat(ticketId, (chat) => (chat.ticket ? { ...chat, ticket: { ...chat.ticket, assignee } } : chat));
          return;
        }
        case "conversation.typing_on":
        case "conversation.typing_off": {
          if (!ticketId || event.data.is_private === true) return;
          const user = (event.data.user ?? {}) as { type?: string; name?: string; available_name?: string };
          const isBot = (user.type ?? "").toLowerCase().replace(/[^a-z]/g, "") === "agentbot";
          const on = event.event === "conversation.typing_on";
          updateChat(ticketId, (chat) =>
            isBot
              ? { ...chat, botTyping: on }
              : { ...chat, personTyping: on ? user.available_name || user.name || "The support team" : null },
          );
          return;
        }
      }
    },
    [markSeen, openPanel, refreshPanel, ticketIdForConversation, updateChat],
  );

  const onRealtimeEvent = React.useEffectEvent(handleEvent);
  const onReconnect = React.useEffectEvent(() => {
    // Anything could have happened while we were away: refetch and merge.
    if (view.name === "chat") void loadChat(view.ticketId);
    refreshPanel();
  });

  React.useEffect(() => {
    if (!bootstrap.websocketUrl || !pubsubToken) return;
    const connection = connectRealtime({
      url: bootstrap.websocketUrl,
      pubsubToken,
      onEvent: (event) => onRealtimeEvent(event),
      onStatus: setConnection,
      onReconnect: () => onReconnect(),
    });
    return () => connection.close();
  }, [bootstrap.websocketUrl, pubsubToken]);

  const value = React.useMemo<SupportContextValue>(
    () => ({
      assistantEnabled: bootstrap.assistantEnabled,
      hours: bootstrap.hours,
      appOrigin: bootstrap.appOrigin,
      assistantLinkOrigins: bootstrap.assistantLinkOrigins,
      open,
      view,
      openTickets,
      openMore,
      loadOpen,
      resolvedTickets,
      resolvedMore,
      resolvedFailed,
      loadResolved,
      hasUnread: serverUnread > 0 || localUnread.size > 0,
      connection,
      chats,
      openPanel,
      closePanel,
      openIntake,
      draftTicket,
      setView,
      returnFocusRef,
      loadChat,
      sendMessage,
      retryMessage,
      submitTicket,
      resolveTicket,
      requestPerson,
      notifyTyping,
      markSeen,
    }),
    [
      bootstrap.assistantEnabled,
      bootstrap.hours,
      bootstrap.appOrigin,
      bootstrap.assistantLinkOrigins,
      open,
      view,
      openTickets,
      openMore,
      loadOpen,
      resolvedTickets,
      resolvedMore,
      resolvedFailed,
      loadResolved,
      serverUnread,
      localUnread,
      connection,
      chats,
      openPanel,
      closePanel,
      openIntake,
      draftTicket,
      loadChat,
      sendMessage,
      retryMessage,
      submitTicket,
      resolveTicket,
      requestPerson,
      notifyTyping,
      markSeen,
    ],
  );

  return <SupportContext.Provider value={value}>{children}</SupportContext.Provider>;
}
