"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bot,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  ExternalLink,
  FileText,
  History,
  Loader2,
  Plus,
  Send,
  ShieldAlert,
  Sparkles,
  Square,
  Wrench,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { HARNESS_STATUS_LABELS, type HarnessRunDetailDto } from "@/lib/ai-harness";
import { api } from "@/lib/api";
import type { AuditCitation } from "@/lib/comment-sources";
import { formatDateTime } from "@/lib/dates";
import type {
  AuditMessageDto,
  AuditMode,
  AuditThreadDto,
} from "@/server/ai/harness/client-audit";

export type AskAiDrawerRequest = {
  prompt: string;
  mode?: AuditMode;
  nonce: number;
};

type AskAiDrawerProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  clientId: string;
  projectId?: string | null;
  clientName?: string;
  bookTitle?: string;
  timeZone?: string;
  projects?: { id: string; bookTitle: string }[];
  findings?: { title: string; investigatePrompt: string }[];
  initialRequest?: AskAiDrawerRequest | null;
  onNavigateCitation?: (citation: AuditCitation) => void;
};

const DEFAULT_STARTERS = [
  { label: "Run Full Client Audit", prompt: "Run a comprehensive Client Audit across billing, promises, comms, voice calls, and delivery.", mode: "full_audit" as AuditMode },
  { label: "Audit billing & arrears", prompt: "Audit all deals, payments, installment arrears, refunds, and chargebacks for this client.", mode: "financial_audit" as AuditMode },
  { label: "Check sales promises vs delivery", prompt: "Cross-check all written and spoken sales handoff promises against briefs, tasks, and emails.", mode: "promise_audit" as AuditMode },
  { label: "Audit comms & voice QA", prompt: "Audit unanswered emails, voice call transcripts/QA checks, client mood, and open concerns.", mode: "comms_audit" as AuditMode },
];

const TOOL_LABELS: Record<string, string> = {
  get_client_audit_signals: "Computing audit signals",
  get_client_memory_ledger: "Reading client memory ledger",
  list_client_projects: "Listing client books",
  list_client_emails: "Searching client emails",
  read_email: "Reading full email",
  list_client_calls: "Listing voice calls",
  get_call_transcript: "Reading call transcript",
  list_client_tasks: "Checking deliverables & tasks",
  get_card_thread: "Reading task thread",
  get_handoff_and_briefs: "Checking handoff & briefs",
  get_concerns_and_health: "Checking health & concerns",
  get_ai_autopilot_activity: "Checking AI governance",
  get_lead_history: "Checking lead history",
  list_client_files: "Listing client files",
  ask_file: "Inspecting file contents",
  compare_files: "Comparing files",
  search_knowledge: "Searching SOPs",
  load_playbook: "Loading audit SOP",
  get_client_financials: "Checking billing ledger",
  cite_sources: "Verifying citations",
};

function formatToolLabel(tool: string): string {
  return TOOL_LABELS[tool] ?? tool.replace(/_/g, " ");
}

export function citationHref(clientId: string, c: AuditCitation): string {
  switch (c.kind) {
    case "email":
      return `/clients/${clientId}/audit#email-${c.emailId}`;
    case "call":
      return `/clients/${clientId}/audit#call-${c.sessionId}`;
    case "file":
      return `/clients/${clientId}/audit#file-${c.fileId}`;
    case "card":
      return `/projects/${c.projectId}/tasks/${c.taskId}`;
    case "comment":
      return `/projects/${c.projectId}/tasks/${c.taskId}`;
    case "payment":
      return `/clients/${clientId}/audit#payment-${c.paymentId}`;
    case "deal":
      return `/clients/${clientId}/audit#deal-${c.dealId}`;
    case "concern":
      return `/clients/${clientId}/audit#concern-${c.concernId}`;
    case "proposal":
      return `/agent-inbox`;
    case "brief":
      return c.projectId
        ? `/projects/${c.projectId}/briefs/${c.briefType}`
        : `/clients/${clientId}/audit`;
    case "handoff":
      return c.projectId
        ? `/projects/${c.projectId}/handoff`
        : `/clients/${clientId}/audit`;
    case "lead_note":
    case "memory":
      return `/clients/${clientId}/audit#memory-${c.kind === "memory" ? c.memoryId : c.noteId}`;
  }
}

function renderInlineBold(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code key={idx} className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

function StructuredAnswer({ content }: { content: string }) {
  const lines = content.split("\n");
  return (
    <div className="flex flex-col gap-1.5 text-sm leading-relaxed">
      {lines.map((raw, i) => {
        const line = raw.trimEnd();
        if (!line.trim()) return <div key={i} className="h-1" />;
        if (line.startsWith("### ")) {
          return (
            <h4 key={i} className="mt-1.5 font-heading text-xs font-semibold uppercase tracking-wide text-foreground">
              {line.slice(4)}
            </h4>
          );
        }
        if (line.startsWith("## ") || line.startsWith("# ")) {
          const text = line.replace(/^#{1,3}\s+/, "");
          return (
            <h3 key={i} className="mt-2 border-b pb-1 font-heading text-sm font-semibold text-foreground">
              {text}
            </h3>
          );
        }
        if (/^[-*•]\s+/.test(line.trimStart())) {
          const body = line.trimStart().replace(/^[-*•]\s+/, "");
          return (
            <div key={i} className="flex gap-2 pl-1">
              <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-primary/70" />
              <span>{renderInlineBold(body)}</span>
            </div>
          );
        }
        if (/^\d+\.\s+/.test(line.trimStart())) {
          const match = line.trimStart().match(/^(\d+\.)\s+(.*)$/);
          if (match) {
            return (
              <div key={i} className="flex gap-2 pl-1">
                <span className="shrink-0 font-mono text-xs font-semibold text-muted-foreground">
                  {match[1]}
                </span>
                <span>{renderInlineBold(match[2])}</span>
              </div>
            );
          }
        }
        return <p key={i}>{renderInlineBold(line)}</p>;
      })}
    </div>
  );
}

type ToolCallChip = {
  callId: string;
  tool: string;
  ok?: boolean;
};

export function AskAiDrawer({
  open,
  onOpenChange,
  clientId,
  projectId = null,
  clientName,
  bookTitle,
  timeZone,
  projects = [],
  findings = [],
  initialRequest = null,
  onNavigateCitation,
}: AskAiDrawerProps) {
  const router = useRouter();
  const queryClient = useQueryClient();

  const resolvedTimeZone = useMemo(
    () => timeZone ?? (Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"),
    [timeZone],
  );

  const [scopeProjectId, setScopeProjectId] = useState<string | null>(projectId);
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [pendingUserMessage, setPendingUserMessage] = useState<string | null>(null);
  const [streamText, setStreamText] = useState("");
  const [streamTools, setStreamTools] = useState<ToolCallChip[]>([]);
  const [streamCitations, setStreamCitations] = useState<AuditCitation[]>([]);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [traceTarget, setTraceTarget] = useState<{ threadId: string; runId: string } | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const callSeqRef = useRef(0);
  const lastNonceRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const effectiveProjectId = scopeProjectId ?? projectId ?? null;

  const threadsQuery = useQuery<AuditThreadDto[]>({
    queryKey: ["ai-threads", clientId, effectiveProjectId ?? "all"],
    queryFn: () => {
      const qs = new URLSearchParams({ clientId });
      if (effectiveProjectId) qs.set("projectId", effectiveProjectId);
      return api<AuditThreadDto[]>(`/ai-harness/threads?${qs.toString()}`);
    },
    enabled: open,
  });

  const threads = useMemo(() => threadsQuery.data ?? [], [threadsQuery.data]);
  const effectiveThreadId = useMemo(() => {
    if (selectedThreadId && threads.some((t) => t.id === selectedThreadId)) {
      return selectedThreadId;
    }
    return threads[0]?.id ?? null;
  }, [selectedThreadId, threads]);

  const messagesQuery = useQuery<{ thread: AuditThreadDto; messages: AuditMessageDto[] }>({
    queryKey: ["ai-thread-messages", effectiveThreadId],
    queryFn: () => api(`/ai-harness/threads/${effectiveThreadId}/messages`),
    enabled: open && Boolean(effectiveThreadId),
  });

  const traceQuery = useQuery<HarnessRunDetailDto>({
    queryKey: ["ai-thread-run-trace", traceTarget?.threadId, traceTarget?.runId],
    queryFn: () =>
      api<HarnessRunDetailDto>(
        `/ai-harness/threads/${traceTarget!.threadId}/runs/${traceTarget!.runId}`,
      ),
    enabled: Boolean(traceTarget),
  });

  const messages = messagesQuery.data?.messages ?? [];

  useEffect(() => {
    if (open) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [open, messages.length, streamText, streamTools.length]);

  const createNewThread = useCallback(async () => {
    abortRef.current?.abort();
    const created = await api<AuditThreadDto>("/ai-harness/threads", {
      method: "POST",
      body: {
        clientId,
        projectId: effectiveProjectId,
      },
    });
    setSelectedThreadId(created.id);
    await queryClient.invalidateQueries({
      queryKey: ["ai-threads", clientId, effectiveProjectId ?? "all"],
    });
    return created.id;
  }, [clientId, effectiveProjectId, queryClient]);

  const sendMessage = useCallback(
    async (text: string, mode: AuditMode = "qa") => {
      const trimmed = text.trim();
      if (!trimmed || streaming) return;

      setStreamError(null);
      setStreaming(true);
      setPendingUserMessage(trimmed);
      setStreamText("");
      setStreamTools([]);
      setStreamCitations([]);
      setInput("");

      try {
        let threadId = effectiveThreadId;
        if (!threadId) {
          threadId = await createNewThread();
        }

        abortRef.current?.abort();
        const ctrl = new AbortController();
        abortRef.current = ctrl;

        const res = await fetch(`/api/ai-harness/threads/${threadId}/messages`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message: trimmed, mode }),
          signal: ctrl.signal,
        });

        if (!res.ok || !res.body) {
          const payload = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(payload?.error || "Failed to reach Client Audit AI");
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split("\n\n");
          buffer = frames.pop() ?? "";

          for (const frame of frames) {
            if (!frame.trim()) continue;
            let eventType = "message";
            let dataLine = "";
            for (const line of frame.split("\n")) {
              if (line.startsWith("event:")) {
                eventType = line.slice(6).trim();
              } else if (line.startsWith("data:")) {
                dataLine += line.slice(5).trim();
              }
            }
            if (!dataLine) continue;
            let parsed: Record<string, unknown>;
            try {
              parsed = JSON.parse(dataLine) as Record<string, unknown>;
            } catch {
              continue;
            }

            if (eventType === "tool_start") {
              const callId = String(parsed.callId ?? (callSeqRef.current += 1));
              const tool = String(parsed.tool ?? "tool");
              setStreamTools((prev) => [...prev, { callId, tool }]);
            } else if (eventType === "tool_end") {
              const callId = String(parsed.callId ?? "");
              const ok = Boolean(parsed.ok);
              setStreamTools((prev) =>
                prev.map((t) => (t.callId === callId ? { ...t, ok } : t)),
              );
            } else if (eventType === "text_delta") {
              const delta = String(parsed.delta ?? "");
              setStreamText((prev) => prev + delta);
            } else if (eventType === "citations") {
              const list = Array.isArray(parsed.citations)
                ? (parsed.citations as AuditCitation[])
                : [];
              setStreamCitations((prev) => [...prev, ...list]);
            } else if (eventType === "error") {
              setStreamError(String(parsed.error ?? "Client Audit AI failed"));
            }
          }
        }

        await queryClient.invalidateQueries({ queryKey: ["ai-thread-messages", threadId] });
        await queryClient.invalidateQueries({
          queryKey: ["ai-threads", clientId, effectiveProjectId ?? "all"],
        });
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          setStreamError(
            err instanceof Error ? err.message : "Failed to stream Client Audit response",
          );
        }
      } finally {
        setStreaming(false);
        setPendingUserMessage(null);
        setStreamText("");
        setStreamTools([]);
        setStreamCitations([]);
      }
    },
    [clientId, createNewThread, effectiveProjectId, effectiveThreadId, queryClient, streaming],
  );

  useEffect(() => {
    if (!open || !initialRequest) return;
    if (lastNonceRef.current === initialRequest.nonce) return;
    lastNonceRef.current = initialRequest.nonce;
    const id = setTimeout(() => {
      void sendMessage(initialRequest.prompt, initialRequest.mode ?? "qa");
    }, 0);
    return () => clearTimeout(id);
  }, [initialRequest, open, sendMessage]);

  const starters = useMemo(() => {
    const dynamic = findings.slice(0, 2).map((f) => ({
      label: f.title.slice(0, 44),
      prompt: f.investigatePrompt,
      mode: "qa" as AuditMode,
    }));
    return [...dynamic, ...DEFAULT_STARTERS].slice(0, 4);
  }, [findings]);

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="flex h-[85vh] max-h-[820px] w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
          <DialogHeader className="border-b py-4 pl-5 pr-10">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="flex size-8 items-center justify-center rounded-md bg-primary/10 text-primary">
                  <Sparkles className="size-4" aria-hidden="true" />
                </div>
                <div>
                  <DialogTitle className="font-heading text-base">
                    Client Audit AI
                  </DialogTitle>
                  <DialogDescription className="text-xs">
                    {bookTitle
                      ? `Read-only audit over ${clientName ?? "client"} · ${bookTitle}`
                      : clientName
                        ? `Read-only 360° Client Audit over ${clientName}`
                        : "Read-only Client Audit powered by the Internal AI Harness."}
                  </DialogDescription>
                </div>
              </div>
              <Badge variant="outline" className="gap-1 text-[11px]">
                <ShieldAlert className="size-3" aria-hidden="true" />
                Read-only
              </Badge>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              {projects.length > 1 && (
                <Select
                  value={effectiveProjectId ?? "all"}
                  onValueChange={(val) => {
                    abortRef.current?.abort();
                    setScopeProjectId(val === "all" ? null : val);
                    setSelectedThreadId(null);
                  }}
                >
                  <SelectTrigger className="h-8 w-[170px] text-xs" aria-label="Filter book scope">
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
                value={effectiveThreadId ?? ""}
                onValueChange={(val) => {
                  abortRef.current?.abort();
                  setSelectedThreadId(val || null);
                }}
                disabled={threads.length === 0}
              >
                <SelectTrigger className="h-8 flex-1 text-xs" aria-label="Select conversation thread">
                  <SelectValue
                    placeholder={
                      threads.length === 0 ? "New audit conversation" : "Select thread"
                    }
                  />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {threads.map((t) => (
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
                className="h-8 gap-1 px-2.5 text-xs"
                onClick={() => void createNewThread()}
                disabled={streaming}
              >
                <Plus data-icon="inline-start" aria-hidden="true" />
                New
              </Button>
            </div>
          </DialogHeader>

          <ScrollArea className="min-h-0 flex-1 px-5 py-4">
            {messagesQuery.isLoading && effectiveThreadId ? (
              <div className="flex items-center justify-center py-12">
                <Spinner />
              </div>
            ) : messages.length === 0 && !streaming ? (
              <div className="flex flex-col items-center gap-4 py-8 text-center">
                <div className="flex size-11 items-center justify-center rounded-full bg-muted">
                  <Bot className="size-5 text-muted-foreground" aria-hidden="true" />
                </div>
                <div className="flex max-w-sm flex-col gap-1">
                  <p className="text-sm font-medium">Audit any angle of this client</p>
                  <p className="text-xs text-muted-foreground">
                    Connected to the Internal AI Harness with live access to billing, handoff promises, emails, voice transcripts, tasks, and memories. Every claim is verified with citations.
                  </p>
                </div>
                <div className="flex w-full max-w-sm flex-col gap-1.5">
                  {starters.map((s) => (
                    <Button
                      key={s.label}
                      type="button"
                      variant={s.mode === "full_audit" ? "default" : "outline"}
                      size="sm"
                      className="justify-start text-left text-xs"
                      onClick={() => void sendMessage(s.prompt, s.mode)}
                    >
                      {s.label}
                    </Button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-4">
                {messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`flex flex-col gap-2 ${
                      msg.role === "user" ? "items-end" : "items-start"
                    }`}
                  >
                    <div
                      className={`max-w-[94%] rounded-lg px-3.5 py-2.5 text-sm ${
                        msg.role === "user"
                          ? "bg-primary text-primary-foreground"
                          : "border bg-card text-card-foreground"
                      }`}
                    >
                      {msg.role === "user" ? (
                        <div className="whitespace-pre-wrap break-words">{msg.content}</div>
                      ) : (
                        <StructuredAnswer content={msg.content} />
                      )}
                    </div>

                    {msg.role === "assistant" && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-6 gap-1 px-2 text-[11px] text-muted-foreground"
                          onClick={() => {
                            void navigator.clipboard.writeText(msg.content);
                            setCopiedId(msg.id);
                            setTimeout(() => setCopiedId((prev) => (prev === msg.id ? null : prev)), 1800);
                          }}
                        >
                          {copiedId === msg.id ? (
                            <Check data-icon="inline-start" className="text-done" aria-hidden="true" />
                          ) : (
                            <Copy data-icon="inline-start" aria-hidden="true" />
                          )}
                          {copiedId === msg.id ? "Copied" : "Copy"}
                        </Button>

                        {msg.harnessRunId && effectiveThreadId && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-6 gap-1 px-2 text-[11px] text-muted-foreground"
                            onClick={() =>
                              setTraceTarget({
                                threadId: effectiveThreadId,
                                runId: msg.harnessRunId!,
                              })
                            }
                          >
                            <Eye data-icon="inline-start" aria-hidden="true" />
                            Inspect Trace
                          </Button>
                        )}
                      </div>
                    )}

                    {msg.role === "assistant" && msg.toolSummary.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                        <Wrench className="size-3" aria-hidden="true" />
                        <span>
                          {msg.toolSummary.map((t) => formatToolLabel(t.tool)).join(" · ")}
                        </span>
                      </div>
                    )}

                    {msg.role === "assistant" && msg.citations.length > 0 && (
                      <div className="flex max-w-[94%] flex-wrap gap-1.5">
                        {msg.citations.map((c, idx) => (
                          <Button
                            key={`${c.kind}-${idx}`}
                            type="button"
                            variant="secondary"
                            size="sm"
                            className="h-6 gap-1 rounded-full px-2.5 text-[11px]"
                            title={c.quote ?? c.label}
                            onClick={() => {
                              if (onNavigateCitation) {
                                onNavigateCitation(c);
                                onOpenChange(false);
                              } else {
                                router.push(citationHref(clientId, c));
                              }
                            }}
                          >
                            <FileText data-icon="inline-start" aria-hidden="true" />
                            <span className="max-w-[200px] truncate">{c.label}</span>
                            <ExternalLink data-icon="inline-end" className="opacity-60" aria-hidden="true" />
                          </Button>
                        ))}
                      </div>
                    )}
                  </div>
                ))}

                {pendingUserMessage && (
                  <div className="flex flex-col items-end gap-2">
                    <div className="max-w-[94%] rounded-lg bg-primary px-3.5 py-2.5 text-sm text-primary-foreground">
                      <div className="whitespace-pre-wrap break-words">{pendingUserMessage}</div>
                    </div>
                  </div>
                )}

                {streaming && (
                  <div className="flex flex-col items-start gap-2">
                    {streamTools.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {streamTools.map((t) => (
                          <Badge
                            key={t.callId}
                            variant="outline"
                            className="gap-1.5 text-[11px] font-normal"
                          >
                            {t.ok === undefined ? (
                              <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                            ) : t.ok ? (
                              <CheckCircle2
                                className="size-3 text-done"
                                aria-hidden="true"
                              />
                            ) : (
                              <XCircle
                                className="size-3 text-destructive"
                                aria-hidden="true"
                              />
                            )}
                            <span>{formatToolLabel(t.tool)}</span>
                          </Badge>
                        ))}
                      </div>
                    )}

                    <div className="max-w-[94%] rounded-lg border bg-card px-3.5 py-2.5 text-sm">
                      {streamText ? (
                        <StructuredAnswer content={streamText} />
                      ) : (
                        <span className="flex items-center gap-2 text-xs text-muted-foreground">
                          <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                          Inspecting records via AI Harness…
                        </span>
                      )}
                    </div>

                    {streamCitations.length > 0 && (
                      <div className="flex max-w-[94%] flex-wrap gap-1.5">
                        {streamCitations.map((c, idx) => (
                          <Badge
                            key={`${c.kind}-${idx}`}
                            variant="secondary"
                            className="gap-1 text-[11px]"
                          >
                            <FileText className="size-3" aria-hidden="true" />
                            <span>{c.label}</span>
                          </Badge>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {streamError && (
                  <Alert variant="destructive">
                    <AlertDescription className="text-xs">{streamError}</AlertDescription>
                  </Alert>
                )}

                <div ref={bottomRef} />
              </div>
            )}
          </ScrollArea>

          <form
            className="border-t bg-background p-4"
            onSubmit={(e) => {
              e.preventDefault();
              void sendMessage(input, "qa");
            }}
          >
            <div className="flex items-end gap-2">
              <Textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Ask about emails, calls, promises, tasks, or billing…"
                rows={2}
                className="min-h-[56px] resize-none text-sm"
                aria-label="Client Audit AI question"
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void sendMessage(input, "qa");
                  }
                }}
              />
              {streaming ? (
                <Button
                  type="button"
                  size="icon"
                  variant="outline"
                  aria-label="Stop streaming"
                  onClick={() => abortRef.current?.abort()}
                >
                  <Square className="size-4" aria-hidden="true" />
                </Button>
              ) : (
                <Button
                  type="submit"
                  size="icon"
                  disabled={!input.trim()}
                  aria-label="Send message"
                >
                  <Send className="size-4" aria-hidden="true" />
                </Button>
              )}
            </div>
            <div className="mt-2 flex items-center justify-between text-[11px] text-muted-foreground">
              <span className="flex items-center gap-1">
                <History className="size-3" aria-hidden="true" />
                Unified on Internal AI Harness · Zero mutations
              </span>
              <Link
                href={`/clients/${clientId}/audit`}
                className="font-medium text-primary hover:underline"
                onClick={() => onOpenChange(false)}
              >
                Open Client Audit
              </Link>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(traceTarget)} onOpenChange={(v) => !v && setTraceTarget(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle className="font-heading">Harness Execution Trace</DialogTitle>
            <DialogDescription>
              Step-by-step tool calls, cache efficiency, and latency for this Client Audit turn.
            </DialogDescription>
          </DialogHeader>
          {traceQuery.isLoading ? (
            <div className="flex justify-center py-8">
              <Spinner />
            </div>
          ) : traceQuery.data ? (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <Badge variant="outline">
                  {HARNESS_STATUS_LABELS[traceQuery.data.run.status]}
                </Badge>
                <span>
                  {traceQuery.data.run.stepsUsed}/{traceQuery.data.run.maxSteps} steps
                </span>
                <span>
                  {traceQuery.data.run.inputTokens.toLocaleString()} in ·{" "}
                  {traceQuery.data.run.cacheHitPct}% cached ·{" "}
                  {traceQuery.data.run.outputTokens.toLocaleString()} out
                </span>
                <span>{formatDateTime(traceQuery.data.run.startedAt, resolvedTimeZone)}</span>
              </div>
              <ScrollArea className="max-h-[420px] pr-2">
                <div className="flex flex-col gap-2">
                  {traceQuery.data.steps.map((step) => (
                    <div key={step.id} className="rounded-md border p-2.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium">
                          #{step.stepIndex} · {step.kind}
                          {step.toolName ? ` (${step.toolName})` : ""}
                        </span>
                        {step.latencyMs !== null && (
                          <span className="tabular-nums text-muted-foreground">
                            {step.latencyMs}ms
                          </span>
                        )}
                      </div>
                      {step.payload && (
                        <pre className="mt-1.5 max-h-36 overflow-auto rounded bg-muted p-2 text-[11px]">
                          {JSON.stringify(step.payload, null, 2)}
                        </pre>
                      )}
                    </div>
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

export function AskAiButton({
  clientId,
  projectId = null,
  clientName,
  bookTitle,
  timeZone,
  label = "Client Audit AI",
}: {
  clientId: string;
  projectId?: string | null;
  clientName?: string;
  bookTitle?: string;
  timeZone?: string;
  label?: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="gap-1.5"
        onClick={() => setOpen(true)}
      >
        <Sparkles data-icon="inline-start" className="text-primary" aria-hidden="true" />
        <span>{label}</span>
      </Button>
      <AskAiDrawer
        open={open}
        onOpenChange={setOpen}
        clientId={clientId}
        projectId={projectId}
        clientName={clientName}
        bookTitle={bookTitle}
        timeZone={timeZone}
      />
    </>
  );
}
