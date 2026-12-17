"use client";

import {
  Bot,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  Eye,
  FileText,
  FolderKanban,
  History,
  Loader2,
  Mail,
  MessageSquare,
  Phone,
  Plus,
  RotateCcw,
  Send,
  ShieldAlert,
  Sparkles,
  Square,
  Wrench,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  ChatContainerContent,
  ChatContainerRoot,
  ChatContainerScrollAnchor,
} from "@/components/ui/chat-container";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import { ScrollArea } from "@/components/ui/scroll-area";
import { ScrollButton } from "@/components/ui/scroll-button";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Source, SourceContent, SourceTrigger } from "@/components/ui/source";
import { Spinner } from "@/components/ui/spinner";
import {
  Steps,
  StepsContent,
  StepsItem,
  StepsTrigger,
} from "@/components/ui/steps";
import { Tool, type ToolPart } from "@/components/ui/tool";
import { HARNESS_STATUS_LABELS, type HarnessStepDto } from "@/lib/ai-harness";
import type { AuditCitation } from "@/lib/comment-sources";
import { formatDateTime } from "@/lib/dates";
import { cn } from "@/lib/utils";
import type { AuditMode } from "@/server/ai/harness/client-audit";

import {
  type AskAiDrawerRequest,
  AUDIT_MODE_OPTIONS,
  citationHref,
  citationKindLabel,
  formatToolLabel,
  useClientAuditChat,
} from "./use-client-audit-chat";

export type ClientAuditChatProps = {
  clientId: string;
  projectId?: string | null;
  clientName?: string;
  bookTitle?: string;
  timeZone?: string;
  projects?: { id: string; bookTitle: string }[];
  findings?: { title: string; investigatePrompt: string }[];
  initialRequest?: AskAiDrawerRequest | null;
  enabled?: boolean;
  variant?: "inline" | "modal";
  showAuditLink?: boolean;
  className?: string;
  onNavigateCitation?: (citation: AuditCitation) => void;
  onCloseModal?: () => void;
};

function citationIcon(kind: AuditCitation["kind"]) {
  switch (kind) {
    case "email":
      return <Mail className="size-3" aria-hidden="true" />;
    case "call":
      return <Phone className="size-3" aria-hidden="true" />;
    case "payment":
    case "deal":
      return <CreditCard className="size-3" aria-hidden="true" />;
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

function stepToToolPart(step: HarnessStepDto): ToolPart {
  let state: ToolPart["state"] = "output-available";
  if (step.kind === "hook_blocked" || step.verdict === "error" || step.verdict === "blocked") {
    state = "output-error";
  } else if (step.verdict === "pending") {
    state = "input-available";
  }
  const title = step.toolName
    ? `#${step.stepIndex} · ${step.kind} (${step.toolName})`
    : `#${step.stepIndex} · ${step.kind}`;
  const errorText =
    state === "output-error" && step.payload && typeof step.payload === "object"
      ? JSON.stringify(step.payload, null, 2)
      : undefined;

  return {
    type: title,
    state,
    output: state === "output-error" ? undefined : step.payload ?? undefined,
    errorText,
    toolCallId: step.latencyMs !== null ? `${step.latencyMs}ms` : undefined,
  };
}

function CitationSourcesRow({
  clientId,
  citations,
  onSelectCitation,
}: {
  clientId: string;
  citations: AuditCitation[];
  onSelectCitation: (citation: AuditCitation) => void;
}) {
  if (citations.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 pt-1">
      {citations.map((c, idx) => (
        <Source
          key={`${c.kind}-${idx}-${c.label}`}
          href={citationHref(clientId, c)}
          icon={citationIcon(c.kind)}
          kindLabel={citationKindLabel(c)}
          onSelect={() => onSelectCitation(c)}
        >
          <SourceTrigger label={c.label} />
          <SourceContent
            title={c.label}
            description={c.quote ?? "Click to jump directly to this CRM record."}
          />
        </Source>
      ))}
    </div>
  );
}

export function ClientAuditChat({
  clientId,
  projectId = null,
  clientName,
  bookTitle,
  timeZone,
  projects = [],
  findings = [],
  initialRequest = null,
  enabled = true,
  variant = "inline",
  showAuditLink = false,
  className,
  onNavigateCitation,
  onCloseModal,
}: ClientAuditChatProps) {
  const router = useRouter();
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const chat = useClientAuditChat({
    clientId,
    projectId,
    timeZone,
    findings,
    initialRequest,
    enabled,
  });

  const handleCitationClick = (c: AuditCitation) => {
    if (onNavigateCitation) {
      onNavigateCitation(c);
      onCloseModal?.();
      return;
    }
    const href = citationHref(clientId, c);
    onCloseModal?.();
    router.push(href);
  };

  const handleCopy = (id: string, content: string) => {
    void navigator.clipboard.writeText(content);
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
  };

  const activeRunningTool = [...chat.streamTools]
    .reverse()
    .find((t) => t.status === "running");

  return (
    <>
      <div className={cn("flex min-h-0 flex-1 flex-col", className)}>
        {/* Toolbar: Scope, Thread Switcher, New Thread, Read-only badge */}
        <div
          className={cn(
            "flex flex-wrap items-center justify-between gap-2 border-b bg-muted/20 px-4 py-2.5",
            variant === "modal" && "px-5",
          )}
        >
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            {projects.length > 1 && (
              <Select
                value={chat.effectiveProjectId ?? "all"}
                onValueChange={(val) => chat.changeScope(val === "all" ? null : val)}
              >
                <SelectTrigger className="h-8 w-[170px] bg-background text-xs" aria-label="Filter book scope">
                  <SelectValue placeholder="All books (360°)" />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="all">All books (360°)</SelectItem>
                    {projects.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.bookTitle}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            )}

            <Select
              value={chat.effectiveThreadId ?? ""}
              onValueChange={(val) => chat.changeThread(val || null)}
              disabled={chat.threads.length === 0}
            >
              <SelectTrigger
                className="h-8 min-w-[180px] flex-1 bg-background text-xs sm:max-w-xs"
                aria-label="Select conversation thread"
              >
                <SelectValue
                  placeholder={
                    chat.threads.length === 0 ? "New audit conversation" : "Select thread"
                  }
                />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {chat.threads.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.title}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>

            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 bg-background text-xs"
              onClick={() => void chat.createNewThread()}
              disabled={chat.streaming}
            >
              <Plus data-icon="inline-start" aria-hidden="true" />
              New thread
            </Button>
          </div>

          <Badge variant="outline" className="gap-1 text-[11px]">
            <ShieldAlert className="size-3" aria-hidden="true" />
            Read-only
          </Badge>
        </div>

        {/* Scrollable Transcript Area with Stick-to-Bottom */}
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
          <ChatContainerRoot className="flex-1 px-4 py-4 sm:px-5">
            <ChatContainerContent className="gap-5">
              {chat.messagesQuery.isLoading && chat.effectiveThreadId ? (
                <div className="flex items-center justify-center py-12">
                  <Spinner />
                </div>
              ) : chat.messages.length === 0 && !chat.streaming && !chat.abortedOutput ? (
                <div className="flex flex-col items-center gap-4 py-8 text-center">
                  <div className="flex size-11 items-center justify-center rounded-full bg-primary/10 text-primary">
                    <Sparkles className="size-5" aria-hidden="true" />
                  </div>
                  <div className="flex max-w-md flex-col gap-1">
                    <p className="font-heading text-sm font-semibold">
                      {bookTitle
                        ? `Audit ${clientName ?? "client"} · ${bookTitle}`
                        : clientName
                          ? `360° Client Audit for ${clientName}`
                          : "Audit any angle of this client"}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Connected to the Internal AI Harness with live read-only access to billing,
                      handoff promises, emails, voice transcripts, tasks, and memories. Every claim
                      links back to its source record.
                    </p>
                  </div>
                  <div className="flex max-w-xl flex-wrap items-center justify-center gap-2">
                    {chat.starters.map((s) => (
                      <PromptSuggestion
                        key={s.label}
                        size="sm"
                        className="h-auto px-3 py-1.5 text-xs"
                        onClick={() => void chat.sendMessage(s.prompt, s.mode)}
                      >
                        {s.label}
                      </PromptSuggestion>
                    ))}
                  </div>
                </div>
              ) : (
                <>
                  {chat.messages.map((msg) =>
                    msg.role === "user" ? (
                      <Message key={msg.id} className="justify-end">
                        <div className="flex max-w-[85%] flex-col items-end gap-1">
                          <MessageContent className="bg-primary text-primary-foreground">
                            <div className="whitespace-pre-wrap">{msg.content}</div>
                          </MessageContent>
                          <span className="px-1 text-[11px] text-muted-foreground">
                            {formatDateTime(msg.createdAt, chat.resolvedTimeZone)}
                          </span>
                        </div>
                      </Message>
                    ) : (
                      <Message key={msg.id} className="items-start">
                        <Avatar className="mt-0.5 size-7 border">
                          <AvatarFallback className="bg-primary/10 text-primary">
                            <Bot className="size-3.5" aria-hidden="true" />
                          </AvatarFallback>
                        </Avatar>
                        <div className="flex min-w-0 flex-1 flex-col gap-2">
                          {msg.toolSummary.length > 0 && (
                            <Steps defaultOpen={false}>
                              <StepsTrigger
                                leftIcon={<Wrench className="size-3.5" aria-hidden="true" />}
                                className="text-xs"
                              >
                                Checked {msg.toolSummary.length} tool
                                {msg.toolSummary.length === 1 ? "" : "s"}
                              </StepsTrigger>
                              <StepsContent>
                                {msg.toolSummary.map((t, i) => (
                                  <StepsItem
                                    key={`${msg.id}-tool-${i}`}
                                    className="flex items-center gap-1.5 text-xs"
                                  >
                                    {t.ok ? (
                                      <CheckCircle2
                                        className="size-3.5 shrink-0 text-done"
                                        aria-hidden="true"
                                      />
                                    ) : (
                                      <XCircle
                                        className="size-3.5 shrink-0 text-destructive"
                                        aria-hidden="true"
                                      />
                                    )}
                                    <span>{t.label || formatToolLabel(t.tool)}</span>
                                  </StepsItem>
                                ))}
                              </StepsContent>
                            </Steps>
                          )}

                          <MessageContent
                            markdown
                            className="max-w-full border bg-card text-card-foreground"
                          >
                            {msg.content}
                          </MessageContent>

                          <CitationSourcesRow
                            clientId={clientId}
                            citations={msg.citations}
                            onSelectCitation={handleCitationClick}
                          />

                          <MessageActions className="text-[11px]">
                            <MessageAction tooltip="Copy response">
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-6 px-2 text-[11px] text-muted-foreground"
                                onClick={() => handleCopy(msg.id, msg.content)}
                              >
                                {copiedId === msg.id ? (
                                  <>
                                    <Check className="size-3" data-icon="inline-start" aria-hidden="true" />
                                    Copied
                                  </>
                                ) : (
                                  <>
                                    <Copy className="size-3" data-icon="inline-start" aria-hidden="true" />
                                    Copy
                                  </>
                                )}
                              </Button>
                            </MessageAction>
                            {msg.harnessRunId && chat.effectiveThreadId && (
                              <MessageAction tooltip="Inspect harness tool calls and tokens">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  className="h-6 px-2 text-[11px] text-muted-foreground"
                                  onClick={() =>
                                    chat.setTraceTarget({
                                      threadId: chat.effectiveThreadId!,
                                      runId: msg.harnessRunId!,
                                    })
                                  }
                                >
                                  <Eye className="size-3" data-icon="inline-start" aria-hidden="true" />
                                  Trace
                                </Button>
                              </MessageAction>
                            )}
                            <span className="ml-auto text-[11px] text-muted-foreground">
                              {formatDateTime(msg.createdAt, chat.resolvedTimeZone)}
                            </span>
                          </MessageActions>
                        </div>
                      </Message>
                    ),
                  )}

                  {chat.abortedOutput && !chat.streaming && (
                    <>
                      <Message className="justify-end">
                        <MessageContent className="max-w-[85%] bg-primary text-primary-foreground">
                          <div className="whitespace-pre-wrap">{chat.abortedOutput.userMessage}</div>
                        </MessageContent>
                      </Message>
                      <Message className="items-start">
                        <Avatar className="mt-0.5 size-7 border">
                          <AvatarFallback className="bg-primary/10 text-primary">
                            <Bot className="size-3.5" aria-hidden="true" />
                          </AvatarFallback>
                        </Avatar>
                        <div className="flex min-w-0 flex-1 flex-col gap-2">
                          {chat.abortedOutput.assistantText ? (
                            <MessageContent
                              markdown
                              className="max-w-full border bg-card text-card-foreground"
                            >
                              {chat.abortedOutput.assistantText}
                            </MessageContent>
                          ) : null}
                          <CitationSourcesRow
                            clientId={clientId}
                            citations={chat.abortedOutput.citations}
                            onSelectCitation={handleCitationClick}
                          />
                          <span className="text-[11px] text-muted-foreground">
                            Generation stopped by user.
                          </span>
                        </div>
                      </Message>
                    </>
                  )}

                  {chat.streaming && (
                    <>
                      {chat.pendingUserMessage && (
                        <Message className="justify-end">
                          <MessageContent className="max-w-[85%] bg-primary text-primary-foreground">
                            <div className="whitespace-pre-wrap">{chat.pendingUserMessage}</div>
                          </MessageContent>
                        </Message>
                      )}
                      <Message className="items-start">
                        <Avatar className="mt-0.5 size-7 border">
                          <AvatarFallback className="bg-primary/10 text-primary">
                            <Bot className="size-3.5" aria-hidden="true" />
                          </AvatarFallback>
                        </Avatar>
                        <div className="flex min-w-0 flex-1 flex-col gap-2">
                          <Steps defaultOpen>
                            <StepsTrigger
                              leftIcon={
                                <Loader2 className="size-3.5 animate-spin text-primary" aria-hidden="true" />
                              }
                            >
                              <Loader
                                variant="text-shimmer"
                                size="sm"
                                text={
                                  activeRunningTool
                                    ? `${activeRunningTool.label}…`
                                    : "Auditing client records…"
                                }
                              />
                            </StepsTrigger>
                            {chat.streamTools.length > 0 && (
                              <StepsContent>
                                {chat.streamTools.map((t) => (
                                  <StepsItem
                                    key={t.callId}
                                    className="flex items-center gap-1.5 text-xs"
                                  >
                                    {t.status === "running" ? (
                                      <Loader2
                                        className="size-3.5 shrink-0 animate-spin text-ours"
                                        aria-hidden="true"
                                      />
                                    ) : t.status === "done" ? (
                                      <CheckCircle2
                                        className="size-3.5 shrink-0 text-done"
                                        aria-hidden="true"
                                      />
                                    ) : (
                                      <XCircle
                                        className="size-3.5 shrink-0 text-destructive"
                                        aria-hidden="true"
                                      />
                                    )}
                                    <span>{t.label}</span>
                                  </StepsItem>
                                ))}
                              </StepsContent>
                            )}
                          </Steps>

                          {chat.streamText ? (
                            <MessageContent
                              markdown
                              className="max-w-full border bg-card text-card-foreground"
                            >
                              {chat.streamText}
                            </MessageContent>
                          ) : (
                            <div className="w-fit rounded-lg border bg-card px-3.5 py-2.5">
                              <Loader variant="typing" size="sm" />
                            </div>
                          )}

                          <CitationSourcesRow
                            clientId={clientId}
                            citations={chat.streamCitations}
                            onSelectCitation={handleCitationClick}
                          />
                        </div>
                      </Message>
                    </>
                  )}

                  {chat.streamError && (
                    <Alert variant="destructive">
                      <AlertDescription className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span>{chat.streamError}</span>
                        {chat.lastFailedRequest && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-7 text-xs"
                            onClick={chat.retryLast}
                          >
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
            <div className="pointer-events-none sticky bottom-3 flex justify-center">
              <div className="pointer-events-auto">
                <ScrollButton />
              </div>
            </div>
          </ChatContainerRoot>
        </div>

        {/* PromptInput Composer */}
        <div className={cn("border-t bg-background p-3", variant === "modal" && "px-5 pb-4")}>
          <PromptInput
            value={chat.input}
            onValueChange={chat.setInput}
            isLoading={chat.streaming}
            onSubmit={() => void chat.sendMessage(chat.input, chat.auditMode)}
            className="p-2"
          >
            <PromptInputTextarea
              placeholder="Ask anything about this client's billing, promises, calls, emails, or tasks..."
              className="min-h-[42px] px-2 py-1.5 text-sm"
            />
            <PromptInputActions className="justify-between px-1 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={chat.auditMode}
                  onValueChange={(v) => chat.setAuditMode(v as AuditMode)}
                  disabled={chat.streaming}
                >
                  <SelectTrigger className="h-7 w-[124px] text-xs" aria-label="Audit mode">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {AUDIT_MODE_OPTIONS.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>
                          {opt.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <span className="hidden items-center gap-1 text-[11px] text-muted-foreground sm:inline-flex">
                  <History className="size-3" aria-hidden="true" />
                  Internal AI Harness · Read-only
                </span>
                {showAuditLink && (
                  <Link
                    href={`/clients/${clientId}/audit`}
                    className="text-[11px] font-medium text-primary hover:underline"
                    onClick={onCloseModal}
                  >
                    Open Client Audit
                  </Link>
                )}
              </div>

              {chat.streaming ? (
                <PromptInputAction tooltip="Stop generation">
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="outline"
                    aria-label="Stop streaming"
                    onClick={chat.stopStreaming}
                  >
                    <Square className="size-3.5" aria-hidden="true" />
                  </Button>
                </PromptInputAction>
              ) : (
                <PromptInputAction tooltip="Send message (Enter)">
                  <Button
                    type="button"
                    size="icon-sm"
                    disabled={!chat.input.trim()}
                    aria-label="Send message"
                    onClick={() => void chat.sendMessage(chat.input, chat.auditMode)}
                  >
                    <Send className="size-3.5" aria-hidden="true" />
                  </Button>
                </PromptInputAction>
              )}
            </PromptInputActions>
          </PromptInput>
        </div>
      </div>

      {/* Harness Execution Trace Modal */}
      <Dialog
        open={Boolean(chat.traceTarget)}
        onOpenChange={(v) => !v && chat.setTraceTarget(null)}
      >
        <DialogContent className="max-h-[85vh] overflow-y-auto overscroll-contain sm:max-w-2xl">
          <DialogHeader className="pr-8">
            <DialogTitle className="font-heading">Harness Execution Trace</DialogTitle>
            <DialogDescription>
              Step-by-step tool calls, cache efficiency, and latency for this Client Audit turn.
            </DialogDescription>
          </DialogHeader>
          {chat.traceQuery.isLoading ? (
            <div className="flex justify-center py-8">
              <Spinner />
            </div>
          ) : chat.traceQuery.data ? (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <Badge variant="outline">
                  {HARNESS_STATUS_LABELS[chat.traceQuery.data.run.status]}
                </Badge>
                <span className="tabular-nums">
                  {chat.traceQuery.data.run.stepsUsed}/{chat.traceQuery.data.run.maxSteps} steps
                </span>
                <span className="tabular-nums">
                  {chat.traceQuery.data.run.inputTokens.toLocaleString()} in ·{" "}
                  {chat.traceQuery.data.run.cacheHitPct}% cached ·{" "}
                  {chat.traceQuery.data.run.outputTokens.toLocaleString()} out
                </span>
                <span>
                  {formatDateTime(chat.traceQuery.data.run.startedAt, chat.resolvedTimeZone)}
                </span>
              </div>
              <ScrollArea className="max-h-[420px] pr-2">
                <div className="flex flex-col gap-2">
                  {chat.traceQuery.data.steps.map((step) => (
                    <Tool key={step.id} toolPart={stepToToolPart(step)} className="mt-0" />
                  ))}
                </div>
              </ScrollArea>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
