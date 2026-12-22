"use client";

import {
  Check,
  CheckCircle2,
  Copy,
  FileText,
  FolderKanban,
  History,
  Mail,
  MessageSquare,
  Phone,
  Plus,
  RotateCcw,
  Send,
  ShieldAlert,
  Square,
  XCircle,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  ChatContainerContent,
  ChatContainerRoot,
  ChatContainerScrollAnchor,
} from "@/components/ui/chat-container";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Loader } from "@/components/ui/loader";
import {
  Message,
  MessageAction,
  MessageActions,
  MessageContent,
} from "@/components/ui/message";
import {
  PromptInput,
  PromptInputAction,
  PromptInputActions,
  PromptInputTextarea,
} from "@/components/ui/prompt-input";
import { PromptSuggestion } from "@/components/ui/prompt-suggestion";
import { ScrollButton } from "@/components/ui/scroll-button";
import { Source, SourceContent, SourceTrigger } from "@/components/ui/source";
import { Spinner } from "@/components/ui/spinner";
import { PreparedAction } from "@/components/workspace/waiting-actions";
import type { AuditCitation } from "@/lib/comment-sources";
import { formatDateTime } from "@/lib/dates";
import { cn } from "@/lib/utils";

import {
  citationHref,
  citationKindLabel,
  STARTERS,
  TODAY_STARTERS,
  useClientAuditChat,
} from "./use-client-audit-chat";

export type ClientAuditChatProps = {
  /** Null: about all of the person's clients. */
  clientId: string | null;
  projectId?: string | null;
  clientName?: string;
  bookTitle?: string;
  timeZone?: string;
  className?: string;
  /** Shown while the chat is empty. With it, the chat starts empty and the last one is a click away. */
  opening?: React.ReactNode;
  /** How many things in the opening wait for the person. */
  waiting?: number;
  /** Called before a source link leaves the page, so a dialog can close itself. */
  onLeave?: () => void;
};

/** The column everything sits in, so lines stay readable however wide the window is. */
const COLUMN = "mx-auto w-full max-w-3xl px-4 sm:px-6";

function citationIcon(kind: AuditCitation["kind"]) {
  switch (kind) {
    case "email":
      return <Mail className="size-3" aria-hidden="true" />;
    case "call":
      return <Phone className="size-3" aria-hidden="true" />;
    case "card":
    case "comment":
      return <FolderKanban className="size-3" aria-hidden="true" />;
    case "concern":
    case "proposal":
      return <ShieldAlert className="size-3" aria-hidden="true" />;
    case "memory":
    case "lead_note":
      return <MessageSquare className="size-3" aria-hidden="true" />;
    default:
      return <FileText className="size-3" aria-hidden="true" />;
  }
}

function Sources({
  clientId,
  citations,
  onSelect,
}: {
  clientId: string | null;
  citations: AuditCitation[];
  onSelect: (citation: AuditCitation) => void;
}) {
  if (citations.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {citations.map((c, i) => (
        <Source
          key={`${c.kind}-${i}-${c.label}`}
          href={citationHref(clientId, c)}
          icon={citationIcon(c.kind)}
          kindLabel={citationKindLabel(c)}
          onSelect={() => onSelect(c)}
        >
          <SourceTrigger label={c.label} />
          <SourceContent title={c.label} description={c.quote ?? "Open this record."} />
        </Source>
      ))}
    </div>
  );
}

function Mine({ text, at }: { text: string; at?: string }) {
  return (
    <Message className="justify-end" title={at}>
      <MessageContent className="max-w-[85%] rounded-2xl whitespace-pre-wrap">{text}</MessageContent>
    </Message>
  );
}

/** The assistant's words sit on the page itself, without a box around them. */
function Answer({ text }: { text: string }) {
  return (
    <MessageContent markdown className="max-w-full bg-transparent p-0 text-[15px]">
      {text}
    </MessageContent>
  );
}

export function ClientAuditChat({
  clientId,
  projectId = null,
  clientName,
  bookTitle,
  timeZone,
  className,
  opening,
  waiting = 0,
  onLeave,
}: ClientAuditChatProps) {
  const router = useRouter();
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const chat = useClientAuditChat({ clientId, projectId, timeZone, startNew: !!opening });

  const openSource = (c: AuditCitation) => {
    onLeave?.();
    router.push(citationHref(clientId, c));
  };

  const copy = (id: string, content: string) => {
    void navigator.clipboard.writeText(content);
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
  };

  const running = chat.streamTools.findLast((t) => t.status === "running");
  const loading = chat.messagesQuery.isLoading && Boolean(chat.effectiveThreadId);
  const empty = chat.messages.length === 0 && !chat.streaming && !chat.abortedOutput && !chat.streamError;
  const about = bookTitle ?? clientName;
  // The opening already answers the first one about a client.
  const starters = clientId ? STARTERS.slice(opening ? 1 : 0) : TODAY_STARTERS;
  const start = (
    <div className={cn("flex flex-1 flex-col gap-5", !opening && "items-center justify-center text-center")}>
      {opening ?? (
        <h2 className="font-heading text-xl font-semibold text-balance">
          {about ? `Ask about ${about}, or tell me what to do` : "Ask, or tell me what to do"}
        </h2>
      )}
      <div className={cn("flex flex-wrap items-center gap-2", !opening && "justify-center")}>
        {opening && chat.threads[0] && (
          <PromptSuggestion size="sm" onClick={() => chat.changeThread(chat.threads[0].id)}>
            <span className="max-w-72 truncate">Continue: {chat.threads[0].title}</span>
          </PromptSuggestion>
        )}
        {starters.map((s) => (
          <PromptSuggestion key={s.label} size="sm" onClick={() => void chat.sendMessage(s.prompt, s.mode)}>
            {s.label}
          </PromptSuggestion>
        ))}
      </div>
    </div>
  );

  return (
    <div className={cn("flex min-h-0 flex-1 flex-col", className)}>
      {/* The opening is read from the top. The messages keep to the newest. */}
      {empty && opening ? (
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <div className={cn(COLUMN, "py-6")}>{start}</div>
        </div>
      ) : (
        <ChatContainerRoot className="relative min-h-0 flex-1">
          <ChatContainerContent className={cn(COLUMN, "min-h-full gap-6 py-6")}>
            {loading ? (
              <div className="flex flex-1 items-center justify-center">
                <Spinner />
              </div>
            ) : empty ? (
              start
            ) : (
              <>
                {chat.messages.map((msg) => {
                  const at = formatDateTime(msg.createdAt, chat.resolvedTimeZone);
                  if (msg.role === "user") return <Mine key={msg.id} text={msg.content} at={at} />;
                  return (
                    <Message key={msg.id} className="group flex-col gap-2" title={at}>
                      <Answer text={msg.content} />

                      {/* What it did, or prepared and is waiting on, said outright. */}
                      {msg.toolSummary
                        .filter((t) => t.detail)
                        .map((t, i) => (
                          <div key={`${msg.id}-done-${i}`} className="flex flex-col gap-2">
                            <p className="flex items-start gap-1.5 text-sm wrap-anywhere">
                              {t.ok ? (
                                <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-done" aria-hidden="true" />
                              ) : (
                                <XCircle className="mt-0.5 size-3.5 shrink-0 text-destructive" aria-hidden="true" />
                              )}
                              {t.detail}
                            </p>
                            {(t.proposalId || t.callId) && (clientId ?? t.clientId) && (
                              <PreparedAction
                                clientId={(clientId ?? t.clientId)!}
                                proposalId={t.proposalId}
                                callId={t.callId}
                                timeZone={chat.resolvedTimeZone}
                              />
                            )}
                          </div>
                        ))}

                      <Sources clientId={clientId} citations={msg.citations} onSelect={openSource} />

                      <MessageActions className="opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100">
                        <MessageAction tooltip={copiedId === msg.id ? "Copied" : "Copy"}>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label="Copy answer"
                            onClick={() => copy(msg.id, msg.content)}
                          >
                            {copiedId === msg.id ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                          </Button>
                        </MessageAction>
                      </MessageActions>
                    </Message>
                  );
                })}

                {chat.abortedOutput && !chat.streaming && (
                  <>
                    <Mine text={chat.abortedOutput.userMessage} />
                    <Message className="flex-col gap-2">
                      {chat.abortedOutput.assistantText && <Answer text={chat.abortedOutput.assistantText} />}
                      <span className="text-xs text-muted-foreground">You stopped this answer.</span>
                    </Message>
                  </>
                )}

                {chat.streaming && (
                  <>
                    {chat.pendingUserMessage && <Mine text={chat.pendingUserMessage} />}
                    <Message className="flex-col gap-2">
                      {chat.streamText && <Answer text={chat.streamText} />}
                      <Loader variant="text-shimmer" size="sm" text={running ? `${running.label}…` : "Working…"} />
                      <Sources clientId={clientId} citations={chat.streamCitations} onSelect={openSource} />
                    </Message>
                  </>
                )}

                {chat.streamError && (
                  <Alert variant="destructive">
                    <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                      <span>{chat.streamError}</span>
                      {chat.lastFailedRequest && (
                        <Button type="button" variant="outline" size="sm" onClick={chat.retryLast}>
                          <RotateCcw data-icon="inline-start" aria-hidden="true" />
                          Retry
                        </Button>
                      )}
                    </AlertDescription>
                  </Alert>
                )}
              </>
            )}
            <ChatContainerScrollAnchor />
          </ChatContainerContent>
          <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
            <ScrollButton className="pointer-events-auto" />
          </div>
        </ChatContainerRoot>
      )}

      <div className={cn(COLUMN, "pb-4")}>
        <PromptInput
          value={chat.input}
          onValueChange={chat.setInput}
          isLoading={chat.streaming}
          onSubmit={() => void chat.sendMessage(chat.input)}
        >
          <PromptInputTextarea
            aria-label="Message"
            placeholder="Ask, or say what to do"
            className="px-2 text-[15px]"
          />
          <PromptInputActions className="justify-between">
            {/* Clicks here are not meant for the text box. */}
            <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
              {chat.effectiveThreadId && (
                <PromptInputAction tooltip="New chat">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label="New chat"
                    disabled={chat.streaming}
                    onClick={chat.newThread}
                  >
                    <Plus aria-hidden="true" />
                  </Button>
                </PromptInputAction>
              )}
              {chat.threads.length > 0 && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Earlier chats"
                      title="Earlier chats"
                      disabled={chat.streaming}
                    >
                      <History aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" side="top" className="max-h-72 w-72">
                    <DropdownMenuRadioGroup value={chat.effectiveThreadId ?? ""} onValueChange={chat.changeThread}>
                      {chat.threads.map((t) => (
                        <DropdownMenuRadioItem key={t.id} value={t.id}>
                          <span className="truncate">{t.title}</span>
                        </DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuRadioGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
              {waiting > 0 && !empty && (
                <Button type="button" variant="ghost" size="sm" disabled={chat.streaming} onClick={chat.newThread}>
                  {waiting} {waiting === 1 ? "needs" : "need"} you
                </Button>
              )}
            </div>

            {chat.streaming ? (
              <PromptInputAction tooltip="Stop">
                <Button type="button" size="icon-sm" variant="outline" aria-label="Stop" onClick={chat.stopStreaming}>
                  <Square aria-hidden="true" />
                </Button>
              </PromptInputAction>
            ) : (
              <PromptInputAction tooltip="Send (Enter)">
                <Button
                  type="button"
                  size="icon-sm"
                  aria-label="Send"
                  disabled={!chat.input.trim()}
                  onClick={() => void chat.sendMessage(chat.input)}
                >
                  <Send aria-hidden="true" />
                </Button>
              </PromptInputAction>
            )}
          </PromptInputActions>
        </PromptInput>
      </div>
    </div>
  );
}
