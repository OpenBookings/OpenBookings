"use client";

import { BRAND_NAME } from "@openbookings/site-config";
import { FileText, RotateCcw } from "lucide-react";
import * as React from "react";
import { Attachment, AttachmentContent, AttachmentDescription, AttachmentGroup, AttachmentMedia, AttachmentTitle } from "@/components/ui/attachment";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Button } from "@/components/ui/button";
import { Marker, MarkerContent } from "@/components/ui/marker";
import { Message, MessageContent, MessageFooter, MessageHeader } from "@/components/ui/message";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller";
import { InlineLoader } from "@/components/dashboard/inline-loader";
import { formatMessageTimestamp } from "@/lib/format";
import type { ChatAttachment, ChatMessage, TimelineItem } from "@/lib/support/chat";
import { AI_COPY } from "@/lib/support/copy";
import { cn } from "@/lib/utils";
import { SupportMarkdown } from "./support-markdown";

function formatSize(bytes: number | null): string | null {
  if (bytes === null) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function Attachments({ items }: { items: ChatAttachment[] }) {
  if (items.length === 0) return null;
  return (
    <AttachmentGroup className="flex flex-wrap gap-2">
      {items.map((a) =>
        a.kind === "image" && a.url ? (
          <a
            key={a.id}
            href={a.url}
            target="_blank"
            rel="noopener noreferrer"
            className="block overflow-hidden rounded-lg border"
            aria-label={`Open ${a.name} full size`}
          >
            {/* Chatwoot-hosted, signed blob URLs: next/image can't optimise them. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={a.thumbUrl ?? a.url} alt={a.name} className="size-24 object-cover" loading="lazy" />
          </a>
        ) : (
          <Attachment key={a.id} size="sm" className="max-w-56">
            <AttachmentMedia>
              <FileText />
            </AttachmentMedia>
            <AttachmentContent>
              <AttachmentTitle>
                {a.url ? (
                  <a href={a.url} target="_blank" rel="noopener noreferrer" className="hover:underline">
                    {a.name}
                  </a>
                ) : (
                  a.name
                )}
              </AttachmentTitle>
              {formatSize(a.size) ? <AttachmentDescription>{formatSize(a.size)}</AttachmentDescription> : null}
            </AttachmentContent>
          </Attachment>
        ),
      )}
    </AttachmentGroup>
  );
}

function GroupHeader({ kind, senderName }: { kind: ChatMessage["kind"]; senderName: string | null }) {
  if (kind === "assistant") {
    return (
      <MessageHeader className="gap-1 px-0">
        <span className="font-medium text-foreground">{AI_COPY.name}</span>
        <span>· {AI_COPY.role}</span>
      </MessageHeader>
    );
  }
  if (kind === "person") {
    return (
      <MessageHeader className="gap-1">
        {/* Just the name: the pill at the top already says they're the support team. */}
        <span className="text-foreground">{senderName ?? BRAND_NAME}</span>
      </MessageHeader>
    );
  }
  return null;
}

export function ChatMessages({
  items,
  loading,
  appOrigin,
  assistantLinkOrigins,
  onRetry,
  answerCheck,
  contentClassName,
  scrollMargin,
  lead,
}: {
  items: TimelineItem[];
  loading: boolean;
  appOrigin: string | null;
  /** The only external sites the assistant's replies may link to. */
  assistantLinkOrigins: readonly string[];
  onRetry: (key: string) => void;
  /** Rendered under the latest assistant message only. */
  answerCheck?: { messageKey: string; node: React.ReactNode };
  /** Extra classes for the scrolling content, e.g. room for what floats over it. */
  contentClassName?: string;
  /** Pixels at the top that something floats over: anchored messages stop below it. */
  scrollMargin?: number;
  /** The first line of the conversation (what the ticket is about). */
  lead?: React.ReactNode;
}) {
  return (
    <MessageScrollerProvider scrollMargin={scrollMargin}>
      <MessageScroller className="min-h-0 flex-1">
        <MessageScrollerViewport>
          <MessageScrollerContent
            className={cn("justify-end gap-4 p-3", contentClassName)}
            role="log"
            aria-live="polite"
            aria-relevant="additions"
            aria-label="Conversation"
          >
            {!loading && lead ? <MessageScrollerItem>{lead}</MessageScrollerItem> : null}
            {loading ? (
              <InlineLoader label="Loading conversation" />
            ) : (
              items.map((item, index) => {
                const isLast = index === items.length - 1;
                if (item.type === "activity") {
                  return (
                    <MessageScrollerItem key={item.key} scrollAnchor={isLast}>
                      <Marker variant="separator" className="text-xs">
                        <MarkerContent>{item.text}</MarkerContent>
                      </Marker>
                      {item.detail ? (
                        <p className="mt-1 text-center text-xs text-muted-foreground text-balance">{item.detail}</p>
                      ) : null}
                    </MessageScrollerItem>
                  );
                }
                const last = item.messages.at(-1)!;
                const isHost = item.kind === "host";
                return (
                  <MessageScrollerItem key={item.key} scrollAnchor={isLast}>
                    <Message align={isHost ? "end" : "start"}>
                      <MessageContent className="gap-1.5">
                        <GroupHeader kind={item.kind} senderName={item.senderName} />
                        {item.messages.map((m) => (
                          <React.Fragment key={m.key}>
                            {m.content ? (
                              <Bubble
                                align={isHost ? "end" : "start"}
                                variant={isHost ? "muted" : item.kind === "assistant" ? "ghost" : "outline"}
                                className={m.state === "sending" ? "opacity-60" : undefined}
                              >
                                <BubbleContent>
                                  {isHost ? (
                                    <span className="whitespace-pre-wrap">{m.content}</span>
                                  ) : (
                                    <SupportMarkdown
                                      text={m.content}
                                      appOrigin={appOrigin}
                                      trustedOrigins={item.kind === "assistant" ? assistantLinkOrigins : undefined}
                                    />
                                  )}
                                </BubbleContent>
                              </Bubble>
                            ) : null}
                            <Attachments items={m.attachments} />
                            {m.state === "failed" ? (
                              <MessageFooter className="gap-1 text-destructive">
                                Not sent.
                                <Button variant="link" size="xs" className="h-auto px-0 text-xs" onClick={() => onRetry(m.key)}>
                                  <RotateCcw />
                                  Retry
                                </Button>
                              </MessageFooter>
                            ) : null}
                            {answerCheck?.messageKey === m.key ? answerCheck.node : null}
                          </React.Fragment>
                        ))}
                        {last.state !== "failed" ? (
                          <MessageFooter className={item.kind === "assistant" ? "px-0" : undefined}>
                            {last.state === "sending" ? "Sending…" : formatMessageTimestamp(new Date(last.createdAt))}
                          </MessageFooter>
                        ) : null}
                      </MessageContent>
                    </Message>
                  </MessageScrollerItem>
                );
              })
            )}
          </MessageScrollerContent>
        </MessageScrollerViewport>
        <MessageScrollerButton />
      </MessageScroller>
    </MessageScrollerProvider>
  );
}
